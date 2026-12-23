// Game data storage on Postgres.
//
// All writes go through `serialize()`, so one server process owns its database. Run one
// process per DB_NAME (you can run as many servers as you like on the same Postgres).
import { randomUUID, randomBytes, createHash } from 'crypto';
import { EventEmitter } from 'events';
import { PoolClient } from 'pg';
import { pool, query, queryOne, tx } from './db';
import { DEFAULT_DESCRIPTION, DEFAULT_ICON, DEFAULT_MODE, DEFAULT_NAME, ServerMode } from './config';
import { DynamicColor, Entry, EntryNoNumber } from '../shared/elemental4-types';
import { elementNameToStorageID } from '../shared/shared';
import * as log from './log';

export const events = new EventEmitter();
events.setMaxListeners(0);

export interface ServerSettings {
  name: string;
  description: string;
  icon: string;
  mode: ServerMode;
  /** When true, no new suggestions or votes are accepted. */
  locked: boolean;
  /** Changes whenever the entry log is rewritten; clients then re-download everything. */
  dbId: string;
}

export interface DbVariant {
  color: DynamicColor;
  score: number;
  text: string;
  creator: string;
}
export interface DbSuggestionEntry {
  name: string;
  score: number;
  voteCount: number;
  variants: DbVariant[];
  created: number;
  downvoteIps: string[];
  downvoteUsers: string[];
  lastDownvote: number;
}
export interface DbSuggestion {
  finished: false;
  recipe: string;
  votes: string[];
  ips: string[];
  results: DbSuggestionEntry[];
  created: number;
  lastVote: number;
}
export interface DbFinishedSuggestion {
  finished: true;
  result: string;
}

let settings: ServerSettings;
let entryCount = 0;
let elementCount = 0;

// ---------------------------------------------------------------------------------------
// Write serialization

let chain: Promise<unknown> = Promise.resolve();
/** Runs fn after every previously queued write has finished (errors do not jam the queue). */
export function serialize<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => {});
  return run;
}

export function sha256(x: string) {
  return createHash('sha256').update(x).digest('hex');
}
export function randomId(length = 32) {
  const chars = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) out += chars[bytes[i] % chars.length];
  return out;
}

// ---------------------------------------------------------------------------------------
// Startup

export async function storageLoad() {
  const rows = await query<{ key: string; value: any }>('SELECT key, value FROM settings');
  const stored = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  settings = {
    name: stored.name ?? DEFAULT_NAME,
    description: stored.description ?? DEFAULT_DESCRIPTION,
    icon: stored.icon ?? DEFAULT_ICON,
    mode: stored.mode ?? DEFAULT_MODE,
    locked: stored.locked ?? false,
    dbId: stored.dbId ?? randomUUID(),
  };
  for (const [k, v] of Object.entries(settings)) {
    if (!(k in stored)) await saveSetting(k as keyof ServerSettings, v);
  }

  entryCount = (await queryOne<{ n: number }>('SELECT COALESCE(MAX(entry), 0)::int AS n FROM entries'))!.n;
  elementCount = (await queryOne<{ n: number }>('SELECT COALESCE(MAX(id), 0)::int AS n FROM elements'))!.n;

  if (elementCount === 0) {
    log.info('Empty database: adding the four starting elements');
    await seedStartingElements();
  }
  log.info(`Loaded ${elementCount} elements, ${entryCount} log entries. Mode: ${settings.mode}.`);
}

async function seedStartingElements() {
  const start: [string, DynamicColor][] = [
    ['Air', { base: 'blue', saturation: 0.5, lightness: 0.5 }],
    ['Earth', { base: 'brown', saturation: -0.1, lightness: -0.5 }],
    ['Fire', { base: 'orange', saturation: 0, lightness: 0 }],
    ['Water', { base: 'dark-blue', saturation: 0, lightness: 0 }],
  ];
  for (const [text, color] of start) {
    await addElement({ text, color, creators: [] });
  }
}

// ---------------------------------------------------------------------------------------
// Settings

export function getSettings(): ServerSettings {
  return settings;
}
async function saveSetting(key: keyof ServerSettings, value: any) {
  await query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value',
    [key, JSON.stringify(value)]);
}
export async function updateSettings(patch: Partial<ServerSettings>) {
  const allowed: (keyof ServerSettings)[] = ['name', 'description', 'icon', 'mode', 'locked'];
  for (const key of allowed) {
    if (patch[key] !== undefined) {
      (settings as any)[key] = patch[key];
      await saveSetting(key, patch[key]);
    }
  }
  events.emit('settings', settings);
  return settings;
}

// ---------------------------------------------------------------------------------------
// Entry log

