// Elemental 12 extensions. Read-only, public. Legacy clients simply ignore these.
import { Router } from 'express';
import { asyncRoute } from './http-util';
import { getRecentElements, getScoreboard, getSettings, getStats } from './storage';
import { SERVER_VERSION } from './version';

function limitParam(x: any, def: number, max: number) {
  const n = parseInt(x, 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : def;
}

export default function apiE12() {
  const router = Router();

  router.get('/api/e12/info', asyncRoute(async (req, res) => {
    const s = getSettings();
    res.send({
      name: s.name,
      description: s.description,
      icon: s.icon || undefined,
      mode: s.mode,
      locked: s.locked,
      version: SERVER_VERSION,
      protocol: 'elemental4',
      features: ['scoreboard', 'recent', 'stats'],
      stats: await getStats(),
    });
  }));

  router.get('/api/e12/scoreboard', asyncRoute(async (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=15');
    res.send({ players: await getScoreboard(limitParam(req.query.limit, 25, 100)), stats: await getStats() });
  }));

  router.get('/api/e12/recent', asyncRoute(async (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=15');
    res.send({ elements: await getRecentElements(limitParam(req.query.limit, 10, 50)) });
  }));

  return router;
}
