// Shared browser helpers for the Elemental 12 home page and game window.
// Everything here is small and dependency-free so the home page stays light.

export const KEYS = {
  servers: 'e12:servers',
  selected: 'e12:selected-server',
  theme: 'e12:theme',
  progress: 'e12:progress',
  /** Pack chosen for singleplayer (shared by the home page and the game window). */
  spPack: 'e12:sp-pack',
};
/** Pack singleplayer starts with when the player has not picked one. */
export const DEFAULT_PACK = 'elemental2';
/** Built-in pack with only the four basic elements: everything else is made by the player. */
export const FREEPLAY_PACK = 'freeplay';
export const GAME_CHANNEL = 'e12-game';
export const GAME_WINDOW_NAME = 'elemental12-game';
export const SINGLEPLAYER = 'internal:singleplayer';

export interface RuntimeConfig {
  siteName: string;
  /** Game servers offered by default (public URLs). */
  servers: string[];
  /** Known legacy servers users can add with one click. */
  legacyServers: { url: string; name: string; note?: string }[];
  singleplayer: boolean;
}

let configPromise: Promise<RuntimeConfig> | null = null;
export function loadRuntimeConfig(): Promise<RuntimeConfig> {
  if (!configPromise) {
    configPromise = fetch('/config.json', { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : {}))
      .catch(() => ({}))
      .then((c: Partial<RuntimeConfig>) => ({
        siteName: c.siteName || 'Elemental 12',
        servers: (c.servers || []).map(normalizeUrl).filter(Boolean),
        legacyServers: c.legacyServers || [],
        singleplayer: c.singleplayer !== false,
      }));
  }
  return configPromise;
}

// ---------------------------------------------------------------------------------------
// URLs and user-added servers

export function normalizeUrl(input: string): string {
  let url = (input || '').trim();
  if (!url) return '';
  if (url.startsWith('internal:')) return url;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
    const local = /^(localhost|127\.|10\.|192\.168\.|\[?::1)/.test(url) || /^[\d.]+(:\d+)?(\/|$)/.test(url);
    url = (local ? 'http://' : 'https://') + url;
  }
  return url.replace(/\/elemental\.json$/, '').replace(/\/+$/, '');
}

export interface SavedServer {
  url: string;
  name: string;
  type: string;
  addedAt: number;
}

function readJson<T>(key: string, def: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? JSON.parse(v) : def;
  } catch {
    return def;
  }
}

export function getCustomServers(): SavedServer[] {
  return readJson<SavedServer[]>(KEYS.servers, []);
}
export function addCustomServer(s: SavedServer) {
  const list = getCustomServers().filter((x) => x.url !== s.url);
  list.push(s);
  localStorage.setItem(KEYS.servers, JSON.stringify(list));
}
export function removeCustomServer(url: string) {
  localStorage.setItem(KEYS.servers, JSON.stringify(getCustomServers().filter((x) => x.url !== url)));
}
export function getSelectedServer(): string | null {
  return localStorage.getItem(KEYS.selected);
}
export function setSelectedServer(url: string) {
  localStorage.setItem(KEYS.selected, url);
}

// ---------------------------------------------------------------------------------------
// Server detection (compatibility layer)

export type ServerFamily = 'e12' | 'elemental4' | 'nv7' | 'other' | 'singleplayer';

export interface ProbeResult {
  url: string;
  type: string;
  family: ServerFamily;
  name: string;
  description?: string;
  icon?: string;
  mode?: 'anarchy' | 'voting';
  locked?: boolean;
  /** Human readable label, e.g. "Elemental 4 / 7 server (legacy)". */
  label: string;
  /** True when the server publishes the /api/e12 scoreboard. */
  scoreboard: boolean;
}

/** Adapter types the game client can talk to. Keep in sync with game/ts/api.ts. */
export const SUPPORTED_TYPES = ['elemental4', 'elemental5', 'reborn', 'e4', 'le4', 'nv7', 'nv7single', 'nv7anarchy', 'internal:singleplayer'];

export function describeType(type: string, e12?: any): { family: ServerFamily; label: string } {
  if (type === 'internal:singleplayer') return { family: 'singleplayer', label: 'Singleplayer (runs in your browser)' };
  if (type === 'elemental4' && e12) return { family: 'e12', label: 'Elemental 12 server' };
  if (type === 'elemental4') return { family: 'elemental4', label: 'Elemental 4 / 7 server (legacy protocol)' };
  if (type.startsWith('nv7')) return { family: 'nv7', label: "Nv7's Elemental 7 server (legacy)" };
  if (type === 'e4' || type === 'le4') return { family: 'other', label: 'Elemental 4 (Ledom) server (legacy)' };
  if (type === 'elemental5') return { family: 'other', label: 'Elemental 5 server (legacy)' };
  if (type === 'reborn') return { family: 'other', label: 'Elemental Reborn server (legacy)' };
  return { family: 'other', label: `Unknown server type "${type}"` };
}

async function fetchWithTimeout(url: string, ms: number, init?: RequestInit) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