async function addEntry(c: PoolClient, data: EntryNoNumber): Promise<Entry> {
  const entry = entryCount + 1;
  await c.query('INSERT INTO entries (entry, type, data) VALUES ($1, $2, $3)', [entry, data.type, JSON.stringify(data)]);
  entryCount = entry;
  return { entry, ...data } as Entry;
}

function rowToEntry(r: { entry: number; data: any }): Entry {
  return { entry: r.entry, ...r.data };
}

export function getEntryCount() {
  return entryCount;
}
export function getElementCount() {
  return elementCount;
}

export async function getEntriesAfter(lastEntry: number, limit = 1_000_000): Promise<Entry[]> {
  const rows = await query('SELECT entry, data FROM entries WHERE entry > $1 ORDER BY entry LIMIT $2', [lastEntry, limit]);
  return rows.map(rowToEntry);
}
export async function getEntriesFromDate(date: Date): Promise<Entry[]> {
  const rows = await query('SELECT entry, data FROM entries WHERE created_at >= $1 ORDER BY entry', [date]);
  return rows.map(rowToEntry);
}
/** Streams the whole log as newline-delimited JSON, in batches, without loading it all in memory. */
export async function* streamAllEntries(batch = 5000): AsyncGenerator<string> {
  let after = 0;
  while (true) {
    const rows = await query('SELECT entry, data FROM entries WHERE entry > $1 ORDER BY entry LIMIT $2', [after, batch]);
    if (rows.length === 0) return;
    yield rows.map((r) => JSON.stringify(rowToEntry(r))).join('\n') + '\n';
    after = rows[rows.length - 1].entry;
  }
}

// ---------------------------------------------------------------------------------------
// Elements and combinations (call these from inside serialize())

export async function getElementIdByName(name: string): Promise<string | null> {
  const r = await queryOne<{ id: number }>('SELECT id FROM elements WHERE storage_id = $1', [elementNameToStorageID(name)]);
  return r ? r.id.toString() : null;
}

interface NewElement {
  text: string;
  color: DynamicColor;
  /** Private ids of the creators (max 2). */
  creators: string[];
}
export async function addElement(elem: NewElement): Promise<string> {
  const creatorsPrivate = elem.creators.filter(Boolean).slice(0, 2);
  const creatorsPublic: string[] = [];
  for (const p of creatorsPrivate) creatorsPublic.push(await getPublicId(p));

  const id = elementCount + 1;
  const entry = await tx(async (c) => {
    await c.query(
      'INSERT INTO elements (id, name, storage_id, color, creators, creators_private) VALUES ($1, $2, $3, $4, $5, $6)',
      [id, elem.text, elementNameToStorageID(elem.text), JSON.stringify(elem.color), creatorsPublic, creatorsPrivate]);
    await c.query('INSERT INTO element_comments (id, user1, user2) VALUES ($1, $2, $3)',
      [id.toString(), creatorsPrivate[0] || null, creatorsPrivate[1] || null]);
    for (const p of new Set(creatorsPrivate)) {
      await c.query('UPDATE users SET element_count = element_count + 1 WHERE private_id = $1', [p]);
    }
    return addEntry(c, {
      type: 'element',
      id: id.toString(),
      createdOn: Date.now(),
      color: elem.color,
      text: elem.text,
      creators: creatorsPublic,
    });
  });
  elementCount = id;
  events.emit('entry', entry);
  return id.toString();
}

export async function getCombo(recipe: string): Promise<string | null> {
  const r = await queryOne<{ result: number }>('SELECT result FROM combos WHERE recipe = $1', [recipe]);
  return r ? r.result.toString() : null;
}

export async function addCombo(a: string, b: string, result: string) {
  [a, b] = [a, b].sort();
  const recipe = a + '+' + b;
  const entry = await tx(async (c) => {
    await c.query('INSERT INTO combos (recipe, a, b, result) VALUES ($1, $2, $3, $4) ON CONFLICT (recipe) DO NOTHING',
      [recipe, parseInt(a), parseInt(b), parseInt(result)]);
    await c.query('INSERT INTO suggestions (recipe, data, updated_at) VALUES ($1, $2, now()) ON CONFLICT (recipe) DO UPDATE SET data = EXCLUDED.data, updated_at = now()',
      [recipe, JSON.stringify({ finished: true, result } as DbFinishedSuggestion)]);
    return addEntry(c, { type: 'combo', recipe, result });
  });
  events.emit('entry', entry);
}

export async function getSuggestion(recipe: string): Promise<DbSuggestion | DbFinishedSuggestion | null> {
  const r = await queryOne<{ data: any }>('SELECT data FROM suggestions WHERE recipe = $1', [recipe]);
  return r ? r.data : null;
}
export async function setSuggestion(recipe: string, data: DbSuggestion | DbFinishedSuggestion) {
  await query('INSERT INTO suggestions (recipe, data, updated_at) VALUES ($1, $2, now()) ON CONFLICT (recipe) DO UPDATE SET data = EXCLUDED.data, updated_at = now()',
    [recipe, JSON.stringify(data)]);
}

