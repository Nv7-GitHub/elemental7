import { Elemental4API } from "../../shared/api/elemental4";
import { ElementalBaseAPI, ElementalConfig, ElementalLoadingUi, ElementalSubAPIs, getSubAPI, SaveFileAPI, ServerSavefileEntry } from "../../shared/elem";
import { delay, delayFrame, escapeHTML } from "../../shared/shared";
import { SingleplayerAPI } from "./api-singleplayer";
import { AlertDialog, ConfirmDialog, PromptDialog, CustomDialog } from "./dialog";
import { ClearElementGameUi} from "./element-game";
import { addElementToGame, createElement } from "./add-element";
import { InitElementNews } from "./element-game/recents";
import { createLoadingUi } from "./loading";
import { canCreateSaveFile, canDeleteSaveFile, canRenameSaveFile, getActiveSaveFile, getAPISaveFile, getAPISaveFiles, getOwnedElements, getServer, installServer, processBaseUrl, setActiveSaveFile } from "./savefile";
import { endStatistics, startStatistics } from "./statistics";
import { allBuiltInServers, setActiveServer } from "./server-manager";
import { resolve } from "../../shared/url-resolve";
import { InternalNullAPI, IsNullAPI } from "../../shared/api/internal/internal-null";
import { InternalStressTestAPI } from "../../shared/api/internal/internal-stress-test";
import { DebugAllColorsAPI } from "../../shared/api/internal/internal-all-colors";
import { BlankExampleAPI } from "../../shared/api/blank";
import { disposeServerConfigGui, reRenderServerConfigGui } from "./settings-server-config";
import { ChunkedStore } from "../../shared/store-chunk";
import { startRandomSuggestions } from "./element-game/randomSuggestions";
import { reportProgress } from "./e12-bridge";

// @ts-ignore
class IHateTypescript extends ElementalBaseAPI {
  baseUrl = '';
}

type ApiClass = typeof IHateTypescript;
// The default adapters are bundled; legacy/third-party protocol adapters are split into
// separate chunks and only downloaded when you connect to a server that needs them.
const apiTypeMap: Record<string, () => Promise<ApiClass>> = {
  'internal:null': async () => InternalNullAPI as any,
  'internal:blank': async () => BlankExampleAPI as any,
  'internal:all-colors': async () => DebugAllColorsAPI as any,
  'internal:stress-test': async () => InternalStressTestAPI as any,
  'internal:singleplayer': async () => SingleplayerAPI as any,
  'elemental4': async () => Elemental4API as any,
  'elemental5': () => import(/* webpackChunkName: "api-elemental5" */ "../../shared/api/elemental5").then(m => m.Elemental5API as any),
  'reborn': () => import(/* webpackChunkName: "api-reborn" */ "../../shared/api/reborn").then(m => m.RebornElementalAPI as any),
  'e4': () => import(/* webpackChunkName: "api-ledom" */ "../../shared/api/ledom").then(m => m.LedomElementalAPI as any),
  'le4': () => import(/* webpackChunkName: "api-ledom" */ "../../shared/api/ledom").then(m => m.LedomElementalAPI as any),
  'nv7': () => import(/* webpackChunkName: "api-nv7" */ "../../shared/api/nv7/nv7").then(m => m.NV7ElementalAPI as any),
  'nv7single': () => import(/* webpackChunkName: "api-nv7single" */ "../../shared/api/nv7single/nv7single").then(m => m.Nv7SingleAPI as any),
  'nv7anarchy': () => import(/* webpackChunkName: "api-nv7anarchy" */ "../../shared/api/nv7anarchy/nv7anarchy").then(m => m.Nv7AnarchyAPI as any),
};

let currentAPI: ElementalBaseAPI;
let currentSaveFileAPI: SaveFileAPI;
let currentSaveFile: string;
let currentSaveFileList: ServerSavefileEntry[];

