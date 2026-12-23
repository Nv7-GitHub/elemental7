// Admin API, protected by ADMIN_TOKEN (Authorization: Bearer <token>).
// Used by the admin client, which runs on its own port and proxies to every game server.
import { Router, json } from 'express';
import { timingSafeEqual, createHash } from 'crypto';
import { ADMIN_TOKEN, DB_NAME, SERVER_ID } from './config';
import { asyncRoute } from './http-util';
import { query, queryOne } from './db';
import {
  adminDeleteCombo, adminDeleteSuggestion, adminResetDatabase, adminSetBanned, adminUpdateElement, audit,
  getEntryCount, getRecentElements, getSettings, getStats, updateSettings,
} from './storage';
import { cleanElementName } from './api-v1';
import { SERVER_VERSION } from './version';

const PALETTE = ['white', 'black', 'grey', 'brown', 'red', 'orange', 'yellow', 'yellow-green',
  'green', 'aqua', 'blue', 'dark-blue', 'purple', 'magenta', 'hot-pink'];

function tokenMatches(given: string) {
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(ADMIN_TOKEN).digest();
  return timingSafeEqual(a, b);
}

function page(q: any) {
  const limit = Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), 200);
  const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
  return { limit, offset };
}

export default function apiAdmin() {
  const router = Router();

  router.use('/api/admin', (req, res, next) => {
    if (!ADMIN_TOKEN) return res.status(404).send({ error: 'admin api disabled (set ADMIN_TOKEN)' });
    const m = (req.headers.authorization || '').match(/^Bearer (.+)$/);
    if (!m || !tokenMatches(m[1])) return res.status(401).send({ error: 'unauthorized' });
    next();
  }, json({ limit: '16kb' }));

  const actor = (req: any) => 'admin' + (req.headers['x-admin-user'] ? ':' + String(req.headers['x-admin-user']).slice(0, 32) : '');

  router.get('/api/admin/overview', asyncRoute(async (req, res) => {
    res.send({
      serverId: SERVER_ID,
      database: DB_NAME,
      version: SERVER_VERSION,
      settings: getSettings(),
      stats: { ...(await getStats()), entries: getEntryCount() },
      recent: await getRecentElements(10),
      uptime: process.uptime(),
    });
  }));

  router.put('/api/admin/settings', asyncRoute(async (req, res) => {
    const b = req.body || {};
    const patch: any = {};
    if (typeof b.name === 'string') patch.name = b.name.slice(0, 64);
    if (typeof b.description === 'string') patch.description = b.description.slice(0, 500);
    if (typeof b.icon === 'string') patch.icon = b.icon.slice(0, 500);
    if (b.mode === 'anarchy' || b.mode === 'voting') patch.mode = b.mode;
    if (typeof b.locked === 'boolean') patch.locked = b.locked;
    const s = await updateSettings(patch);
    await audit(actor(req), 'settings', patch);
    res.send(s);
  }));

  router.get('/api/admin/elements', asyncRoute(async (req, res) => {
    const { limit, offset } = page(req.query);
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const where = q ? (/^\d+$/.test(q) ? 'WHERE e.id = $3' : 'WHERE e.name ILIKE $3') : '';
    const params: any[] = [limit, offset];
    if (q) params.push(/^\d+$/.test(q) ? parseInt(q) : `%${q.replace(/[%_\\]/g, '\\$&')}%`);
    const rows = await query(
      `SELECT e.id, e.name, e.color, e.created_at,
              (SELECT COUNT(*) FROM combos c WHERE c.result = e.id)::int AS recipes,
              (SELECT COUNT(*) FROM combos c WHERE c.a = e.id OR c.b = e.id)::int AS uses,
              COALESCE((SELECT array_agg(COALESCE(NULLIF(u.display,''),'Anonymous')) FROM users u WHERE u.public_id = ANY(e.creators)), '{}') AS creators
         FROM elements e ${where} ORDER BY e.id DESC LIMIT $1 OFFSET $2`, params);
    const total = await queryOne(`SELECT COUNT(*)::int AS n FROM elements e ${where.replace('$3', '$1')}`, q ? [params[2]] : []);
    res.send({ total: total.n, elements: rows });
  }));

  router.get('/api/admin/elements/:id', asyncRoute(async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const el = await queryOne('SELECT id, name, color, created_at, creators FROM elements WHERE id = $1', [id]);
    if (!el) return res.status(404).send({ error: 'not found' });
    const recipes = await query(
      `SELECT c.recipe, a.name AS a_name, b.name AS b_name, c.created_at FROM combos c
         JOIN elements a ON a.id = c.a JOIN elements b ON b.id = c.b WHERE c.result = $1 ORDER BY c.created_at`, [id]);
    const uses = await query(
      `SELECT c.recipe, r.name AS result_name, c.result, c.created_at FROM combos c
         JOIN elements r ON r.id = c.result WHERE c.a = $1 OR c.b = $1 ORDER BY c.created_at DESC LIMIT 200`, [id]);
    res.send({ element: el, recipes, uses });
  }));

  router.patch('/api/admin/elements/:id', asyncRoute(async (req, res) => {
    const b = req.body || {};
    const patch: any = {};
    if (typeof b.text === 'string') {
      patch.text = cleanElementName(b.text);
      if (!patch.text) return res.status(400).send({ error: 'Name cannot be empty' });
    }
    if (b.color && PALETTE.includes(b.color.base)) {
      const clamp = (x: any) => Math.max(-1, Math.min(1, Number(x) || 0));
      patch.color = { base: b.color.base, saturation: clamp(b.color.saturation), lightness: clamp(b.color.lightness) };
    }
    try {
      await adminUpdateElement(req.params.id, patch);
    } catch (e) {
      return res.status(400).send({ error: (e as Error).message });
    }
    await audit(actor(req), 'edit-element', { id: req.params.id, ...patch });
    res.send({ ok: true, dbId: getSettings().dbId });
  }));

  router.delete('/api/admin/combos/:recipe', asyncRoute(async (req, res) => {
    try {
      await adminDeleteCombo(req.params.recipe);
    } catch (e) {
      return res.status(400).send({ error: (e as Error).message });
    }
    await audit(actor(req), 'delete-combo', { recipe: req.params.recipe });
    res.send({ ok: true });
  }));

  router.get('/api/admin/users', asyncRoute(async (req, res) => {
    const { limit, offset } = page(req.query);
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const params: any[] = [limit, offset];
    let where = '';
    if (q) {
      where = 'WHERE display ILIKE $3 OR public_id = $4';
      params.push(`%${q.replace(/[%_\\]/g, '\\$&')}%`, q);
    }
    const rows = await query(
      `SELECT public_id, display, element_count, suggest_count, vote_count, banned, created_at, last_seen
         FROM users ${where} ORDER BY element_count DESC, last_seen DESC LIMIT $1 OFFSET $2`, params);
    res.send({ users: rows });
  }));

  router.post('/api/admin/users/:publicId/ban', asyncRoute(async (req, res) => {
    const banned = req.body?.banned !== false;
    try {
      await adminSetBanned(req.params.publicId, banned);
    } catch (e) {
      return res.status(404).send({ error: (e as Error).message });
    }
    await audit(actor(req), banned ? 'ban-user' : 'unban-user', { publicId: req.params.publicId });
    res.send({ ok: true });
  }));

  router.get('/api/admin/suggestions', asyncRoute(async (req, res) => {
    const { limit, offset } = page(req.query);
    const rows = await query(
      `SELECT recipe, data, updated_at FROM suggestions WHERE (data->>'finished')::boolean = false
        ORDER BY updated_at DESC LIMIT $1 OFFSET $2`, [limit, offset]);
    const ids = [...new Set(rows.flatMap((r) => r.recipe.split('+').map((x: string) => parseInt(x))))];
    const names = Object.fromEntries((await query('SELECT id, name FROM elements WHERE id = ANY($1)', [ids])).map((r) => [r.id, r.name]));
    res.send({
      suggestions: rows.map((r) => ({
        recipe: r.recipe,
        recipeNames: r.recipe.split('+').map((x: string) => names[x] ?? '#' + x),
        updatedAt: r.updated_at,
        voters: r.data.votes?.length ?? 0,
        options: (r.data.results || []).map((x: any) => ({ name: x.variants?.[0]?.text ?? x.name, score: Math.round(x.score * 100) / 100, votes: x.voteCount })),
      })),
    });
  }));

  router.delete('/api/admin/suggestions/:recipe', asyncRoute(async (req, res) => {
    try {
      await adminDeleteSuggestion(req.params.recipe);
    } catch (e) {
      return res.status(404).send({ error: (e as Error).message });
    }
    await audit(actor(req), 'delete-suggestion', { recipe: req.params.recipe });
    res.send({ ok: true });
  }));

  router.get('/api/admin/audit', asyncRoute(async (req, res) => {
    const { limit, offset } = page(req.query);
    res.send({ events: await query('SELECT id, at, actor, action, details FROM audit_log ORDER BY id DESC LIMIT $1 OFFSET $2', [limit, offset]) });
  }));

  router.post('/api/admin/reset', asyncRoute(async (req, res) => {
    if (req.body?.confirm !== SERVER_ID) {
      return res.status(400).send({ error: `Send {"confirm":"${SERVER_ID}"} to reset this server` });
    }
    await adminResetDatabase();
    await audit(actor(req), 'reset-database', {});
    res.send({ ok: true });
  }));

  return router;
}
