// Compiles the element packs in workshop/packs into the compact JSON the singleplayer mode
// loads (pack.json). Runs at build time, so players download one small file per pack and the
// browser needs no parser.
//
// Compiled format:
//   { id, name, author, description, version,
//     colors: { [category]: "#rrggbb" },
//     elements: [[id, name, category, comment?], ...],
//     combos: [[idA, idB, resultId], ...],
//     start: [id, ...] }
//
// Supported sources: the "lite" text format (Elemental 2, Melecie's Magic, The Shade Pack) and
// the archived Elemental 3 dataset (Elements.json + Equations.json).
'use strict';

const META_KEYS = ['id', 'name', 'title', 'version', 'description', 'author', 'icon', 'updateurl', 'loadbefore', 'loadafter'];
const FALLBACK_COLOR = '#9e9e9e';

/** The id an element gets in a lite pack: its name, case and spacing ignored. */
function nameId(name) {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

function cssToHex(value) {
  const v = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(v)) return '#' + v.slice(1).split('').map((c) => c + c).join('').toLowerCase();
  const m = /background(?:-color)?\s*:\s*(#[0-9a-f]{3,6})/i.exec(v);
  if (m) return cssToHex(m[1]);
  return FALLBACK_COLOR;
}

/**
 * Parses the lite format. Lenient on purpose: unknown lines are reported as warnings and
 * skipped, so one odd line does not make a whole pack unplayable.
 */
function compileLite(text, meta = {}) {
  const out = { colors: {}, warnings: [] };
  const info = {};
  const elements = new Map(); // id -> { name, category, comment }
  const combos = [];
  const definedAlone = new Set();

  // Keep escaped characters ("\(", "\+") out of the way of the syntax.
  const ESC = (s) => s.replace(/\\(.)/g, (_, c) => `\u0000${c.charCodeAt(0)}\u0001`);
  const UNESC = (s) => s.replace(/\u0000(\d+)\u0001/g, (_, n) => String.fromCharCode(+n)).trim();

  const define = (rawName, category, alone) => {
    const name = UNESC(rawName);
    if (!name) return null;
    const id = nameId(name);
    const cat = category ? UNESC(category) : null;
    const prev = elements.get(id);
    if (!prev) elements.set(id, { name, category: cat });
    else if (cat && !prev.category) prev.category = cat;
    if (alone) definedAlone.add(id);
    return id;
  };

  const lines = text.split(/\r?\n/);
  lines.forEach((raw, i) => {
    const line = ESC(raw.replace(/\t+/g, ' ').replace(/ {2,}/g, ' ').trim());
    if (!line || line.startsWith('#') || line.startsWith('//')) return;

    let m = /^([A-Za-z]+)\s*=\s*(.*)$/.exec(line);
    if (m && META_KEYS.includes(m[1].toLowerCase())) {
      info[m[1].toLowerCase()] = UNESC(m[2]);
      return;
    }
    if (/^Import\s+\S+$/i.test(line)) {
      out.warnings.push(`line ${i + 1}: pack imports are not supported, ignored`);
      return;
    }
    m = /^(.+?)\s*:\s*(#[0-9A-Fa-f]{3,6}|\{[^}]*\}|https?:\/\/\S+|null)$/.exec(line);
    if (m) {
      out.colors[UNESC(m[1])] = cssToHex(m[2].replace(/^\{|\}$/g, ''));
      return;
    }
    m = /^(.+?)\s*\+\s*(.+?)\s*=\s*(.+?)\s*\(([^()]+)\)\s*(?:\[[^\]]*\])?$/.exec(line);
    if (m) {
      const a = define(m[1]);
      const b = define(m[2]);
      const r = define(m[3], m[4]);
      if (a && b && r) {
        combos.push([a, b, r]);
      }
      return;
    }
    m = /^(.+?)\s*\(([^()]+)\)\s*(?:\[[^\]]*\])?$/.exec(line);
    if (m && UNESC(m[2]) in out.colors) {
      define(m[1], m[2], true);
      return;
    }
    m = /^(.+?)\s+-\s+(.*)$/.exec(line);
    if (m) {
      const id = nameId(UNESC(m[1]));
      const comment = UNESC(m[2]);
      if (elements.has(id)) elements.get(id).comment = comment;
      else elements.set(id, { name: UNESC(m[1]), category: null, comment });
      return;
    }
    out.warnings.push(`line ${i + 1}: could not read "${raw.trim().slice(0, 60)}"`);
  });

  // Packs list their starting elements as plain "Name (Category)" lines.
  let start = [...definedAlone];
  if (start.length === 0) start = ['air', 'earth', 'fire', 'water'].filter((id) => elements.has(id));

  const usedCategories = new Set();
  const list = [];
  for (const [id, e] of elements) {
    const category = e.category && e.category in out.colors ? e.category : 'Other';
    usedCategories.add(category);
    list.push(e.comment ? [id, e.name, category, e.comment] : [id, e.name, category]);
  }
  if (usedCategories.has('Other') && !out.colors.Other) out.colors.Other = FALLBACK_COLOR;

  // Drop elements nobody can reach (only referenced by comments, for example).
  const reachable = new Set(start);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [a, b, r] of combos) {
      if (!reachable.has(r) && reachable.has(a) && reachable.has(b)) {
        reachable.add(r);
        grew = true;
      }
    }
  }
  const unreachable = list.length - reachable.size;
  if (unreachable > 0) out.warnings.push(`${unreachable} element(s) cannot be made from the starting elements`);

  return {
    id: meta.id || info.id,
    name: meta.name || info.name || info.title,
    author: meta.author || info.author,
    description: meta.description || info.description,
    version: meta.version || info.version,
    colors: out.colors,
    elements: list.filter(([id]) => reachable.has(id)),
    combos: combos.filter(([a, b, r]) => reachable.has(a) && reachable.has(b) && reachable.has(r)),
    start,
    warnings: out.warnings,
  };
}

