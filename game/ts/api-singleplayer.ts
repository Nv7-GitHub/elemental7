// Singleplayer: plays the element packs shipped with the client, entirely in the browser.
//
// Packs are compiled at build time into /packs/<id>/pack.json (see shared/pack-compile.js) and
// listed in /workshop.json. Each pack is shown to the game as its own save file, so every pack
// keeps a separate inventory and the in-game Save File list switches packs. Combinations a pack
// does not have can be turned into the player's own elements, which are stored with the save.
import Color from 'color';
import {
  applyColorTransform, Elem, ElementalBaseAPI, ElementalColorPalette, ElementalLoadingUi,
  ServerSavefileAPI, ServerSavefileEntry, ServerStats, Suggestion, SuggestionAPI, SuggestionColorInformation,
  SuggestionRequest, SuggestionResponse, ThemedPaletteEntry,
} from "../../shared/elem";
import { DEFAULT_PACK, FREEPLAY_PACK, KEYS } from "../../shared/e12-client";
import { reportProgress } from "./e12-bridge";
import { getActiveSaveFile, setActiveSaveFile } from "./savefile";

interface PackInfo {
  id: string;
  name: string;
  description?: string;
  data?: string;
  elements?: number;
}

interface CompiledPack {
  id: string;
  name: string;
  colors: Record<string, string>;
  elements: [string, string, string, string?][];
  combos: [string, string, string][];
  start: string[];
}

interface LoadedPack {
  info: PackInfo;
  start: string[];
  colors: Record<string, string>;
  elements: Map<string, { name: string; category: string; comment?: string }>;
  combos: Map<string, string>;
  byName: Map<string, string>;
}

/** Elements the player invented, stored per pack in the save file. */
interface CustomData {
  elements: Record<string, { name: string; color: string; createdOn: number }>;
  combos: Record<string, string>;
}

const FREEPLAY: CompiledPack = {
  id: FREEPLAY_PACK,
  name: 'Freeplay',
  colors: { Air: '#b4d8fc', Earth: '#b79370', Fire: '#ff934c', Water: '#4c93ff' },
  elements: [['air', 'Air', 'Air'], ['earth', 'Earth', 'Earth'], ['fire', 'Fire', 'Fire'], ['water', 'Water', 'Water']],
  combos: [],
  start: ['air', 'earth', 'fire', 'water'],
};
const FREEPLAY_INFO: PackInfo = {
  id: FREEPLAY_PACK,
  name: 'Freeplay (invent everything)',
  description: 'Start with Air, Earth, Fire and Water. Every combination is yours to name.',
};

const comboKey = (ids: string[]) => [...ids].sort().join('+');
const nameKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');

export class SingleplayerAPI extends ElementalBaseAPI implements SuggestionAPI<'dynamic-elemental4'>, ServerSavefileAPI {
  private packs: PackInfo[] = [FREEPLAY_INFO];
  private loaded = new Map<string, LoadedPack>();
  private pack: LoadedPack;

  async open(ui?: ElementalLoadingUi): Promise<boolean> {
    ui?.status('Loading Element Packs', 0);
    try {
      const manifest = await fetch('/workshop.json').then((r) => r.json());
      const list: PackInfo[] = (manifest.packs || []).filter((p: PackInfo) => p.data);
      this.packs = [...list, FREEPLAY_INFO];
    } catch (error) {
      console.warn('[singleplayer] could not load the pack list, only Freeplay is available', error);
    }

    // The home page stores the pack the player picked; otherwise keep the one used last time.
    const wanted = localStorage.getItem(KEYS.spPack) || (await getActiveSaveFile(this));
    const id = this.packs.some((p) => p.id === wanted) ? wanted : (this.packs.some((p) => p.id === DEFAULT_PACK) ? DEFAULT_PACK : this.packs[0].id);
    if ((await getActiveSaveFile(this)) !== id) await setActiveSaveFile(this, id);
    try {
      this.pack = await this.loadPack(id, ui);
    } catch (error) {
      console.error('[singleplayer] could not load pack', id, error);
      await setActiveSaveFile(this, FREEPLAY_PACK);
      this.pack = await this.loadPack(FREEPLAY_PACK, ui);
    }
    return true;
  }

  async close(): Promise<void> {}

  private async loadPack(id: string, ui?: ElementalLoadingUi): Promise<LoadedPack> {
    if (this.loaded.has(id)) return this.loaded.get(id);
    const info = this.packs.find((p) => p.id === id) || FREEPLAY_INFO;
    let data: CompiledPack;
    if (id === FREEPLAY_PACK) {
      data = FREEPLAY;
    } else {
      ui?.status(`Downloading ${info.name}`, 0.3);
      const r = await fetch(info.data);
      if (!r.ok) throw new Error(`HTTP ${r.status} for ${info.data}`);
      data = await r.json();
    }
    ui?.status(`Loading ${info.name}`, 0.8);
    const pack: LoadedPack = {
      info,
      start: data.start,
      colors: data.colors,
      elements: new Map(),
      combos: new Map(),
      byName: new Map(),
    };
    for (const [eid, name, category, comment] of data.elements) {
      pack.elements.set(eid, { name, category, comment });
      if (!pack.byName.has(nameKey(name))) pack.byName.set(nameKey(name), eid);
    }
    for (const [a, b, r] of data.combos) {
      const key = comboKey([a, b]);
      if (!pack.combos.has(key)) pack.combos.set(key, r);
    }
    this.loaded.set(id, pack);
    return pack;
  }

