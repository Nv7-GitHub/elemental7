import { ElementalConfig } from "../../shared/elem";
import { addDLCByUrl } from "./dlc-fetch";
import { getConfigString, getInstalledServers, setConfigString } from "./savefile";
import { getCustomServers, loadRuntimeConfig, openChannel, setSelectedServer, SINGLEPLAYER } from "../../shared/e12-client";

interface ServerEntry {
  baseUrl: string,
  name: string,
  config: ElementalConfig,
}

// These lists are filled from the web server's /config.json at boot (see loadServerConfig),
// so server addresses can change without rebuilding the client. They are mutated in place
// because other modules hold references to them.
export const builtInOfficialServers: string[] = [];
export const builtInInternalServers: string[] = [
  SINGLEPLAYER,
];
export const builtInDevInternalServers = [
  'internal:null',
  'internal:all-colors',
  'internal:stress-test-1k',
  'internal:stress-test-5k',
  'internal:stress-test-10k',
];
export const builtInThirdPartyServers: string[] = [];
export const allBuiltInServers: string[] = [];
export const serverOrder: string[] = [];

function replace(arr: string[], items: string[]) {
  arr.splice(0, arr.length, ...items);
}

export async function loadServerConfig() {
  const config = await loadRuntimeConfig();
  replace(builtInOfficialServers, config.servers);
  if (!config.singleplayer) replace(builtInInternalServers, []);
  replace(allBuiltInServers, [...builtInOfficialServers, ...builtInThirdPartyServers]);
  replace(serverOrder, [...builtInInternalServers, ...builtInOfficialServers, ...builtInDevInternalServers, ...builtInThirdPartyServers]);
}

/** The server to fall back to when nothing else is available. */
export function defaultServer() {
  return builtInOfficialServers[0] || builtInInternalServers[0] || 'internal:null';
}

export async function getServerList(): Promise<ServerEntry[]> {
  return await getInstalledServers() as ServerEntry[];
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]);
}

/** Installs the default servers and the servers the player added on the home page. */
export async function installDefaultServers(): Promise<void> {
  const servers = await getInstalledServers() as ServerEntry[];
  const wanted = [...allBuiltInServers, ...getCustomServers().map(x => x.url)];
  const list = [...new Set(wanted)].filter(x => !servers.some(y => y.baseUrl === x) && /^https?:\/\//.test(x));
  // A server that is down must not hold up the game, so give each one a few seconds.
  await Promise.all(list.map(x => withTimeout(addDLCByUrl(x, 'server', true), 5000)));
}

const channel = openChannel((m) => {
  if (m.type === 'ping') channel.post({ type: 'pong', server: localStorage.getItem('config-server') });
});
export function gameChannel() {
  return channel;
}

export async function setActiveServer(baseUrl: string) {
  setConfigString('server', baseUrl);
  if (baseUrl && baseUrl !== 'internal:null') {
    setSelectedServer(baseUrl);
    channel.post({ type: 'server-changed', server: baseUrl });
  }
}

export async function getActiveServer() {
  const name = getConfigString('server', defaultServer());
  return (await getServerList()).find(x => x.baseUrl === name) || { baseUrl: name, name: 'Unknown Server' }
}
