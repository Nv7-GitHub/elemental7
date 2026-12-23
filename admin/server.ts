// Elemental 12 admin client. Runs on its own port, signs admins in with a password, and
// proxies their requests to each game server's /api/admin API using ADMIN_TOKEN, so the
// token never reaches the browser.
//
//   ADMIN_PORT=8090 ADMIN_PASSWORD=... ADMIN_TOKEN=... ADMIN_SERVERS=normal=http://localhost:8002,anarchy=http://localhost:8001 \
//     node dist_server/admin/server.js [--env config/admin.env]
import express, { Request, Response, NextFunction } from 'express';
import { randomBytes, timingSafeEqual, createHash } from 'crypto';
import { existsSync } from 'fs';
import { join, resolve } from 'path';
import * as dotenv from 'dotenv';

(function loadEnv() {
  const i = process.argv.indexOf('--env');
  const file = (i !== -1 && process.argv[i + 1]) || process.env.ENV_FILE || '.env';
  const p = resolve(process.cwd(), file);
  if (existsSync(p)) dotenv.config({ path: p, override: false });
})();

const env = process.env;
const PORT = parseInt(env.ADMIN_PORT || env.PORT || '8090', 10);
const HOST = env.HOST || '0.0.0.0';
const PASSWORD = env.ADMIN_PASSWORD || '';
const TOKEN = env.ADMIN_TOKEN || '';
const SESSION_HOURS = parseFloat(env.ADMIN_SESSION_HOURS || '12');
const PUBLIC_DIR = [join(__dirname, '../../admin/public'), join(process.cwd(), 'admin/public')].find((p) => existsSync(p))!;

interface Backend {
  id: number;
  label: string;
  url: string;
  token: string;
}

