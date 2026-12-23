// Elemental 12 home screen: server picker, scoreboard, theme, and the game pop-out.
import {
  addCustomServer, GameMessage, GAME_WINDOW_NAME, getCustomServers, getProgress, getSelectedServer,
  getThemePref, isDark, loadRuntimeConfig, normalizeUrl, onThemeChange, openChannel, probeServer, ProbeResult,
  removeCustomServer, RuntimeConfig, setSelectedServer, setThemePref, SINGLEPLAYER, ThemePref, KEYS,
  DEFAULT_PACK,
} from '../../shared/e12-client';

interface ServerCard {
  url: string;
  source: 'singleplayer' | 'default' | 'custom';
  state: 'loading' | 'online' | 'offline';
  info?: ProbeResult;
  stats?: { elements: number; players: number; combos: number };
  error?: string;
  fallbackName?: string;
}

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const fmt = (n: number) => new Intl.NumberFormat().format(n);
const hostOf = (url: string) => {
  try {
    return new URL(url).host + new URL(url).pathname.replace(/\/$/, '');
  } catch {
    return url;
  }
};

let config: RuntimeConfig;
let cards: ServerCard[] = [];
let selected: string | null = null;
let gameWin: Window | null = null;
let gameOpen = false;
let gameServer: string | null = null;
let scoreboardServer: string | null = null;

// ---------------------------------------------------------------------------------------
// Theme

function applyTheme() {
  const pref = getThemePref();
  document.documentElement.setAttribute('data-theme', isDark(pref) ? 'dark' : 'light');
  document.querySelectorAll<HTMLButtonElement>('[data-theme-choice]').forEach((b) => {
    b.setAttribute('aria-checked', String(b.dataset.themeChoice === pref));
  });
}
function initTheme() {
  document.querySelectorAll<HTMLButtonElement>('[data-theme-choice]').forEach((b) => {
    b.addEventListener('click', () => {
      setThemePref(b.dataset.themeChoice as ThemePref);
      applyTheme();
    });
  });
  onThemeChange(applyTheme);
  applyTheme();
}

// ---------------------------------------------------------------------------------------
// Servers

function cardName(c: ServerCard) {
  if (c.source === 'singleplayer') return 'Singleplayer';
  return c.info?.name || c.fallbackName || hostOf(c.url);
}

function cardIcon(c: ServerCard) {
  if (c.source === 'singleplayer') return '/singleplayer.png';
  if (c.info?.icon) return c.info.icon;
  if (c.info?.mode === 'anarchy') return '/anarchy.png';
  return '/custom-server.png';
}

function badgesFor(c: ServerCard) {
  const b: string[] = [];
  if (c.source === 'singleplayer') {
    b.push('<span class="badge badge-accent">Offline-ready</span>', '<span class="badge">Element packs</span>');
    return b.join('');
  }
  const i = c.info;
  if (i?.mode === 'anarchy') b.push('<span class="badge badge-accent">Anarchy</span>');
  if (i?.mode === 'voting') b.push('<span class="badge badge-accent">Voting</span>');
  if (i?.locked) b.push('<span class="badge">Read-only</span>');
  if (i && i.family !== 'e12') b.push(`<span class="badge" title="${esc(i.label)}">Legacy</span>`);
  if (c.source === 'custom') b.push('<span class="badge">Added by you</span>');
  return b.join('');
}

