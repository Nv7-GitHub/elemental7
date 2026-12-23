// Suggestion and voting rules.
//
// anarchy: the first suggestion for an empty combination is added immediately.
// voting:  the Elemental 4 voting system. Suggestions collect up-votes until one passes a
//          threshold that drops over time (see VOTE_*_EQUATION in config).
import { Parser } from 'expr-eval';
import { PROXYCHECK_KEY, VOTE_SCORES_EQUATION, VOTE_THRESHOLD_EQUATION } from './config';
import { E4SuggestionRequest, E4SuggestionResponse } from '../shared/elemental4-types';
import { elementNameToStorageID } from '../shared/shared';
import {
  addCombo, addElement, bumpUserCounter, DbSuggestion, DbSuggestionEntry, DbVariant, getElementCount,
  getElementIdByName, getIpTrust, getSettings, getSuggestion, serialize, setIpTrust, setSuggestion, sha256, touchUser, audit,
} from './storage';
import * as log from './log';

const voteThresholdEq = new Parser().parse(VOTE_THRESHOLD_EQUATION);
const voteScoringEq = new Parser().parse(VOTE_SCORES_EQUATION);
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export interface SuggestOptions {
  recipe: string;
  suggest: E4SuggestionRequest;
  ip: string;
  userId: string;
  userName: string;
  isUpvote: boolean;
}

async function ipAllowed(ip: string): Promise<boolean> {
  if (!PROXYCHECK_KEY) return true;
  if (ip === '127.0.0.1' || ip === '::1' || ip.startsWith('0.')) return true;
  const hash = sha256(ip);
  const cached = await getIpTrust(hash);
  if (cached !== null) return cached;
  const res = await fetch(`https://proxycheck.io/v2/${encodeURIComponent(ip)}?vpn=1&key=${encodeURIComponent(PROXYCHECK_KEY)}`);
  const json: any = await res.json();
  if (json.status !== 'ok') throw new Error('proxycheck not ok');
  const trusted = json[ip]?.proxy === 'no';
  await setIpTrust(hash, trusted, 5 * DAY);
  return trusted;
}

function validRecipe(recipe: string) {
  const parts = recipe.split('+');
  const count = getElementCount();
  return parts.length === 2 && parts.every((p) => /^[1-9][0-9]*$/.test(p) && parseInt(p) <= count);
}

async function createResult(recipe: string, text: string, color: E4SuggestionRequest['color'], creators: string[]) {
  let id = await getElementIdByName(text);
  let doCreatorMark = false;
  if (!id) {
    doCreatorMark = true;
    id = await addElement({ text, color, creators });
  }
  const [a, b] = recipe.split('+');
  await addCombo(a, b, id);
  return { id, doCreatorMark };
}

async function suggestAnarchy(o: SuggestOptions): Promise<E4SuggestionResponse> {
  const existing = await getSuggestion(o.recipe);
  if (existing && existing.finished) {
    return { result: 'already-added', newElement: existing.result };
  }
  if (!o.isUpvote) return { result: 'voted' };
  await bumpUserCounter(o.userId, 'suggest_count');
  const { id } = await createResult(o.recipe, o.suggest.text, o.suggest.color, [o.userId]);
  // No "deciding vote" creator-mark prompt in anarchy: there is no vote to decide.
  return { result: 'element-added', newElement: id, doCreatorMark: false };
}