// Elemental 3 stores colours as numbers. These match the look of each group of elements in
// the archive (0 is disasters, 2 fire, 3 earth, 9 air, 10 water, 17 space and so on).
const E3_PALETTE = [
  ['Disaster', '#b22222'], ['Sea Life', '#2e8b7a'], ['Fire', '#ff6a1a'], ['Earth', '#8b5a2b'],
  ['Wood & Paper', '#d2b48c'], ['Energy & Light', '#ffd23f'], ['Pollution', '#a3a36e'], ['Life', '#7ee07e'],
  ['Plants', '#2eae4f'], ['Air', '#bfe4ff'], ['Water', '#3a7bff'], ['Ocean', '#1c4fa8'],
  ['Flowers', '#ff8fc8'], ['Mind & Time', '#9b59d0'], ['Ice & Snow', '#f4f8ff'], ['Dust & Ash', '#c8c8c8'],
  ['Stone & Metal', '#808080'], ['Space', '#22223a'], ['Pink', '#ff3fa0'], ['Sunset', '#ff9f40'],
];

function decodeE3Name(s) {
  try {
    return decodeURIComponent(s).replace(/[\u0000-\u001f]/g, '');
  } catch {
    return s.replace(/%20/g, ' ');
  }
}

function compileElemental3(elementsJson, equationsJson, meta = {}) {
  const colors = Object.fromEntries(E3_PALETTE);
  const byEquation = new Map();
  const ids = new Set();
  const elements = elementsJson.map((e) => {
    ids.add(String(e.id));
    if (e.originalEquation >= 0) byEquation.set(e.originalEquation, String(e.id));
    const cat = (E3_PALETTE[e.color] || E3_PALETTE[16])[0];
    return [String(e.id), decodeE3Name(e.name), cat];
  });
  const combos = [];
  for (const q of equationsJson) {
    const r = byEquation.get(q.id);
    const a = String(q.parent1);
    const b = String(q.parent2);
    if (r && ids.has(a) && ids.has(b)) combos.push([a, b, r]);
  }
  const start = elementsJson.filter((e) => e.originalEquation < 0).map((e) => String(e.id));
  return { id: meta.id, name: meta.name, author: meta.author, description: meta.description, version: meta.version, colors, elements, combos, start, warnings: [] };
}

module.exports = { compileLite, compileElemental3, nameId };