export const builtInApis = {
  'internal:null': {
    type: "internal:null",
    name: "No Server",
    description: "You are not connected to any server.",
    icon: location.origin + '/null-server.png',
  },
  'internal:singleplayer': {
    type: "internal:singleplayer",
    name: "Singleplayer",
    description: "Play element packs (Elemental 2, the Elemental 3 archive and more) or invent your own elements. Runs entirely in your browser; pick a pack from the Save File list.",
    icon: location.origin + '/singleplayer.png',
  },
  'internal:all-colors': {
    type: "internal:all-colors",
    name: "Theme Debug: All Colors",
    description: "Contains all colors from the Elemental Palette.",
    icon: location.origin + '/all-colors-server.png',
  },
  'internal:stress-test-1k': {
    type: "internal:stress-test",
    name: "Stress Test: 5k Elements, 1 Category",
    description: "1k Dummy Elements",
    elements: 1000
  },
  'internal:stress-test-5k': {
    type: "internal:stress-test",
    name: "Stress Test: 5k Elements, 1 Category",
    description: "5k Dummy Elements",
    elements: 5000
  },
  'internal:stress-test-10k': {
    type: "internal:stress-test",
    name: "Stress Test: 10k Elements, 1 Category",
    description: "10k Dummy Elements",
    elements: 10000
  },
}

export async function getSupportedServerTypes() {
  return Object.keys(apiTypeMap);
}

export async function connectApi(baseUrl: string, config: ElementalConfig, ui?: ElementalLoadingUi) {
  baseUrl = baseUrl.replace(/\/(elemental\.json)?$/, '');
  
  if (currentAPI) {
    try {
      currentSaveFileAPI.close();
      disposeServerConfigGui();
      currentAPI.close();
    } catch (error) {
      console.error('Could not close the current API. This will probably cause a memory leak.');
      console.error(error);
    }
    currentAPI = null;
    currentSaveFileAPI = null;
  }

  let selfMadeUi = false;
  if(!ui) {
    ui = createLoadingUi();
    selfMadeUi = true;
  }
  await endStatistics()
  try {
    const json = config
      || builtInApis[baseUrl]
      || (await fetch(baseUrl + '/elemental.json')
        .then(x => x.json())
        .catch(async() => {
          return (await getServer(baseUrl)).config;
        }));

    if (!json) {
      throw new Error('Could not find Server.');
    }
    installServer(baseUrl, json);

    if (!apiTypeMap[json.type]) {
      throw new Error(`Unsupported server type "${json.type}".`);
    }
    ui.status('Loading Server Adapter');
    const API = await apiTypeMap[json.type]();
    
    currentSaveFileAPI = await getAPISaveFile(baseUrl);

    const api = new API({
      baseUrl,
      config: json,
      saveFile: currentSaveFileAPI,
      ui: {
        alert: AlertDialog,
        confirm: ConfirmDialog,
        prompt: PromptDialog,
        dialog: CustomDialog,
        popup: (o) => Promise.resolve(null),
        loading: async(cb) => {
          const ui = createLoadingUi();
          const r = await cb(ui);
          ui.dispose();
          return r;
        },
        reloadSelf: async() => {
          await connectApi(baseUrl, config, null);
        }
      },
      store: json.type.startsWith('internal:')
        ? new ChunkedStore('data.' + json.type.slice(9))
        : new ChunkedStore(json.type + ':' + processBaseUrl(baseUrl))
    });
    let isOpen = await api.open(ui);
    if (!isOpen) {
      try {
        api.close();
      } catch (error) {
        //
      }
      throw new Error("Could not open API connection.");
    }

    currentAPI = api;
    ClearElementGameUi();

    (document.querySelector('#element-sidebar') as HTMLElement).style.display = getSubAPI(api, 'suggestion') ? 'block' : 'none';
    (document.querySelector('#null_server') as HTMLElement).style.display = api[IsNullAPI] ? 'flex' : 'none';
    document.querySelector('#server-name').innerHTML = api[IsNullAPI] ? '' : '<b>Server:</b> ' + escapeHTML(`${json.name || `Untitled Server (type=${json.type})`}${baseUrl.startsWith('internal:') ? '' : ` — ${baseUrl}`}`);
    document.querySelector('#server-title').innerHTML = escapeHTML(json.name || `Unnamed Server (type=${json.type})`);
    document.querySelector('#server-description').innerHTML = escapeHTML(json.description || `[No description provided]`);
    if (json.icon) {
      document.querySelector('#server-icon').setAttribute('style', `background-image:url(${resolve(baseUrl, json.icon)});background-size:cover;`)
    } else {
      document.querySelector('#server-icon').setAttribute('style', `background-color:#888;`)
    }

    if (allBuiltInServers.includes(baseUrl)) {
      document.querySelector('#server-remove').setAttribute('disabled', 'true');
    } else {
      document.querySelector('#server-remove').removeAttribute('disabled');
    }

    ui.status('Loading News');

    const optionsApi = getSubAPI(currentAPI, 'optionsMenu');
    if (optionsApi) {
      reRenderServerConfigGui(optionsApi);
    }

    ui.status('Loading News');
    await InitElementNews();

    await onSaveFileLoad(ui);

    ui.status("Starting Random Suggestions");
    await startRandomSuggestions();

    ui.status('Starting Statistics');

    await startStatistics();

    if(selfMadeUi) {
      (ui as any).dispose();
    }

    setActiveServer(baseUrl);

    return true;
  } catch (error) {
    console.error(error);
    await AlertDialog({ title: 'Error Connecting', text: `Failed to connect to ${baseUrl}.` });
    await connectApi('internal:null', null, ui);
  }
}

