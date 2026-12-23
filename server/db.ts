// Postgres connection + schema migrations.
//
// DATABASE_URL points at the database *server*. Every game server uses its own database
// (DB_NAME) on it, which is created on first start when DB_AUTO_CREATE is on.
import { Pool, PoolClient, Client } from 'pg';
import { DATABASE_URL, DB_AUTO_CREATE, DB_NAME, DB_POOL_SIZE, DB_SSL } from './config';
import * as log from './log';

export let pool: Pool;

function withDatabase(url: string, database: string) {
  const u = new URL(url);
  u.pathname = '/' + encodeURIComponent(database);
  return u.toString();
}
function quoteIdent(name: string) {
  return '"' + name.replace(/"/g, '""') + '"';
}
function redact(url: string) {
  try {
    const u = new URL(url);
    if (u.password) u.password = '***';
    return u.toString();
  } catch {
    return '(invalid url)';
  }
}

async function ensureDatabase() {
  const maintenanceUrl = DATABASE_URL;
  const client = new Client({ connectionString: maintenanceUrl, ssl: DB_SSL ? { rejectUnauthorized: false } : undefined });
  await client.connect();
  try {
    const exists = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [DB_NAME]);
    if (exists.rowCount === 0) {
      if (!DB_AUTO_CREATE) {
        throw new Error(`Database "${DB_NAME}" does not exist and DB_AUTO_CREATE is off.`);
      }
      log.db(`Creating database "${DB_NAME}"`);
      await client.query(`CREATE DATABASE ${quoteIdent(DB_NAME)}`);
    }
  } finally {
    await client.end();
  }
}

const MIGRATIONS: string[] = [
  // 1: initial schema
  `
  CREATE TABLE settings (
    key text PRIMARY KEY,
    value jsonb NOT NULL
  );
  -- The Elemental 4 "entry log": every element, combination and comment, in order.
  -- Clients download this log and replay it. Entry numbers must stay contiguous.
  CREATE TABLE entries (
    entry integer PRIMARY KEY,
    type text NOT NULL,
    data jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX entries_created_at ON entries (created_at);
  CREATE TABLE elements (
    id integer PRIMARY KEY,
    name text NOT NULL,
    storage_id text NOT NULL UNIQUE,
    color jsonb NOT NULL,
    creators text[] NOT NULL DEFAULT '{}',
    creators_private text[] NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE combos (
    recipe text PRIMARY KEY,
    a integer NOT NULL,
    b integer NOT NULL,
    result integer NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX combos_result ON combos (result);
  CREATE TABLE suggestions (
    recipe text PRIMARY KEY,
    data jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE users (
    private_id text PRIMARY KEY,
    public_id text NOT NULL UNIQUE,
    display text NOT NULL DEFAULT '',
    element_count integer NOT NULL DEFAULT 0,
    suggest_count integer NOT NULL DEFAULT 0,
    vote_count integer NOT NULL DEFAULT 0,
    banned boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_seen timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE element_comments (
    id text PRIMARY KEY,
    user1 text,
    comment1 boolean NOT NULL DEFAULT false,
    user2 text,
    comment2 boolean NOT NULL DEFAULT false
  );
  CREATE TABLE ip_trust (
    ip_hash text PRIMARY KEY,
    trust boolean NOT NULL,
    expire bigint NOT NULL
  );
  CREATE TABLE audit_log (
    id bigserial PRIMARY KEY,
    at timestamptz NOT NULL DEFAULT now(),
    actor text NOT NULL,
    action text NOT NULL,
    details jsonb NOT NULL DEFAULT '{}'
  );
  CREATE INDEX audit_log_at ON audit_log (at DESC);
  `,
];

async function migrate() {
  const client = await pool.connect();
  try {
    await client.query('CREATE TABLE IF NOT EXISTS schema_version (version integer NOT NULL)');
    const r = await client.query('SELECT version FROM schema_version LIMIT 1');
    let version: number = r.rows[0]?.version ?? 0;
    if (r.rowCount === 0) await client.query('INSERT INTO schema_version (version) VALUES (0)');
    while (version < MIGRATIONS.length) {
      log.db(`Applying migration ${version + 1}`);
      await client.query('BEGIN');
      try {
        await client.query(MIGRATIONS[version]);
        await client.query('UPDATE schema_version SET version = $1', [version + 1]);
        await client.query('COMMIT');
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      }
      version++;
    }
  } finally {
    client.release();
  }
}

export async function dbConnect() {
  log.db(`Database server ${redact(DATABASE_URL)}, database "${DB_NAME}"`);
  await ensureDatabase();
  pool = new Pool({
    connectionString: withDatabase(DATABASE_URL, DB_NAME),
    max: DB_POOL_SIZE,
    ssl: DB_SSL ? { rejectUnauthorized: false } : undefined,
  });
  pool.on('error', (e) => log.error('Postgres pool error', e.message));
  await migrate();
}

export async function dbClose() {
  if (pool) await pool.end();
}

export async function query<T = any>(sql: string, params: any[] = []): Promise<T[]> {
  return (await pool.query(sql, params)).rows;
}
export async function queryOne<T = any>(sql: string, params: any[] = []): Promise<T | null> {
  return (await pool.query(sql, params)).rows[0] ?? null;
}

/** Run fn inside a transaction. */
export async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const r = await fn(client);
    await client.query('COMMIT');
    return r;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