function renderServers() {
  const list = $('#server-list');
  list.innerHTML = '';
  const progress = getProgress();
  for (const c of cards) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'server';
    el.setAttribute('aria-pressed', String(c.url === selected));
    if (c.state === 'loading') {
      el.innerHTML = `<div class="server-icon"></div><div class="server-body"><div class="server-name"><span class="dot"></span><span>${esc(cardName(c))}</span></div><div class="server-url">${esc(hostOf(c.url))}</div><div class="server-desc">Checking…</div></div>`;
    } else {
      const status = c.source === 'singleplayer' ? '' : `<span class="dot ${c.state === 'online' ? 'ok' : 'bad'}" title="${c.state === 'online' ? 'Online' : 'Offline'}"></span>`;
      const desc = c.source === 'singleplayer'
        ? 'Play element packs (Elemental 2, the Elemental 3 archive and more) or invent your own elements. Runs entirely in your browser.'
        : c.state === 'offline' ? (c.error || 'Not reachable right now.') : (c.info?.description || c.info?.label || '');
      const stats: string[] = [];
      if (c.stats) stats.push(`${fmt(c.stats.elements)} elements`, `${fmt(c.stats.players)} players`);
      const mine = progress[c.url];
      if (mine) stats.push(`you've found ${fmt(mine.elements)}`);
      el.innerHTML = `
        <div class="server-icon"></div>
        <div class="server-body">
          <div class="server-name">${status}<span>${esc(cardName(c))}</span></div>
          ${c.source === 'singleplayer' ? '' : `<div class="server-url">${esc(hostOf(c.url))}</div>`}
          <div class="server-desc">${esc(desc)}</div>
          ${stats.length ? `<div class="server-stats">${esc(stats.join(' · '))}</div>` : ''}
          <div class="badges">${badgesFor(c)}</div>
        </div>`;
      (el.querySelector('.server-icon') as HTMLElement).style.backgroundImage = `url(${JSON.stringify(cardIcon(c))})`;
    }
    el.addEventListener('click', () => select(c.url));
    if (c.source === 'custom') {
      const rm = document.createElement('span');
      rm.className = 'btn-link remove';
      rm.setAttribute('role', 'button');
      rm.setAttribute('tabindex', '0');
      rm.title = 'Remove this server';
      rm.textContent = 'Remove';
      const remove = (e: Event) => {
        e.stopPropagation();
        if (!confirm(`Remove ${cardName(c)} from your list? Your progress there is kept in the game.`)) return;
        removeCustomServer(c.url);
        cards = cards.filter((x) => x !== c);
        if (selected === c.url) select(cards[0]?.url ?? SINGLEPLAYER);
        renderAll();
      };
      rm.addEventListener('click', remove);
      rm.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && remove(e));
      el.appendChild(rm);
    }
    list.appendChild(el);
  }
}

async function loadCard(c: ServerCard) {
  if (c.source === 'singleplayer') {
    c.state = 'online';
    return;
  }
  try {
    c.info = await probeServer(c.url, 6000);
    c.state = 'online';
    if (c.info.scoreboard) {
      const r = await fetch(c.url + '/api/e12/info').then((x) => x.json()).catch(() => null);
      if (r?.stats) c.stats = r.stats;
    }
  } catch (e) {
    c.state = 'offline';
    c.error = (e as Error).message;
  }
}

function select(url: string) {
  selected = url;
  setSelectedServer(url);
  const c = cards.find((x) => x.url === url);
  if (c?.info?.scoreboard) scoreboardServer = url;
  renderAll();
}

// ---------------------------------------------------------------------------------------
// Play button and the game window

function playUrl(server: string) {
  return '/play?server=' + encodeURIComponent(server);
}

function updatePlayButton() {
  const btn = $<HTMLButtonElement>('#play');
  const c = cards.find((x) => x.url === selected);
  btn.disabled = !c || (c.state === 'offline');
  $('#play-server').textContent = c ? `${cardName(c)}${c.state === 'offline' ? ' (offline)' : ''}` : 'Pick a server below';
  const status = $('#game-status');
  if (gameOpen) {
    status.hidden = false;
    const current = cards.find((x) => x.url === gameServer);
    status.textContent = `Game window open${current ? ' on ' + cardName(current) : ''}`;
    btn.textContent = selected && selected !== gameServer ? 'Switch server' : 'Show game';
  } else {
    status.hidden = true;
    btn.textContent = 'Play';
  }
  $<HTMLAnchorElement>('#play-here').href = selected ? playUrl(selected) : '/play';
  $('#pack-pick').hidden = selected !== SINGLEPLAYER || packs.length === 0;
}

