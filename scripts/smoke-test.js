#!/usr/bin/env node
// Checks that running Elemental 12 services answer correctly. Read-only: nothing is written.
//
//   npm test
//   WEB_URL=https://play.example.com SERVER_URLS=https://anarchy.example.com ADMIN_URL=https://admin.example.com npm test
//
// SERVER_URLS defaults to the servers listed in the web client's /config.json.
const WEB_URL = (process.env.WEB_URL || 'http://localhost:8080').replace(/\/+$/, '');
const ADMIN_URL = (process.env.ADMIN_URL || 'http://localhost:8090').replace(/\/+$/, '');
const TIMEOUT = parseInt(process.env.SMOKE_TIMEOUT || '8000', 10);

let failed = 0;
const ok = (msg) => console.log('  \x1b[32m✓\x1b[0m ' + msg);
const bad = (msg) => { failed++; console.log('  \x1b[31m✗\x1b[0m ' + msg); };
const warn = (msg) => console.log('  \x1b[33m!\x1b[0m ' + msg);

async function get(url, opts = {}) {
  return fetch(url, { ...opts, signal: AbortSignal.timeout(TIMEOUT) });
}
async function check(name, fn) {
  try {
    const r = await fn();
    ok(name + (typeof r === 'string' ? ` (${r})` : ''));
    return true;
  } catch (e) {
    bad(`${name}: ${e.cause?.code || e.message}`);
    return false;
  }
}
function expect(cond, msg) {
  if (!cond) throw new Error(msg);
}

(async () => {
  console.log(`Web client  ${WEB_URL}`);
  let servers = (process.env.SERVER_URLS || '').split(',').map((s) => s.trim()).filter(Boolean);
  await check('/healthz', async () => expect((await get(WEB_URL + '/healthz')).ok, 'not ok'));
  await check('/config.json', async () => {
    const c = await (await get(WEB_URL + '/config.json')).json();
    expect(Array.isArray(c.servers), 'no server list');
    if (!servers.length) servers = c.servers;
    return `${c.servers.length} server(s)`;
  });
  for (const p of ['/', '/play', '/elemental.js', '/home.js', '/credits.md']) {
    await check(p, async () => {
      const r = await get(WEB_URL + p);
      expect(r.ok, 'HTTP ' + r.status);
    });
  }

  for (const s of servers.map((x) => x.replace(/\/+$/, ''))) {
    console.log(`Game server ${s}`);
    if (!(await check('/elemental.json', async () => {
      const j = await (await get(s + '/elemental.json')).json();
      expect(j.type === 'elemental4', 'type is ' + j.type);
      return `${j.name}, ${j.e12 ? j.e12.mode : 'legacy'}`;
    }))) continue;
    await check('entry log', async () => {
      const r = await get(s + '/api/v1/db/after-entry/0');
      expect(r.ok, 'HTTP ' + r.status);
      const n = r.headers.get('Elem4-Entry-Length');
      expect(n !== null, 'Elem4-Entry-Length header missing (is your proxy dropping it?)');
      return `${n} entries`;
    });
    await check('CORS', async () => {
      const r = await get(s + '/api/v1/db/after-entry/0', { method: 'OPTIONS', headers: { Origin: 'https://other.example', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization' } });
      expect(r.headers.get('access-control-allow-origin'), 'preflight has no Access-Control-Allow-Origin');
      const g = await get(s + '/api/v1/db/after-entry/999999999', { headers: { Origin: 'https://other.example' } });
      expect(/elem4-entry-length/i.test(g.headers.get('access-control-expose-headers') || ''), 'Elem4-Entry-Length is not exposed to browsers');
    });
    await check('scoreboard', async () => {
      const r = await get(s + '/api/e12/scoreboard?limit=3');
      expect(r.ok, 'HTTP ' + r.status);
      const j = await r.json();
      return `${j.stats.elements} elements, ${j.stats.players} players`;
    });
    await check('live updates (socket.io)', async () => {
      const r = await get(s + '/socket.io/?EIO=4&transport=polling');
      expect(r.ok, 'HTTP ' + r.status + ' (does your proxy forward /socket.io/ and WebSocket upgrades?)');
    });
  }

  console.log(`Admin       ${ADMIN_URL}`);
  const adminUp = await check('page', async () => expect((await get(ADMIN_URL + '/')).ok, 'not ok')).catch(() => false);
  if (adminUp) {
    await check('login required', async () => expect((await get(ADMIN_URL + '/api/servers')).status === 401, 'API answered without a login'));
  } else {
    warn('admin client not reachable (fine if you do not run it)');
    failed--;
  }

  console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
  process.exit(failed ? 1 : 0);
})();
