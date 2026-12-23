// HTTP + Socket.IO server for one game server.
import express from 'express';
import { createServer, Server as HttpServer } from 'http';
import { Server as SocketServer } from 'socket.io';
import { CORS_ORIGINS, HOST, PORT, TRUST_PROXY } from './config';
import { events, getElementCount, getSettings } from './storage';
import { pool } from './db';
import apiV1 from './api-v1';
import apiE12 from './api-e12';
import apiAdmin from './api-admin';
import { SERVER_VERSION } from './version';
import * as log from './log';

const allowedOrigins = CORS_ORIGINS.split(',').map((x) => x.trim()).filter(Boolean);
function originAllowed(origin?: string) {
  return !origin || allowedOrigins.includes('*') || allowedOrigins.includes(origin);
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', TRUST_PROXY);

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (originAllowed(origin)) {
      res.setHeader('Access-Control-Allow-Origin', allowedOrigins.includes('*') ? '*' : origin || '*');
      // "Authorization" is never covered by a "*" wildcard, so echo what the browser asks for.
      res.setHeader('Access-Control-Allow-Headers', String(req.headers['access-control-request-headers'] || 'Authorization, Content-Type'));
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Elem4-Entry-Length');
      res.setHeader('Access-Control-Max-Age', '600');
      res.setHeader('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });

  // Elemental 4 clients POST JSON with assorted content types; parse bodies as text and let routes decide.
  app.use('/api/v1', express.text({ type: () => true, limit: '2kb' }));

  app.get('/', (req, res) => res.type('text/plain').send(`Elemental 12 server ${SERVER_VERSION} (${getSettings().name})`));
  app.get('/ping', (req, res) => res.send('pong'));
  app.get('/healthz', async (req, res) => {
    try {
      await pool.query('SELECT 1');
      res.send({ ok: true, elements: getElementCount() });
    } catch (e) {
      res.status(503).send({ ok: false });
    }
  });

  app.get('/elemental.json', (req, res) => {
    const s = getSettings();
    res.setHeader('Cache-Control', 'no-cache');
    res.send({
      type: 'elemental4',
      name: s.name,
      description: s.description,
      serverVersion: SERVER_VERSION,
      icon: s.icon || undefined,
      dbId: s.dbId,
      e12: { mode: s.mode, locked: s.locked, api: '/api/e12' },
    });
  });

  app.use(apiV1());
  app.use(apiE12());
  app.use(apiAdmin());

  app.use((req, res) => res.status(404).send({ error: 'not found' }));
  app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
    log.error(`${req.method} ${req.path}`, err?.stack || err);
    if (!res.headersSent) res.status(500).send({ error: 'internal error' });
    else res.end();
  });

  return app;
}

export function startHttp(): Promise<HttpServer> {
  const app = createApp();
  const server = createServer(app);

  const io = new SocketServer(server, {
    // Elemental 4/7 clients ship socket.io-client 2.x; allowEIO3 keeps them working.
    allowEIO3: true,
    // socket.io-client 2 polls with withCredentials, so the origin must be echoed with credentials allowed.
    cors: { origin: (origin, cb) => cb(null, originAllowed(origin)), credentials: true },
  });
  events.on('entry', (entry) => io.emit('new-entry', entry));
  events.on('reset', (dbId) => io.emit('db-reset', dbId));
  events.on('settings', (s) => io.emit('server-settings', { name: s.name, mode: s.mode, locked: s.locked }));

  return new Promise((resolve) => {
    server.listen(PORT, HOST, () => {
      log.info(`Listening on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
      resolve(server);
    });
  });
}
