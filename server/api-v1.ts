// Elemental 4 HTTP API (v1). Kept wire-compatible so Elemental 4 and Elemental 7 clients can
// keep playing on these servers.
import { Router } from 'express';
import { E4ColorPalette } from '../shared/elemental4-types';
import { MAX_ELEMENT_NAME } from './config';
import { asyncRoute, clientIp, parseJsonBody, rateLimit, requireE4User } from './http-util';
import { logicSuggestElement } from './logic';
import {
  addElementComment, dumpProfiles, getEntriesAfter, getEntriesFromDate, getEntryCount, getSuggestion,
  getUser, serialize, streamAllEntries, touchUser,
} from './storage';

const PALETTE: E4ColorPalette[] = ['white', 'black', 'grey', 'brown', 'red', 'orange', 'yellow', 'yellow-green',
  'green', 'aqua', 'blue', 'dark-blue', 'purple', 'magenta', 'hot-pink'];

function sortRecipe(query: string): string | null {
  const parts = query.split('+');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  if (parts.some((p) => !/^[0-9]+$/.test(p))) return null;
  return parts.sort().join('+');
}

export function cleanElementName(text: string) {
  return text.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_ELEMENT_NAME);
}

function sendEntries(res: any, entries: object[]) {
  res.type('text/elemental4-data');
  res.setHeader('Elem4-Entry-Length', entries.length.toString());
  res.send(entries.map((x) => JSON.stringify(x)).join('\n') + (entries.length ? '\n' : ''));
}

export default function apiV1() {
  const router = Router();
  const suggestLimit = rateLimit(60, 60_000);

  router.post('/api/v1/update-profile', asyncRoute(async (req, res) => {
    const user = requireE4User(req, res);
    if (!user) return;
    const existing = await getUser(user.id);
    if (!existing) {
      // Elemental 4 only creates accounts on first suggestion; keep that so "import login" works.
      res.send({ updated: false, exists: false });
      return;
    }
    const u = await touchUser(user.id, user.name);
    res.send({ updated: true, exists: true, publicId: u.public_id, public_id: u.public_id, display: u.display });
  }));

  router.post('/api/v1/verify-profile', asyncRoute(async (req, res) => {
    const user = requireE4User(req, res);
    if (!user) return;
    const u = await getUser(user.id);
    res.send(u ? { exists: true, public_id: u.public_id, display: u.display } : { exists: false });
  }));

  router.get('/api/v1/profiles', asyncRoute(async (req, res) => {
    res.send(await dumpProfiles());
  }));

  router.get('/api/v1/ip', (req, res) => {
    res.send(clientIp(req));
  });

  router.get('/api/v1/suggestion/:query', asyncRoute(async (req, res) => {
    const recipe = sortRecipe(req.params.query);
    if (!recipe) return res.send([]);
    const data = await getSuggestion(recipe);
    if (!data || data.finished) return res.send([]);
    res.send(data.results.flatMap((r) => r.variants.map((v) => ({ color: v.color, text: v.text }))));
  }));

  router.post('/api/v1/suggestion/:query', suggestLimit, asyncRoute(async (req, res) => {
    const user = requireE4User(req, res);
    if (!user) return;
    const recipe = sortRecipe(req.params.query);
    if (!recipe) return res.status(400).send({ error: 'Invalid recipe' });

    const body = parseJsonBody(req);
    if (!body || typeof body !== 'object'
      || typeof body.text !== 'string'
      || typeof body.color !== 'object' || body.color === null
      || !PALETTE.includes(body.color.base)
      || typeof body.color.saturation !== 'number' || !Number.isFinite(body.color.saturation)
      || typeof body.color.lightness !== 'number' || !Number.isFinite(body.color.lightness)
      || typeof body.vote !== 'boolean') {
      return res.status(400).send({ error: 'Invalid Object' });
    }
    const text = cleanElementName(body.text);
    if (!text) return res.status(400).send({ error: 'Invalid Object' });
    const clamp = (x: number) => Math.max(-1, Math.min(1, x));

    const result = await logicSuggestElement({
      recipe,
      suggest: { text, color: { base: body.color.base, saturation: clamp(body.color.saturation), lightness: clamp(body.color.lightness) } },
      ip: clientIp(req),
      userId: user.id,
      userName: user.name,
      isUpvote: body.vote,
    });
    const u = await getUser(user.id);
    res.send({ ...result, publicId: u?.public_id });
  }));

  router.post('/api/v1/comment/:id', suggestLimit, asyncRoute(async (req, res) => {
    const user = requireE4User(req, res);
    if (!user) return;
    const body = parseJsonBody(req);
    if (!body || typeof body.comment !== 'string') return res.status(400).send({ error: 'Invalid Object' });
    const comment = body.comment.replace(/[\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 140);
    if (comment) await serialize(() => addElementComment(req.params.id, user.id, comment));
    res.send('Applied');
  }));

  router.get('/api/v1/db/all', asyncRoute(async (req, res) => {
    res.type('text/elemental4-data');
    res.setHeader('Elem4-Entry-Length', getEntryCount().toString());
    for await (const chunk of streamAllEntries()) {
      if (!res.write(chunk)) await new Promise((r) => res.once('drain', r));
    }
    res.end();
  }));

  router.get('/api/v1/db/after-entry/:entry', asyncRoute(async (req, res, next) => {
    const n = parseInt(req.params.entry, 10);
    if (!(n >= 0)) return next();
    sendEntries(res, await getEntriesAfter(n));
  }));

  router.get('/api/v1/db/from-date/:date', asyncRoute(async (req, res, next) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(req.params.date)) return next();
    const d = new Date(req.params.date + 'T00:00:00Z');
    if (isNaN(d.getTime())) return next();
    sendEntries(res, await getEntriesFromDate(d));
  }));

  return router;
}
