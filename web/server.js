// Elemental 12 web client server. Serves the built client (dist_client) on its own port.
//
//   WEB_PORT=8080 GAME_SERVERS=https://anarchy.example.com node web/server.js [--env config/web.env]
//
// Plain HTTP only: put it behind your reverse proxy for TLS.
const path = require('path');
const fs = require('fs');
const express = require('express');
const compression = require('compression');

(function loadEnv() {
  const i = process.argv.indexOf('--env');
  const file = (i !== -1 && process.argv[i + 1]) || process.env.ENV_FILE || '.env';
  const p = path.resolve(process.cwd(), file);
  if (fs.existsSync(p)) require('dotenv').config({ path: p, override: false });
})();

const env = process.env;
const PORT = parseInt(env.WEB_PORT || env.PORT || '8080', 10);
const HOST = env.HOST || '0.0.0.0';
const ROOT = path.resolve(env.WEB_ROOT || path.join(__dirname, '..', 'dist_client'));

const list = (x) => (x || '').split(',').map((s) => s.trim()).filter(Boolean);

const DEFAULT_LEGACY = [
  { url: 'https://nv7haven.com', name: "Nv7's Elemental 7", note: 'Original Elemental 7 server (may be offline)' },
  { url: 'https://nv7haven.com/anarchy', name: "Nv7's Anarchy", note: 'Original Elemental 7 anarchy server (may be offline)' },
  { url: 'https://nv7haven.com/single', name: "Nv7's Singleplayer", note: 'Original Elemental 7 singleplayer packs (may be offline)' },
];

function runtimeConfig() {
  let legacy = DEFAULT_LEGACY;
  if (env.LEGACY_SERVERS !== undefined) {
    legacy = list(env.LEGACY_SERVERS).map((url) => ({ url, name: url.replace(/^https?:\/\//, '') }));
  }
  return {
    siteName: env.SITE_NAME || 'Elemental 12',
    servers: list(env.GAME_SERVERS || 'http://localhost:8002,http://localhost:8001'),
    legacyServers: legacy,
    singleplayer: env.SINGLEPLAYER !== 'false',
  };
}

if (!fs.existsSync(path.join(ROOT, 'index.html'))) {
  console.error(`No client build found in ${ROOT}. Run "npm run build:client" first.`);
  process.exit(1);
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);
app.use(compression());

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.get('/config.json', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.json(runtimeConfig());
});
app.get('/healthz', (req, res) => res.json({ ok: true }));

app.use(express.static(ROOT, {
  extensions: ['html'],
  setHeaders(res, file) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    if (rel.startsWith('chunks/')) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else if (/\.(html|json|md)$/.test(rel) || rel === 'version' || rel === 'pwa.js' || /^(elemental|home)\.js$/.test(rel)) {
      res.setHeader('Cache-Control', 'no-cache');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=3600');
    }
  },
}));

app.use((req, res) => {
  res.status(404).sendFile(path.join(ROOT, '404.html'));
});

app.listen(PORT, HOST, () => {
  const c = runtimeConfig();
  console.log(`Elemental 12 web client on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  console.log(`  default game servers: ${c.servers.join(', ') || '(none)'}`);
});