// ---------------------------------------------------------------------------------------
// Singleplayer packs

interface PackEntry { id: string; name: string; elements?: number; data?: string }
let packs: PackEntry[] = [];

function currentPack() {
  return localStorage.getItem(KEYS.spPack) || DEFAULT_PACK;
}

async function initPacks() {
  if (!config.singleplayer) return;
  try {
    const manifest = await fetch('/workshop.json').then((r) => r.json());
    packs = (manifest.packs || []).filter((p: PackEntry) => p.data);
  } catch {
    packs = [];
  }
  packs.push({ id: 'freeplay', name: 'Freeplay (invent everything)' });
  const sel = $<HTMLSelectElement>('#pack-select');
  sel.innerHTML = packs.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}${p.elements ? ` (${fmt(p.elements)})` : ''}</option>`).join('');
  sel.value = packs.some((p) => p.id === currentPack()) ? currentPack() : packs[0].id;
  sel.addEventListener('change', () => {
    localStorage.setItem(KEYS.spPack, sel.value);
    // An open game window on singleplayer switches straight away.
    if (gameOpen && gameServer === SINGLEPLAYER) channel.post({ type: 'switch-pack', pack: sel.value });
  });
  // The game window can switch pack too (from its Save File list).
  window.addEventListener('storage', (e) => {
    if (e.key === KEYS.spPack && e.newValue && packs.some((p) => p.id === e.newValue)) sel.value = e.newValue;
  });
  updatePlayButton();
}

const channel = openChannel((m: GameMessage) => {
  if (m.type === 'hello' || m.type === 'pong' || m.type === 'server-changed') {
    gameOpen = true;
    gameServer = m.server;
  } else if (m.type === 'bye') {
    gameOpen = false;
    gameServer = null;
  }
  updatePlayButton();
});

function play() {
  if (!selected) return;
  if (gameOpen) {
    if (selected !== gameServer) channel.post({ type: 'switch-server', server: selected });
    if (gameWin && !gameWin.closed) gameWin.focus();
    return;
  }
  const w = Math.min(1360, screen.availWidth - 40);
  const h = Math.min(860, screen.availHeight - 60);
  const left = Math.max(0, Math.round((screen.availWidth - w) / 2));
  const top = Math.max(0, Math.round((screen.availHeight - h) / 2));
  gameWin = window.open(playUrl(selected), GAME_WINDOW_NAME, `popup=yes,width=${w},height=${h},left=${left},top=${top}`);
  $('#popup-blocked').hidden = !!gameWin;
  if (gameWin) gameWin.focus();
}

// ---------------------------------------------------------------------------------------
// Scoreboard and recent elements

const PALETTE: Record<string, string> = {
  white: '#FFFFFF', black: '#000000', grey: '#7F7F7F', brown: '#B58148', red: '#E35454', orange: '#E38454',
  yellow: '#E3CB54', 'yellow-green': '#B3E354', green: '#54E360', aqua: '#54E3B3', blue: '#54b3e3',
  'dark-blue': '#5475e3', purple: '#8654E3', magenta: '#D054E3', 'hot-pink': '#E354A2',
};
function elementColor(color: any): { bg: string; fg: string } {
  const hex = PALETTE[color?.base] || '#cccccc';
  let [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const l = Math.max(-1, Math.min(1, Number(color?.lightness) || 0)) * 0.6;
  const mix = (v: number) => Math.round(l > 0 ? v + (255 - v) * l : v * (1 + l));
  [r, g, b] = [mix(r), mix(g), mix(b)];
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return { bg: `rgb(${r},${g},${b})`, fg: lum > 0.55 ? '#111' : '#fff' };
}

function renderScoreboardSelect() {
  const sel = $<HTMLSelectElement>('#scoreboard-server');
  const withBoard = cards.filter((c) => c.info?.scoreboard);
  if (!scoreboardServer || !withBoard.some((c) => c.url === scoreboardServer)) {
    scoreboardServer = withBoard[0]?.url ?? null;
  }
  sel.innerHTML = withBoard.map((c) => `<option value="${esc(c.url)}">${esc(cardName(c))}</option>`).join('');
  sel.hidden = withBoard.length < 2;
  if (scoreboardServer) sel.value = scoreboardServer;
}

let scoreboardSeq = 0;
async function loadScoreboard() {
  const box = $('#scoreboard');
  const recent = $('#recent');
  const seq = ++scoreboardSeq;
  const mine = $('#my-progress');
  const sel = cards.find((c) => c.url === selected);
  const p = selected ? getProgress()[selected] : undefined;
  if (sel && p) {
    mine.hidden = false;
    mine.textContent = `You've discovered ${fmt(p.elements)} elements on ${cardName(sel)}.`;
  } else {
    mine.hidden = true;
  }

  if (!scoreboardServer) {
    const loading = cards.some((c) => c.state === 'loading');
    box.innerHTML = `<p class="empty">${loading ? 'Loading…' : 'None of your servers publish a scoreboard yet. Elemental 12 servers do; older Elemental 4 and 7 servers do not.'}</p>`;
    recent.innerHTML = `<p class="empty">${loading ? 'Loading…' : 'Nothing to show yet.'}</p>`;
    return;
  }
  const url = scoreboardServer;
  try {
    const [board, rec] = await Promise.all([
      fetch(url + '/api/e12/scoreboard?limit=10').then((r) => r.json()),
      fetch(url + '/api/e12/recent?limit=16').then((r) => r.json()),
    ]);
    if (seq !== scoreboardSeq) return;
    const players: any[] = board.players || [];
    box.innerHTML = (players.length
      ? `<table><thead><tr><th></th><th>Player</th><th class="num" title="Elements created">Created</th><th class="num" title="Suggestions made">Ideas</th></tr></thead><tbody>${
        players.map((pl) => `<tr><td class="rank">${pl.rank}</td><td class="name">${esc(pl.name)}</td><td class="num">${fmt(pl.elements)}</td><td class="num">${fmt(pl.suggestions)}</td></tr>`).join('')
      }</tbody></table>`
      : '<p class="empty">No one has created an element yet. Be the first!</p>')
      + (board.stats ? `<div class="totals"><div><strong>${fmt(board.stats.elements)}</strong>elements</div><div><strong>${fmt(board.stats.combos)}</strong>combinations</div><div><strong>${fmt(board.stats.players)}</strong>players</div></div>` : '');
    const els: any[] = rec.elements || [];
    recent.innerHTML = els.length ? '' : '<p class="empty">Nothing yet.</p>';
    for (const e of els) {
      const chip = document.createElement('span');
      chip.className = 'chip';
      chip.textContent = e.name;
      const { bg, fg } = elementColor(e.color);
      chip.style.background = bg;
      chip.style.color = fg;
      chip.title = e.creators?.length ? `#${e.id}, by ${e.creators.join(' & ')}` : `#${e.id}`;
      recent.appendChild(chip);
    }
  } catch {
    if (seq !== scoreboardSeq) return;
    box.innerHTML = '<p class="empty">Could not load the scoreboard right now.</p>';
    recent.innerHTML = '';
  }
}