  private custom(packId = this.pack.info.id): CustomData {
    return this.saveFile.get<CustomData>('custom:' + packId, null) || { elements: {}, combos: {} };
  }

  async getStats(): Promise<ServerStats> {
    return { totalElements: this.pack.elements.size + Object.keys(this.custom().elements).length };
  }

  async getStartingInventory(): Promise<string[]> {
    return [...this.pack.start];
  }

  async getElement(id: string): Promise<Elem> {
    const own = this.custom().elements[id];
    if (own) {
      return {
        id,
        display: { text: own.name, color: own.color, categoryName: own.color.split('_')[0] },
        createdOn: own.createdOn,
        stats: { creators: ['You'], comments: [] },
      };
    }
    const e = this.pack.elements.get(id);
    if (!e) {
      return { id, display: { text: `Unknown (${id})`, color: '#9e9e9e', categoryName: 'Other' }, stats: { comments: [] } };
    }
    return {
      id,
      display: { text: e.name, color: this.pack.colors[e.category] || '#9e9e9e', categoryName: e.category },
      stats: { comments: e.comment ? [{ comment: e.comment }] : [] },
    };
  }

  async getCombo(ids: string[]): Promise<string[]> {
    const key = comboKey(ids);
    const r = this.pack.combos.get(key) || this.custom().combos[key];
    return r ? [r] : [];
  }

  // Colours: pack elements carry a hex colour, invented ones an Elemental 4 palette colour.
  lookupCustomPaletteColor(basePalette: Record<ElementalColorPalette, ThemedPaletteEntry>, string: string): Color {
    if (string && string.startsWith('#')) return Color(string);
    const [base, ...rest] = (string || '').split('_');
    const [saturation = 0, lightness = 0] = rest.map((x) => parseFloat(x) || 0);
    return applyColorTransform(basePalette[base] || basePalette.grey, saturation, lightness);
  }

  // Inventing elements --------------------------------------------------------------------

  getSuggestionColorInformation(): SuggestionColorInformation<'dynamic-elemental4'> {
    return { type: 'dynamic-elemental4' };
  }

  async getSuggestions(ids: string[]): Promise<Suggestion<'dynamic-elemental4'>[]> {
    return [];
  }

  async createSuggestion(ids: string[], s: SuggestionRequest<'dynamic-elemental4'>): Promise<SuggestionResponse> {
    const name = (s.text || '').trim().slice(0, 50);
    if (!name) return { suggestType: 'failed' };
    const data = this.custom();
    const key = nameKey(name);
    // Re-use an element that already exists in the pack or among the player's own.
    let id = this.pack.byName.get(key) || Object.keys(data.elements).find((k) => nameKey(data.elements[k].name) === key);
    if (!id) {
      id = 'own:' + key;
      const c = s.color || ({ base: 'grey', saturation: 0, lightness: 0 } as any);
      data.elements[id] = { name, color: `${c.base}_${c.saturation}_${c.lightness}`, createdOn: Date.now() };
    }
    data.combos[comboKey(ids)] = id;
    this.saveFile.set('custom:' + this.pack.info.id, data);
    return { suggestType: 'suggest', newElements: [id] };
  }

  async downvoteSuggestion(): Promise<void> {}

  // Packs as save files ---------------------------------------------------------------------

  getSaveFiles(): ServerSavefileEntry[] {
    return this.packs.map((p) => ({ id: p.id, name: p.elements ? `${p.name} (${p.elements.toLocaleString()} elements)` : p.name }));
  }

  async readSaveFileElements(id: string): Promise<string[]> {
    // Switching save file switches pack.
    if (!this.pack || this.pack.info.id !== id) {
      try {
        this.pack = await this.loadPack(id);
      } catch (error) {
        console.error('[singleplayer] could not load pack', id, error);
        this.pack = await this.loadPack(FREEPLAY_PACK);
      }
    }
    localStorage.setItem(KEYS.spPack, this.pack.info.id);
    const inv = this.saveFile.get<string[]>('inventory:' + this.pack.info.id, null);
    return inv && inv.length ? inv : [...this.pack.start];
  }

  async writeNewElementToSaveFile(id: string, elementId: string): Promise<void> {
    const packId = this.pack.info.id;
    const inv = new Set(this.saveFile.get<string[]>('inventory:' + packId, null) || this.pack.start);
    inv.add(elementId);
    this.saveFile.set('inventory:' + packId, [...inv]);
    reportProgress(this.baseUrl, inv.size);
  }

  canCreateSaveFile(name: string): boolean {
    return false;
  }
  async createNewSaveFile(name: string): Promise<string> {
    return null;
  }
  canDeleteSaveFile(id: string): boolean {
    return false;
  }
  async deleteSaveFile(id: string): Promise<boolean> {
    return false;
  }
  canRenameSaveFile(id: string, name: string): boolean {
    return false;
  }
  async renameSaveFile(id: string, name: string): Promise<boolean> {
    return false;
  }
}