export async function setAPISaveFile(id: string) {
  const ui = createLoadingUi();
  try {
    if(id !== currentSaveFile) {
      ui.status('Saving Current Game', 0);
      await endStatistics()
      ClearElementGameUi();
      ui.status('Loading Savefile', 0);
      await setActiveSaveFile(currentAPI, id);
      await onSaveFileLoad(ui);
      ui.status('Finalizing', 0);
      await startStatistics();
    }
  } catch (error) {
    
  }
  ui.dispose();
}

async function onSaveFileLoad(ui: ElementalLoadingUi) {
  ui.status('Creating Elements');
  const ownedElements = await getOwnedElements(currentAPI);
  reportProgress(currentAPI.baseUrl, ownedElements.length);
  const elementsToAdd = await Promise.all(ownedElements.map(id => currentAPI.getElement(id)));

  let elementData: Record<string, HTMLElement[]> = {};
  let elementCategories: Record<string, HTMLElement> = {};

  for (let i = 0; i < elementsToAdd.length; i++) {
    // Creating elements progress bar, don't need it because its already fast
    /*if (i % 500 === 0) {
      ui.status('Creating Elements', i / elementsToAdd.length)
      await delay(1);
    }*/
    let doms = createElement(elementsToAdd[i], null, true);
    let ky = doms[0].getAttribute("data-category")
    elementCategories[ky] = doms[0];
    if (ky in elementData) {
      elementData[ky].push(doms[1]);
    } else {
      elementData[ky] = [doms[1]];
    }
  }

  ui.status("Loading Elements", 0);

  let keys = Object.keys(elementCategories);
  for (var i = 0; i < keys.length; i++) {
    elementCategories[keys[i]].append(...elementData[keys[i]]);
    ui.status('Loading Elements', i / keys.length)
    await delay(1);
  }

  // try and wait if a ton of elements exist
  await delayFrame();
  await delayFrame();

  await recalculateSavefileDropdown();
}

export async function recalculateSavefileDropdown() {
  currentSaveFileList = await getAPISaveFiles(currentAPI);
  currentSaveFile = await getActiveSaveFile(currentAPI);

  const changeSaveFile = document.getElementById('change-savefile') as HTMLSelectElement;
  changeSaveFile.innerHTML = currentSaveFileList.map(x => `<option value="save:${escapeHTML(x.id)}">${escapeHTML(x.name)}</option>`).join('')
  changeSaveFile.value = 'save:' + currentSaveFile;
  
  (document.getElementById('modify-savefile-create') as HTMLOptionElement).disabled = !canCreateSaveFile(currentAPI, '');
  (document.getElementById('modify-savefile-rename') as HTMLOptionElement).disabled = !canRenameSaveFile(currentAPI, await getActiveSaveFile(currentAPI), '');
  (document.getElementById('modify-savefile-delete') as HTMLOptionElement).disabled = !canDeleteSaveFile(currentAPI, await getActiveSaveFile(currentAPI));
}

export function getAPI(): ElementalBaseAPI
export function getAPI<SubAPIName extends keyof ElementalSubAPIs>(type?: SubAPIName): null | (ElementalBaseAPI & ElementalSubAPIs[SubAPIName])
export function getAPI(type?: any) {
  return getSubAPI(currentAPI, type) as any;
}