// ---------------------------------------------------------------------------------------
// Users

export interface UserRow {
  private_id: string;
  public_id: string;
  display: string;
  element_count: number;
  suggest_count: number;
  vote_count: number;
  banned: boolean;
}

export async function getUser(privateId: string): Promise<UserRow | null> {
  return queryOne<UserRow>('SELECT * FROM users WHERE private_id = $1', [privateId]);
}
/** Returns the user, creating it if needed, and refreshes its display name. */
export async function touchUser(privateId: string, display?: string): Promise<UserRow> {
  const name = (display ?? '').slice(0, 32);
  const existing = await getUser(privateId);
  if (existing) {
    if (display !== undefined && display !== existing.display) {
      await query('UPDATE users SET display = $2, last_seen = now() WHERE private_id = $1', [privateId, name]);
      existing.display = name;
    } else {
      await query('UPDATE users SET last_seen = now() WHERE private_id = $1', [privateId]);
    }
    return existing;
  }
  const publicId = randomId(32);
  await query('INSERT INTO users (private_id, public_id, display) VALUES ($1, $2, $3) ON CONFLICT (private_id) DO NOTHING',
    [privateId, publicId, name]);
  return (await getUser(privateId))!;
}
export async function getPublicId(privateId: string): Promise<string> {
  const r = await queryOne<{ public_id: string }>('SELECT public_id FROM users WHERE private_id = $1', [privateId]);
  return r?.public_id ?? 'null-user';
}
export async function bumpUserCounter(privateId: string, column: 'suggest_count' | 'vote_count') {
  await query(`UPDATE users SET ${column} = ${column} + 1 WHERE private_id = $1`, [privateId]);
}
/** public id -> display name, for everyone who has created an element (Elemental 4 /profiles). */
export async function dumpProfiles(): Promise<Record<string, string>> {
  const rows = await query<{ public_id: string; display: string }>('SELECT public_id, display FROM users WHERE element_count > 0');
  return Object.fromEntries(rows.map((r) => [r.public_id, r.display]));
}

export async function addElementComment(elementId: string, privateId: string, comment: string) {
  const row = await queryOne('SELECT * FROM element_comments WHERE id = $1', [elementId]);
  if (!row) return false;
  let column: 'comment1' | 'comment2';
  if (row.user1 === privateId && !row.comment1) column = 'comment1';
  else if (row.user2 === privateId && !row.comment2) column = 'comment2';
  else return false;
  const user = await getPublicId(privateId);
  const entry = await tx(async (c) => {
    await c.query(`UPDATE element_comments SET ${column} = true WHERE id = $1`, [elementId]);
    return addEntry(c, { type: 'comment', id: elementId, user, comment });
  });
  events.emit('entry', entry);
  return true;
}

// ---------------------------------------------------------------------------------------
// IP trust cache (VPN detection)

export async function getIpTrust(ipHash: string): Promise<boolean | null> {
  const r = await queryOne<{ trust: boolean; expire: string }>('SELECT trust, expire FROM ip_trust WHERE ip_hash = $1', [ipHash]);
  if (r && Date.now() < Number(r.expire)) return r.trust;
  return null;
}
export async function setIpTrust(ipHash: string, trust: boolean, ttlMs: number) {
  await query('INSERT INTO ip_trust (ip_hash, trust, expire) VALUES ($1, $2, $3) ON CONFLICT (ip_hash) DO UPDATE SET trust = EXCLUDED.trust, expire = EXCLUDED.expire',
    [ipHash, trust, Date.now() + ttlMs]);
}

// ---------------------------------------------------------------------------------------
// Scoreboard and stats (public, read-only)

export async function getScoreboard(limit: number) {
  const players = await query(
    `SELECT public_id, display, element_count, suggest_count, vote_count
       FROM users
      WHERE banned = false AND (element_count > 0 OR suggest_count > 0)
      ORDER BY element_count DESC, suggest_count DESC, created_at ASC
      LIMIT $1`, [limit]);
  return players.map((p, i) => ({
    rank: i + 1,
    publicId: p.public_id,
    name: p.display && p.display !== '[Ask on Element Suggestion]' ? p.display : 'Anonymous',
    elements: p.element_count,
    suggestions: p.suggest_count,
    votes: p.vote_count,
  }));
}