// ---------------------------------------------------------------------------------------
// Add server dialog

function initAddDialog() {
  const dialog = $<HTMLDialogElement>('#add-dialog');
  const input = $<HTMLInputElement>('#add-url');
  const result = $('#add-result');
  const submit = $<HTMLButtonElement>('#add-submit');
  let found: ProbeResult | null = null;

  const reset = () => {
    found = null;
    result.textContent = '';
    result.className = 'add-result';
    submit.textContent = 'Check server';
    submit.disabled = false;
  };
  const renderLegacy = () => {
    const known = new Set(cards.map((c) => c.url));
    const items = config.legacyServers.filter((s) => !known.has(normalizeUrl(s.url)));
    $('#legacy-list').innerHTML = items.length
      ? '<h3>Classic servers</h3>' + items.map((s, i) => `<div class="legacy-item"><div>${esc(s.name)}<small>${esc(s.note || hostOf(s.url))}</small></div><button type="button" class="btn btn-small" data-legacy="${i}">Use</button></div>`).join('')
      : '';
    $('#legacy-list').querySelectorAll<HTMLButtonElement>('[data-legacy]').forEach((b) => b.addEventListener('click', () => {
      input.value = items[parseInt(b.dataset.legacy!)].url;
      reset();
      submit.click();
    }));
  };

  $('#add-server').addEventListener('click', () => {
    input.value = '';
    reset();
    renderLegacy();
    dialog.showModal();
    input.focus();
  });
  $('#add-cancel').addEventListener('click', () => dialog.close());
  input.addEventListener('input', reset);

  $('#add-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (found) {
      addCustomServer({ url: found.url, name: found.name, type: found.type, addedAt: Date.now() });
      if (!cards.some((c) => c.url === found!.url)) {
        cards.push({ url: found.url, source: 'custom', state: 'online', info: found });
        const card = cards[cards.length - 1];
        loadCard(card).then(renderAll);
      }
      dialog.close();
      select(found.url);
      return;
    }
    submit.disabled = true;
    submit.textContent = 'Checking…';
    try {
      const r = await probeServer(input.value);
      if (cards.some((c) => c.url === r.url)) {
        result.textContent = 'That server is already in your list.';
        submit.textContent = 'Check server';
      } else {
        found = r;
        result.innerHTML = `<strong>${esc(r.name)}</strong><br>${esc(r.label)}${r.mode ? ` · ${esc(r.mode)} mode` : ''}${r.family !== 'e12' ? '<br><span class="muted">Played through the compatibility layer. Scoreboard is not available for older servers.</span>' : ''}`;
        submit.textContent = 'Add server';
      }
    } catch (err) {
      result.className = 'add-result error';
      result.textContent = (err as Error).message;
      submit.textContent = 'Check server';
    }
    submit.disabled = false;
  });
}

