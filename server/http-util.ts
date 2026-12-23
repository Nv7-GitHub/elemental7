import { Request, Response, NextFunction } from 'express';
import { DEV_VOTE_NO_CHECK } from './config';

/** Client IP. With TRUST_PROXY on, express already resolves X-Forwarded-For into req.ip. */
export function clientIp(req: Request): string {
  if (DEV_VOTE_NO_CHECK) return Math.random().toString();
  return (req.ip || req.socket.remoteAddress || '0.0.0.0').replace(/^::ffff:/, '');
}

export interface E4User {
  id: string;
  name: string;
}

/** Parses the Elemental 4 auth header: Elemental4User "<32 char secret>" "<display name>" */
export function parseE4User(req: Request): E4User | null {
  let header = req.headers.authorization || '';
  try {
    header = decodeURIComponent(header);
  } catch {
    return null;
  }
  const m = header.match(/^Elemental4User "([a-zA-Z0-9]{32})"(?: "(.{0,32})")? ?$/);
  if (!m) return null;
  return { id: m[1], name: (m[2] || '').replace(/[\u0000-\u001f]/g, '').trim() };
}

export function requireE4User(req: Request, res: Response): E4User | null {
  const user = parseE4User(req);
  if (!user) {
    res.setHeader('WWW-Authenticate', 'Elemental4User realm="Elemental 4 User"');
    res.status(401).send({ error: 'unauthorized' });
  }
  return user;
}

/** Reads a small JSON body regardless of content-type (older clients send text/plain). */
export function parseJsonBody(req: Request): any {
  const raw = typeof req.body === 'string' ? req.body : req.body instanceof Buffer ? req.body.toString('utf8') : null;
  if (raw === null) return req.body && typeof req.body === 'object' ? req.body : null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** Fixed-window rate limiter, per IP. */
export function rateLimit(max: number, windowMs: number) {
  const hits = new Map<string, { n: number; reset: number }>();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  }, windowMs).unref();
  return (req: Request, res: Response, next: NextFunction) => {
    const key = clientIp(req);
    const now = Date.now();
    let h = hits.get(key);
    if (!h || h.reset < now) {
      h = { n: 0, reset: now + windowMs };
      hits.set(key, h);
    }
    if (++h.n > max) {
      res.setHeader('Retry-After', Math.ceil((h.reset - now) / 1000).toString());
      res.status(429).send({ error: 'too many requests' });
      return;
    }
    next();
  };
}

export const asyncRoute = (fn: (req: Request, res: Response, next: NextFunction) => Promise<any>) =>
  (req: Request, res: Response, next: NextFunction) => fn(req, res, next).catch(next);