export async function getStats() {
  const r = await queryOne(
    `SELECT (SELECT COUNT(*) FROM elements)::int AS elements,
            (SELECT COUNT(*) FROM combos)::int AS combos,
            (SELECT COUNT(*) FROM users WHERE element_count > 0 OR suggest_count > 0)::int AS players,
            (SELECT COUNT(*) FROM suggestions WHERE (data->>'finished')::boolean = false)::int AS pending`);
  return r;
}

export async function getRecentElements(limit: number) {
  const rows = await query(
    `SELECT e.id, e.name, e.color, e.created_at,
            COALESCE((SELECT array_agg(COALESCE(NULLIF(u.display, ''), 'Anonymous'))
                        FROM users u WHERE u.public_id = ANY(e.creators)), '{}') AS creators
       FROM elements e ORDER BY e.id DESC LIMIT $1`, [limit]);
  return rows.map((r) => ({ id: String(r.id), name: r.name, color: r.color, createdAt: r.created_at, creators: r.creators }));
}

// ---------------------------------------------------------------------------------------
// Audit log

export async function audit(actor: string, action: string, details: object = {}) {
  try {
    await query('INSERT INTO audit_log (actor, action, details) VALUES ($1, $2, $3)', [actor, action, JSON.stringify(details)]);
  } catch (e) {
    log.warn('audit log failed', (e as Error).message);
  }
}

// ---------------------------------------------------------------------------------------
// Admin operations. Anything that changes past log entries renumbers the log and issues a
// new dbId so every client re-downloads a consistent copy.

async function renumberAndRotate(c: PoolClient) {
  await c.query('UPDATE entries SET entry = -entry');
  await c.query(`UPDATE entries SET entry = sub.rn
                   FROM (SELECT entry, row_number() OVER (ORDER BY entry DESC) AS rn FROM entries) sub
                  WHERE entries.entry = sub.entry`);
  const r = await c.query('SELECT COALESCE(MAX(entry), 0)::int AS n FROM entries');
  entryCount = r.rows[0].n;
  settings.dbId = randomUUID();
  await c.query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value',
    ['dbId', JSON.stringify(settings.dbId)]);
}

export async function adminUpdateElement(id: string, patch: { text?: string; color?: DynamicColor }) {
  return serialize(async () => {
    const el = await queryOne('SELECT * FROM elements WHERE id = $1', [parseInt(id)]);
    if (!el) throw new Error('Element not found');
    const text = patch.text ?? el.name;
    const color = patch.color ?? el.color;
    if (patch.text) {
      const clash = await queryOne('SELECT id FROM elements WHERE storage_id = $1 AND id <> $2', [elementNameToStorageID(text), el.id]);
      if (clash) throw new Error(`Another element (#${clash.id}) already has that name`);
    }
    await tx(async (c) => {
      await c.query('UPDATE elements SET name = $2, storage_id = $3, color = $4 WHERE id = $1',
        [el.id, text, elementNameToStorageID(text), JSON.stringify(color)]);
      await c.query(`UPDATE entries SET data = data || $2::jsonb WHERE type = 'element' AND data->>'id' = $1`,
        [id, JSON.stringify({ text, color })]);
      await renumberAndRotate(c);
    });
    events.emit('reset', settings.dbId);
  });
}

export async function adminDeleteCombo(recipe: string) {
  return serialize(async () => {
    await tx(async (c) => {
      const r = await c.query('DELETE FROM combos WHERE recipe = $1', [recipe]);
      if (r.rowCount === 0) throw new Error('Combination not found');
      await c.query('DELETE FROM suggestions WHERE recipe = $1', [recipe]);
      await c.query(`DELETE FROM entries WHERE type = 'combo' AND data->>'recipe' = $1`, [recipe]);
      await renumberAndRotate(c);
    });
    events.emit('reset', settings.dbId);
  });
}

export async function adminResetDatabase() {
  return serialize(async () => {
    await tx(async (c) => {
      await c.query('TRUNCATE entries, elements, combos, suggestions, element_comments');
      await c.query('UPDATE users SET element_count = 0, suggest_count = 0, vote_count = 0');
      entryCount = 0;
      elementCount = 0;
      settings.dbId = randomUUID();
      await c.query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value',
        ['dbId', JSON.stringify(settings.dbId)]);
    });
    await seedStartingElements();
    events.emit('reset', settings.dbId);
  });
}

export async function adminSetBanned(publicId: string, banned: boolean) {
  const r = await query('UPDATE users SET banned = $2 WHERE public_id = $1 RETURNING public_id', [publicId, banned]);
  if (r.length === 0) throw new Error('User not found');
}

export async function adminDeleteSuggestion(recipe: string) {
  return serialize(async () => {
    const r = await query(`DELETE FROM suggestions WHERE recipe = $1 AND (data->>'finished')::boolean = false RETURNING recipe`, [recipe]);
    if (r.length === 0) throw new Error('Pending suggestion not found');
  });
}

export { pool };