/** ADMIN_SERVERS: comma separated "url" or "label=url" entries; append "#token" to use a different token for one server. */
function parseServers(): Backend[] {
  return (env.ADMIN_SERVERS || env.GAME_SERVERS || 'normal=http://localhost:8002,anarchy=http://localhost:8001')
    .split(',').map((s) => s.trim()).filter(Boolean)
    .map((entry, id) => {
      let label = '';
      let rest = entry;
      const eq = entry.indexOf('=');
      if (eq > 0 && !entry.slice(0, eq).includes('://')) {
        label = entry.slice(0, eq);
        rest = entry.slice(eq + 1);
      }
      const [url, token] = rest.split('#');
      return { id, label: label || url.replace(/^https?:\/\//, ''), url: url.replace(/\/+$/, ''), token: token || TOKEN };
    });
}
const BACKENDS = parseServers();

if (!PASSWORD || PASSWORD.length < 8) {
  console.error('ADMIN_PASSWORD must be set (at least 8 characters).');
  process.exit(1);
}
if (!TOKEN && BACKENDS.some((b) => !b.token)) {
  console.error('ADMIN_TOKEN must be set (the same value as on your game servers).');
  process.exit(1);
}

// ---------------------------------------------------------------------------------------
// Sessions (in memory; signing in again after a restart is fine for an admin tool)

const sessions = new Map<string, number>();
const COOKIE = 'e12admin';

function safeEqual(a: string, b: string) {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}
function getSession(req: Request): string | null {
  const m = (req.headers.cookie || '').match(new RegExp('(?:^|;\\s*)' + COOKIE + '=([a-f0-9]{64})'));
  if (!m) return null;
  const exp = sessions.get(m[1]);
  if (!exp || exp < Date.now()) {
    sessions.delete(m[1]);
    return null;
  }
  return m[1];
}
function setCookie(req: Request, res: Response, value: string, maxAge: number) {
  const secure = req.secure ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`);
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of sessions) if (v < now) sessions.delete(k);
}, 60_000).unref();

const loginAttempts = new Map<string, { n: number; reset: number }>();
function tooManyAttempts(ip: string) {
  const now = Date.now();
  let a = loginAttempts.get(ip);
  if (!a || a.reset < now) {
    a = { n: 0, reset: now + 15 * 60_000 };
    loginAttempts.set(ip, a);
  }
  return ++a.n > 10;
}

// ---------------------------------------------------------------------------------------

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);
app.use((req, res, next) => {
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: https: http:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'");
  next();
});
app.use(express.json({ limit: '16kb' }));

function requireSession(req: Request, res: Response, next: NextFunction) {
  if (!getSession(req)) return res.status(401).send({ error: 'Not signed in' });
  // Same-site cookie plus a custom header on writes keeps cross-site requests out.
  if (req.method !== 'GET' && req.headers['x-requested-with'] !== 'e12-admin') {
    return res.status(403).send({ error: 'Missing X-Requested-With header' });
  }
  next();
}

app.post('/api/login', (req, res) => {
  if (tooManyAttempts(req.ip || '')) return res.status(429).send({ error: 'Too many attempts. Try again in 15 minutes.' });
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!safeEqual(password, PASSWORD)) return res.status(401).send({ error: 'Wrong password' });
  loginAttempts.delete(req.ip || '');
  const sid = randomBytes(32).toString('hex');
  sessions.set(sid, Date.now() + SESSION_HOURS * 3600_000);
  setCookie(req, res, sid, Math.round(SESSION_HOURS * 3600));
  res.send({ ok: true });
});

app.post('/api/logout', (req, res) => {
  const sid = getSession(req);
  if (sid) sessions.delete(sid);
  setCookie(req, res, '', 0);
  res.send({ ok: true });
});

app.get('/api/me', (req, res) => res.send({ signedIn: !!getSession(req) }));

async function backendFetch(b: Backend, path: string, init: RequestInit = {}, timeoutMs = 8000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(b.url + path, {
      ...init,
      signal: ctrl.signal,
      headers: { ...(init.headers || {}), Authorization: `Bearer ${b.token}` },
    });
  } finally {
    clearTimeout(t);
  }
}

app.get('/api/servers', requireSession, async (req, res) => {
  const list = await Promise.all(BACKENDS.map(async (b) => {
    try {
      const r = await backendFetch(b, '/api/admin/overview', {}, 4000);
      if (r.status === 401) return { id: b.id, label: b.label, url: b.url, online: true, error: 'Token rejected: check ADMIN_TOKEN on this server' };
      if (!r.ok) return { id: b.id, label: b.label, url: b.url, online: true, error: `Admin API answered ${r.status}` };
      return { id: b.id, label: b.label, url: b.url, online: true, overview: await r.json() };
    } catch (e) {
      return { id: b.id, label: b.label, url: b.url, online: false, error: 'Not reachable' };
    }
  }));
  res.send({ servers: list });
});

app.all('/api/servers/:id/*', requireSession, async (req, res) => {
  const b = BACKENDS[parseInt(req.params.id, 10)];
  if (!b) return res.status(404).send({ error: 'Unknown server' });
  const sub = (req.params as any)[0] as string;
  if (!/^[A-Za-z0-9_\-+%./]*$/.test(sub) || sub.includes('..')) return res.status(400).send({ error: 'Bad path' });
  const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
  try {
    const r = await backendFetch(b, `/api/admin/${sub}${qs}`, {
      method: req.method,
      headers: { 'Content-Type': 'application/json', 'X-Admin-User': 'admin' },
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : JSON.stringify(req.body ?? {}),
    }, 30_000);
    res.status(r.status).type(r.headers.get('content-type') || 'application/json').send(Buffer.from(await r.arrayBuffer()));
  } catch (e) {
    res.status(502).send({ error: 'Game server not reachable' });
  }
});

app.use(express.static(PUBLIC_DIR, { extensions: ['html'] }));

app.listen(PORT, HOST, () => {
  console.log(`Elemental 12 admin on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  console.log(`  managing: ${BACKENDS.map((b) => `${b.label} (${b.url})`).join(', ')}`);
});