/**
 * Works out what kind of server lives at `input`.
 *  1. /elemental.json (every Elemental 4, 7 and 12 server, and Nv7's servers)
 *  2. the Elemental 4 entry-log endpoint, for very old Elemental 4 servers without a manifest
 */
/**
 * Finds out what kind of server lives at an address. When no scheme was typed and this page
 * is itself plain http (e.g. behind a reverse proxy without TLS), https is tried first and
 * then http.
 */
export async function probeServer(input: string, timeoutMs = 6000): Promise<ProbeResult> {
  const url = normalizeUrl(input);
  if (!url) throw new Error('Enter a server address.');
  const typedScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test((input || '').trim());
  if (!typedScheme && url.startsWith('https://') && location.protocol === 'http:') {
    try {
      return await probeUrl(url, timeoutMs);
    } catch {
      return probeUrl('http://' + url.slice('https://'.length), timeoutMs);
    }
  }
  return probeUrl(url, timeoutMs);
}

async function probeUrl(url: string, timeoutMs: number): Promise<ProbeResult> {
  if (url === SINGLEPLAYER) {
    return { url, type: SINGLEPLAYER, family: 'singleplayer', name: 'Singleplayer', label: describeType(SINGLEPLAYER).label, scoreboard: false };
  }
  if (location.protocol === 'https:' && url.startsWith('http://') && !/^http:\/\/(localhost|127\.)/.test(url)) {
    throw new Error('This page is served over HTTPS, so browsers block plain http:// servers. Use the https:// address of the server.');
  }

  let manifest: any = null;
  try {
    const r = await fetchWithTimeout(url + '/elemental.json', timeoutMs, { cache: 'no-cache' });
    if (r.ok) manifest = await r.json();
  } catch {
    // fall through to the legacy probe
  }

  if (manifest && typeof manifest.type === 'string') {
    if (!SUPPORTED_TYPES.includes(manifest.type)) {
      throw new Error(`Found a server of type "${manifest.type}", which this client cannot play.`);
    }
    const d = describeType(manifest.type, manifest.e12);
    let icon = manifest.icon;
    try {
      if (icon) icon = new URL(icon, url + '/').href;
    } catch {
      icon = undefined;
    }
    return {
      url,
      type: manifest.type,
      family: d.family,
      label: d.label,
      name: manifest.name || new URL(url).host,
      description: manifest.description,
      icon,
      mode: manifest.e12?.mode,
      locked: manifest.e12?.locked,
      scoreboard: !!manifest.e12,
    };
  }

  try {
    const r = await fetchWithTimeout(url + '/api/v1/db/after-entry/999999999', timeoutMs);
    if (r.ok && r.headers.get('Elem4-Entry-Length') !== null) {
      return { url, type: 'elemental4', family: 'elemental4', label: describeType('elemental4').label, name: new URL(url).host, scoreboard: false };
    }
  } catch {
    // ignore
  }
  throw new Error('No Elemental server answered at that address (or it does not allow cross-origin requests).');
}

// ---------------------------------------------------------------------------------------
// Theme (light / dark / system)

export type ThemePref = 'light' | 'dark' | 'system';
export function getThemePref(): ThemePref {
  const v = localStorage.getItem(KEYS.theme);
  return v === 'light' || v === 'dark' ? v : 'system';
}
export function setThemePref(v: ThemePref) {
  localStorage.setItem(KEYS.theme, v);
}
export function isDark(pref = getThemePref()) {
  if (pref === 'system') return !!window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  return pref === 'dark';
}
/** Calls cb whenever the effective theme may have changed (other tab, or OS setting). */
export function onThemeChange(cb: () => void) {
  window.addEventListener('storage', (e) => e.key === KEYS.theme && cb());
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', cb);
}

// ---------------------------------------------------------------------------------------
// Local progress (elements discovered per server), written by the game, read by the home page.

export interface Progress {
  elements: number;
  updated: number;
}
export function getProgress(): Record<string, Progress> {
  return readJson(KEYS.progress, {});
}
export function setProgress(serverUrl: string, elements: number) {
  const p = getProgress();
  p[serverUrl] = { elements, updated: Date.now() };
  localStorage.setItem(KEYS.progress, JSON.stringify(p));
}

// ---------------------------------------------------------------------------------------
// Messages between the home page and the game window.

export type GameMessage =
  | { type: 'ping' }
  | { type: 'pong'; server: string | null }
  | { type: 'hello'; server: string | null }
  | { type: 'bye' }
  | { type: 'server-changed'; server: string }
  | { type: 'switch-server'; server: string }
  | { type: 'switch-pack'; pack: string };

export function openChannel(onMessage: (m: GameMessage) => void) {
  if (typeof BroadcastChannel === 'undefined') return { post: (_: GameMessage) => {}, close: () => {} };
  const ch = new BroadcastChannel(GAME_CHANNEL);
  ch.onmessage = (e) => onMessage(e.data);
  return { post: (m: GameMessage) => ch.postMessage(m), close: () => ch.close() };
}
