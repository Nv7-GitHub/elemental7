// Glue between the game window and the Elemental 12 home page.
import { isDark, normalizeUrl, onThemeChange, probeServer, setProgress, SINGLEPLAYER } from "../../shared/e12-client";
import { addDLCByUrl } from "./dlc-fetch";
import { getServer, installServer } from "./savefile";
import { gameChannel, setActiveServer } from "./server-manager";
import { disableTheme, enableTheme, getEnabledThemeList, updateMountedCss } from "./theme";
import { createLoadingUi } from "./loading";

const DARK_THEME = 'elem4_dark';
const APPLIED_KEY = 'e12:theme-applied';

/** Honours /play?server=<url> from the home page. */
export async function applyRequestedServer() {
  const requested = new URLSearchParams(location.search).get('server');
  if (!requested) return;
  const url = requested.startsWith('internal:') ? requested : normalizeUrl(requested);
  if (!url.startsWith('internal:') && !(await getServer(url))) {
    try {
      // The same probe the home page uses: also understands old servers without /elemental.json.
      const p = await probeServer(url);
      await installServer(url, { type: p.type, name: p.name, description: p.description, icon: p.icon });
    } catch {
      await addDLCByUrl(url, 'server', true);
    }
  }
  await setActiveServer(url);
  // Drop the query so reloading the window keeps whatever server is picked in-game.
  history.replaceState(null, '', location.pathname);
}

/**
 * Applies the home page's light/dark choice by toggling the built-in "Default Dark" theme.
 * It only acts when the choice changes, so a theme picked in the in-game settings sticks.
 */
export function syncDarkMode(): boolean {
  const want = isDark() ? 'dark' : 'light';
  if (localStorage.getItem(APPLIED_KEY) === want) return false;
  localStorage.setItem(APPLIED_KEY, want);
  const has = getEnabledThemeList().includes(DARK_THEME);
  if (want === 'dark' && !has) enableTheme(DARK_THEME);
  else if (want === 'light' && has) disableTheme(DARK_THEME);
  else return false;
  return true;
}

let connect: (url: string) => Promise<unknown>;

/** Starts listening to the home page once the game is running. */
export function startBridge(connectApi: (url: string, config: any, ui: any) => Promise<unknown>) {
  connect = async (url: string) => {
    const ui = createLoadingUi();
    ui.status('Connecting', 0);
    try {
      if (!url.startsWith('internal:') && !(await getServer(url))) {
        await addDLCByUrl(url, 'server', true);
      }
      await setActiveServer(url);
      await connectApi(url, null, ui);
    } finally {
      ui.dispose();
    }
  };
  const ch = gameChannel();
  // Re-use the server-manager channel for incoming requests too.
  const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('e12-game') : null;
  if (bc) {
    bc.onmessage = (e) => {
      const m = e.data;
      if (m?.type === 'switch-server' && typeof m.server === 'string') {
        window.focus();
        connect(m.server === SINGLEPLAYER ? m.server : normalizeUrl(m.server));
      } else if (m?.type === 'switch-pack' && typeof m.pack === 'string') {
        // Singleplayer packs are save files of the singleplayer server.
        if (localStorage.getItem('config-server') === SINGLEPLAYER) {
          window.focus();
          import('./api').then(({ setAPISaveFile }) => setAPISaveFile(m.pack));
        }
      }
    };
  }
  ch.post({ type: 'hello', server: localStorage.getItem('config-server') });
  window.addEventListener('pagehide', () => ch.post({ type: 'bye' }));

  onThemeChange(() => {
    if (syncDarkMode()) updateMountedCss();
  });
}

/** Records how many elements the player owns on a server, for the home page. */
export function reportProgress(baseUrl: string, count: number) {
  if (!baseUrl || baseUrl === 'internal:null') return;
  try {
    setProgress(baseUrl, count);
  } catch {
    // storage full or unavailable; not important
  }
}
