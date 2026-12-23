#!/usr/bin/env node
// Starts every Elemental 12 service from the config/ folder, each as its own process on its own port:
//
//   config/shared.env        values given to every service (DATABASE_URL, ADMIN_TOKEN, ...)
//   config/web.env           the web client             (WEB_PORT, default 8080)
//   config/admin.env         the admin client           (ADMIN_PORT, default 8090; skipped without ADMIN_PASSWORD)
//   config/server-*.env      one game server per file   (PORT, SERVER_ID, SERVER_MODE, ...)
//
// Values in these files win over the environment start-all was launched with. With no server-*.env
// file at all, a Normal (voting) server starts on port 8002 and an Anarchy server on port 8001.
//
//   npm run build && npm run start:all
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

const ROOT = path.resolve(__dirname, '..');
const CONFIG = path.resolve(ROOT, process.env.CONFIG_DIR || 'config');
const read = (file) => (fs.existsSync(file) ? dotenv.parse(fs.readFileSync(file)) : null);
// A .env in the project root is treated like config/shared.env (which wins over it).
const shared = { ...(read(path.join(ROOT, '.env')) || {}), ...(read(path.join(CONFIG, 'shared.env')) || {}) };

// The children get their settings from start-all, so stop them loading ./.env themselves.
const NO_FILE = path.join(CONFIG, '.start-all-no-env-file');
const services = [];
function add(name, script, file, extra = {}) {
  const vars = file ? read(file) || {} : {};
  services.push({ name, script: path.join(ROOT, script), env: { ...process.env, ...shared, ...extra, ...vars, ENV_FILE: NO_FILE } });
}

add('web', 'web/server.js', path.join(CONFIG, 'web.env'));

const serverFiles = fs.existsSync(CONFIG)
  ? fs.readdirSync(CONFIG).filter((f) => /^server-.+\.env$/.test(f)).sort()
  : [];
if (serverFiles.length === 0) {
  console.log('[start-all] no config/server-*.env files, starting Normal (voting) on 8002 and Anarchy on 8001');
  add('normal', 'dist_server/server/index.js', null, { SERVER_ID: 'normal', SERVER_MODE: 'voting', PORT: '8002' });
  add('anarchy', 'dist_server/server/index.js', null, { SERVER_ID: 'anarchy', SERVER_MODE: 'anarchy', PORT: '8001' });
} else {
  for (const f of serverFiles) {
    const id = f.replace(/^server-|\.env$/g, '');
    add(id, 'dist_server/server/index.js', path.join(CONFIG, f), { SERVER_ID: id });
  }
}

const adminVars = { ...process.env, ...shared, ...(read(path.join(CONFIG, 'admin.env')) || {}) };
if (adminVars.ADMIN_PASSWORD) add('admin', 'dist_server/admin/server.js', path.join(CONFIG, 'admin.env'));
else console.log('[start-all] ADMIN_PASSWORD is not set, so the admin client is not started');

for (const s of services) {
  if (!fs.existsSync(s.script)) {
    console.error(`[start-all] ${path.relative(ROOT, s.script)} is missing. Run "npm run build" first.`);
    process.exit(1);
  }
}

let stopping = false;
const width = Math.max(...services.map((s) => s.name.length));
const children = new Set();

function run(s, attempt = 0) {
  const child = spawn(process.execPath, [s.script], { cwd: ROOT, env: s.env, stdio: ['ignore', 'pipe', 'pipe'] });
  children.add(child);
  const prefix = `[${s.name.padEnd(width)}] `;
  const pipe = (stream, out) => {
    let buf = '';
    stream.on('data', (d) => {
      buf += d;
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const l of lines) out.write(prefix + l + '\n');
    });
  };
  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);
  const started = Date.now();
  child.on('exit', (code, signal) => {
    children.delete(child);
    if (stopping) return;
    // Restart crashed services, backing off up to 30 seconds while they keep failing quickly.
    const next = Date.now() - started > 60000 ? 0 : attempt + 1;
    const delay = Math.min(30000, 1000 * 2 ** Math.min(next, 5));
    console.error(`${prefix}exited (${signal || code}), restarting in ${delay / 1000}s`);
    setTimeout(() => run(s, next), delay);
  });
}

services.forEach((s) => run(s));

function stop() {
  if (stopping) return;
  stopping = true;
  for (const c of children) c.kill('SIGTERM');
  setTimeout(() => process.exit(0), 5000).unref();
  const check = setInterval(() => children.size === 0 && (clearInterval(check), process.exit(0)), 100);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