// ---------------------------------------------------------------------------------------

function renderAll() {
  renderServers();
  updatePlayButton();
  renderScoreboardSelect();
  loadScoreboard();
}

async function main() {
  initTheme();
  initAddDialog();
  if (/android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent) || innerWidth < 700) {
    $('#mobile-notice').hidden = false;
  }

  config = await loadRuntimeConfig();
  document.title = config.siteName;
  $('#site-name').textContent = config.siteName;

  const seen = new Set<string>();
  const add = (c: ServerCard) => {
    if (seen.has(c.url)) return;
    seen.add(c.url);
    cards.push(c);
  };
  if (config.singleplayer) add({ url: SINGLEPLAYER, source: 'singleplayer', state: 'loading' });
  config.servers.forEach((url) => add({ url, source: 'default', state: 'loading' }));
  getCustomServers().forEach((s) => add({ url: normalizeUrl(s.url), source: 'custom', state: 'loading', fallbackName: s.name }));

  const saved = getSelectedServer();
  selected = saved && cards.some((c) => c.url === saved) ? saved : (cards.find((c) => c.source === 'default') || cards[0])?.url ?? null;
  renderAll();
  initPacks();

  await Promise.all(cards.map((c) => loadCard(c).then(() => {
    renderServers();
    updatePlayButton();
    renderScoreboardSelect();
  })));
  loadScoreboard();

  $('#play').addEventListener('click', play);
  $<HTMLSelectElement>('#scoreboard-server').addEventListener('change', (e) => {
    scoreboardServer = (e.target as HTMLSelectElement).value;
    loadScoreboard();
  });
  window.addEventListener('storage', (e) => {
    if (e.key === KEYS.progress) {
      renderServers();
      loadScoreboard();
    }
  });
  setInterval(() => document.visibilityState === 'visible' && loadScoreboard(), 30_000);
  channel.post({ type: 'ping' });
}

main();
