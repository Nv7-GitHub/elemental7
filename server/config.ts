// Server configuration, read from environment variables.
//
// Each game server is one process with its own port and its own database. Several servers
// can share one Postgres instance: set the same DATABASE_URL and a different DB_NAME (or
// SERVER_ID) for each of them.
//
// Config is loaded, in order of priority, from:
//   1. real environment variables
//   2. the file given by `--env <file>` or ENV_FILE
//   3. ./.env (if present)
import * as dotenv from 'dotenv';
import { existsSync } from 'fs';
import { resolve } from 'path';

function loadEnvFile() {
  const argIndex = process.argv.indexOf('--env');
  const file = (argIndex !== -1 && process.argv[argIndex + 1]) || process.env.ENV_FILE || '.env';
  const path = resolve(process.cwd(), file);
  if (existsSync(path)) {
    dotenv.config({ path, override: false });
    return path;
  }
  return null;
}
export const ENV_FILE_USED = loadEnvFile();

const env = process.env;

function str(name: string, def = ''): string {
  const v = env[name];
  return v === undefined || v === '' ? def : v;
}
function int(name: string, def: number): number {
  const v = parseInt(env[name] || '', 10);
  return Number.isFinite(v) ? v : def;
}
function bool(name: string, def: boolean): boolean {
  const v = (env[name] || '').toLowerCase();
  if (v === '') return def;
  return ['1', 'true', 'yes', 'on'].includes(v);
}
function slug(x: string) {
  return x.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'default';
}

export type ServerMode = 'anarchy' | 'voting';

/** Short identifier for this server, e.g. "anarchy". Used for the default database name. */
export const SERVER_ID = slug(str('SERVER_ID', 'anarchy'));

/** Port to listen on (plain HTTP; put TLS on your reverse proxy). */
export const PORT = int('PORT', 8001);
export const HOST = str('HOST', '0.0.0.0');

/** Connection string for the database *server*, e.g. postgres://user:pass@db-host:5432/postgres */
export const DATABASE_URL = str('DATABASE_URL', 'postgres://postgres:postgres@localhost:5432/postgres');
/** Database used by this game server. Created automatically if it does not exist. */
export const DB_NAME = str('DB_NAME', 'elemental_' + SERVER_ID);
/** Create DB_NAME on the database server if it is missing (needs CREATEDB permission). */
export const DB_AUTO_CREATE = bool('DB_AUTO_CREATE', true);
export const DB_POOL_SIZE = int('DB_POOL_SIZE', 10);
export const DB_SSL = bool('DB_SSL', false);

/** Default settings. Once the server has started, these can be changed in the admin client. */
export const DEFAULT_MODE: ServerMode = str('SERVER_MODE', 'anarchy') === 'voting' ? 'voting' : 'anarchy';
export const DEFAULT_NAME = str('SERVER_NAME', DEFAULT_MODE === 'anarchy' ? 'Anarchy' : 'Elemental Server');
export const DEFAULT_DESCRIPTION = str('SERVER_DESCRIPTION',
  DEFAULT_MODE === 'anarchy'
    ? 'Anarchy mode: the first suggestion for a combination is added instantly.'
    : 'Suggestions are voted into the game by players.');
export const DEFAULT_ICON = str('SERVER_ICON', '');

/** Voting mode equations (same defaults as Elemental 4/7). */
export const VOTE_THRESHOLD_EQUATION = str('VOTE_THRESHOLD_EQUATION', '(4-0.1*voters)+(100^(-hours+1.5)+1.03^(-hours+48))');
export const VOTE_SCORES_EQUATION = str('VOTE_SCORES_EQUATION', '-2^(-hours*1.8)+1');

/** Trust X-Forwarded-For from a reverse proxy. Turn off if the server is exposed directly. */
export const TRUST_PROXY = bool('TRUST_PROXY', true);
/** Allowed CORS origins, comma separated, or * for any. Game clients run on other origins, so * is the default. */
export const CORS_ORIGINS = str('CORS_ORIGINS', '*');

/** Shared secret for the admin API. Admin API is disabled when empty. */
export const ADMIN_TOKEN = str('ADMIN_TOKEN', '');

/** Optional proxycheck.io API key, to block VPN votes (voting mode only). */
export const PROXYCHECK_KEY = str('PROXYCHECK_KEY', str('IP_DUPLICATION_KEY2', ''));

/** For local testing only: every request counts as a different voter. */
export const DEV_VOTE_NO_CHECK = bool('DEV_VOTE_NO_CHECK', false);

export const MAX_ELEMENT_NAME = int('MAX_ELEMENT_NAME', 50);
