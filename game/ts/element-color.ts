import { getTheme } from './theme';
import Color from 'color';
import { Elem } from '../../shared/elem';
import { getAPI } from './api';

const cache = new Map(); 

const colorStyleTag = document.createElement('style');
document.head.appendChild(colorStyleTag);

export function getClassFromDisplay(display: Elem['display'], forceRecalculate?: boolean): string {
  const key = `${display.color}:::${display.image}`;
  if (!forceRecalculate && cache.has(key)) return cache.get(key);

  const c = cache.get(key) || 'p' + cache.size;
  cache.set(key, c);

  const rule = `.${c}{${getCSSFromDisplay(display)};}`;
  colorStyleTag.sheet.insertRule(rule, colorStyleTag.sheet.cssRules.length);

  return c;
}

export function reloadElementCssColors() {
  const rules = colorStyleTag.sheet.cssRules.length;
  for (let i = 0; i < rules; i++) {
    colorStyleTag.sheet.deleteRule(0);
  }
  cache.forEach((val, key) => {
    const [color, image] = key.split(':::')
    getClassFromDisplay({
      text: 'Element',
      color,
      image,
    }, true)
  })
}

export function getCSSFromDisplay(display: Elem['display']): string {
  const theme = getTheme();
  const colorConfig = theme.colors[display.color];

  let outputColor: Color;

  const paletteApi = getAPI('customPalette');
  if(paletteApi) {
    outputColor = paletteApi.lookupCustomPaletteColor(theme.colors, display.color);
  } else {
    outputColor = colorConfig.color;
  }

  return `background-color:rgb(${outputColor.red()},${outputColor.green()},${outputColor.blue()});`
    + `color:${outputColor.isLight() ? 'rgba(0,0,0,0.8)' : 'rgba(255,255,255,0.8)'}`;
}

// Nearest Elemental 4 palette colour for a hex colour (singleplayer packs use hex colours, the
// suggestion editor works with palette colours).
const PALETTE_HEX: Record<string, string> = {
  white: '#ffffff', black: '#000000', grey: '#7f7f7f', brown: '#b58148', red: '#e35454', orange: '#e38454',
  yellow: '#e3cb54', 'yellow-green': '#b3e354', green: '#54e360', aqua: '#54e3b3', blue: '#54b3e3',
  'dark-blue': '#5475e3', purple: '#8654e3', magenta: '#d054e3', 'hot-pink': '#e354a2',
};

/** Reads an element's display colour as a suggestion colour, whatever format it is in. */
export function dynamicColorFromDisplay(color: string): { base: any; saturation: number; lightness: number } {
  if (color && color.startsWith('#')) {
    const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const [r, g, b] = rgb(color.length === 4 ? '#' + color.slice(1).split('').map((c) => c + c).join('') : color);
    let best = 'grey';
    let bestDist = Infinity;
    for (const [name, hex] of Object.entries(PALETTE_HEX)) {
      const [pr, pg, pb] = rgb(hex);
      const d = (r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2;
      if (d < bestDist) {
        bestDist = d;
        best = name;
      }
    }
    return { base: best, saturation: 0, lightness: 0 };
  }
  const [base, saturation, lightness] = (color || 'grey').split('_');
  return { base: base || 'grey', saturation: parseFloat(saturation) || 0, lightness: parseFloat(lightness) || 0 };
}