async function suggestVoting({ recipe, suggest, userId, ip, isUpvote }: SuggestOptions): Promise<E4SuggestionResponse> {
  const voterHash = sha256(ip);
  const res = await getSuggestion(recipe);
  const now = Date.now();

  if (!res) {
    if (!isUpvote) return { result: 'voted' };
    const defaultThreshold = voteThresholdEq.evaluate({ voters: 1, hours: 0 });
    await bumpUserCounter(userId, 'suggest_count');
    if (defaultThreshold < 1) {
      const { id, doCreatorMark } = await createResult(recipe, suggest.text, suggest.color, [userId]);
      return { result: 'element-added', newElement: id, doCreatorMark };
    }
    const fresh: DbSuggestion = {
      recipe,
      created: now,
      lastVote: now,
      finished: false,
      votes: [userId],
      ips: [voterHash],
      results: [{
        name: elementNameToStorageID(suggest.text),
        score: 1,
        voteCount: 1,
        downvoteIps: [],
        downvoteUsers: [],
        lastDownvote: now,
        variants: [{ color: suggest.color, text: suggest.text, score: 1, creator: userId }],
        created: now,
      }],
    };
    await setSuggestion(recipe, fresh);
    return { result: 'suggested' };
  }

  if (res.finished) return { result: 'already-added', newElement: res.result };

  if (isUpvote && (res.ips.includes(voterHash) || res.votes.includes(userId))) {
    return { result: 'voted' };
  }

  const storageName = elementNameToStorageID(suggest.text);
  const findResult = res.results.find((x) => x.name === storageName);
  const voteValue = isUpvote ? voteScoringEq.evaluate({ hours: (now - res.lastVote) / HOUR }) : 0;
  const threshold = voteThresholdEq.evaluate({ hours: (now - res.created) / HOUR, voters: res.votes.length + (isUpvote ? 1 : 0) });

  if (isUpvote) {
    res.ips.push(voterHash);
    res.votes.push(userId);
    res.lastVote = now;
    await bumpUserCounter(userId, 'vote_count');
  }

  if (!findResult) {
    if (!isUpvote) return { result: 'voted' };
    res.results.push({
      name: storageName,
      score: voteValue,
      created: now,
      voteCount: 1,
      downvoteIps: [],
      downvoteUsers: [],
      lastDownvote: now,
      variants: [{ color: suggest.color, text: suggest.text, score: voteValue, creator: userId }],
    });
    await bumpUserCounter(userId, 'suggest_count');
    await setSuggestion(recipe, res);
    return { result: 'suggested' };
  }

  const findVariant = findResult.variants.find((x) =>
    x.text === suggest.text
    && x.color.base === suggest.color.base
    && x.color.saturation === suggest.color.saturation
    && x.color.lightness === suggest.color.lightness);

  if (!isUpvote) {
    if (findResult.downvoteIps.includes(voterHash) || findResult.downvoteUsers.includes(userId)) {
      return { result: 'voted' };
    }
    const downvoteValue = voteScoringEq.evaluate({ hours: (now - findResult.lastDownvote) / HOUR }) * 1.18;
    findResult.score -= downvoteValue;
    if (findVariant) findVariant.score -= downvoteValue;
    findResult.downvoteIps.push(voterHash);
    findResult.downvoteUsers.push(userId);
    findResult.lastDownvote = now;
    await setSuggestion(recipe, res);
    return { result: 'voted' };
  }

  findResult.score += voteValue;
  findResult.voteCount++;
  if (findVariant) {
    findVariant.score += voteValue;
  } else {
    findResult.variants.push({ color: suggest.color, text: suggest.text, score: voteValue, creator: userId });
  }

  let winner: DbSuggestionEntry | undefined;
  for (const x of res.results) {
    if (x.score >= threshold && (!winner || x.score > winner.score)) winner = x;
  }

  if (!winner) {
    await setSuggestion(recipe, res);
    return { result: findVariant ? 'voted' : 'suggested' };
  }

  const best = winner.variants.reduce((a, b) => (a.score > b.score ? a : b)) as DbVariant;
  const { id, doCreatorMark } = await createResult(recipe, best.text, best.color, [best.creator, userId]);
  return { result: 'element-added', newElement: id, doCreatorMark };
}

async function suggest(o: SuggestOptions): Promise<E4SuggestionResponse> {
  const settings = getSettings();
  if (settings.locked) return { result: 'internal-error' };
  if (!validRecipe(o.recipe)) return { result: 'internal-error' };

  const user = await touchUser(o.userId, o.userName);
  if (user.banned) return { result: 'vote-fraud-detected' };

  if (settings.mode === 'voting') {
    try {
      if (!(await ipAllowed(o.ip))) return { result: 'vote-fraud-detected' };
    } catch (e) {
      return { result: 'vote-fraud-detect-down' };
    }
  }

  try {
    const r = settings.mode === 'anarchy' ? await suggestAnarchy(o) : await suggestVoting(o);
    if (r.result === 'element-added') {
      audit(user.public_id, 'element-added', { recipe: o.recipe, element: r.newElement, text: o.suggest.text });
    }
    return r;
  } catch (error) {
    log.error('Suggestion error', error);
    return { result: 'internal-error' };
  }
}

/** All suggestions run one at a time, so votes never race each other. */
export function logicSuggestElement(o: SuggestOptions) {
  return serialize(() => suggest(o));
}
