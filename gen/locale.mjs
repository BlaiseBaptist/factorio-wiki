// Factorio locale (.cfg) parsing and localised-string resolution.
import fs from 'node:fs';
import path from 'node:path';

/** Parse INI-style locale text into [section, key, value] triples. */
export function parseCfg(text) {
  const out = [];
  let section = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^\uFEFF/, '');
    if (!line.trim() || /^\s*[#;]/.test(line)) continue;
    const m = /^\[([^\]]+)\]\s*$/.exec(line.trim());
    if (m) { section = m[1]; continue; }
    const i = line.indexOf('=');
    if (i <= 0) continue;
    out.push([section, line.slice(0, i).trim(), line.slice(i + 1)]);
  }
  return out;
}

export class Locale {
  constructor() { this.map = new Map(); this.src = new Map(); }
  add(mod, triples) {
    for (const [s, k, v] of triples) {
      const id = s + '\0' + k;
      this.map.set(id, v);
      if (!this.src.has(id)) this.src.set(id, mod); // first definer (load order) owns it
    }
  }
  get(section, key) { return this.map.get(section + '\0' + key) ?? null; }
  origin(section, key) { return this.src.get(section + '\0' + key) ?? null; }
}

/** Load en locale of the given mods from <dataDir>/<mod>/locale/en/*.cfg. */
export function loadLocale(dataDir, mods) {
  const L = new Locale();
  for (const mod of mods) {
    const dir = path.join(dataDir, mod, 'locale', 'en');
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).sort()) if (f.endsWith('.cfg')) L.add(mod, parseCfg(fs.readFileSync(path.join(dir, f), 'utf8')));
  }
  return L;
}

const REF_SECTIONS = {
  ITEM: ['item-name'], FLUID: ['fluid-name'], ENTITY: ['entity-name'], RECIPE: ['recipe-name', 'item-name', 'entity-name'],
  TECHNOLOGY: ['technology-name'], TECH: ['technology-name'], QUALITY: ['quality-name'], PLANET: ['space-location-name'],
  SPACE_LOCATION: ['space-location-name'], ACHIEVEMENT: ['achievement-name'], TILE: ['tile-name'], EQUIPMENT: ['equipment-name'],
  ASTEROID_CHUNK: ['asteroid-chunk-name'], VIRTUAL_SIGNAL: ['virtual-signal-name'],
};
const TAG_SECTIONS = {
  item: ['item-name'], entity: ['entity-name', 'item-name'], fluid: ['fluid-name'], recipe: ['recipe-name', 'item-name'],
  technology: ['technology-name'], tech: ['technology-name'], planet: ['space-location-name'], 'space-location': ['space-location-name'],
  quality: ['quality-name'], 'virtual-signal': ['virtual-signal-name'], tile: ['tile-name'], equipment: ['equipment-name'],
};
function lookup(L, sections, key) {
  for (const s of sections) { const v = L.get(s, key); if (v != null) return v; }
  return null;
}
const pretty = k => k.replace(/[-_]+/g, ' ').replace(/^./, c => c.toUpperCase());

/** Turn a raw locale string into plain text: substitute parameters, resolve __ENTITY__x__ references, strip rich-text tags. */
export function cleanText(s, L, params = []) {
  if (s == null) return '';
  let t = String(s).replace(/\\n/g, '\n');
  // __plural_for_parameter__N__{1=a|2=b|rest=c}__
  t = t.replace(/__plural_for_parameter_(\d+)_\{([^}]*)\}__/g, (_, n, body) => {
    const v = params[+n - 1];
    const num = typeof v === 'number' ? v : parseFloat(v);
    let rest = '';
    for (const part of body.split('|')) {
      const eq = part.indexOf('=');
      if (eq < 0) continue;
      const cond = part.slice(0, eq), val = part.slice(eq + 1);
      if (cond === 'rest') rest = val;
      else if (cond.split(',').some(c => c === String(num) || (c.startsWith('ends in ') && String(Math.abs(num)).endsWith(c.slice(8))))) return val;
    }
    return rest;
  });
  t = t.replace(/__([A-Z_]+?)__([A-Za-z0-9_.\-]+?)__/g, (all, kind, key) => {
    if (kind === 'CONTROL' || kind === 'CONTROL_MOUSE_BUTTON' || kind === 'ALT_CONTROL') return `[${pretty(key)}]`;
    const secs = REF_SECTIONS[kind];
    if (!secs) return all;
    const v = L && lookup(L, secs, key);
    return v != null ? cleanText(v, L) : pretty(key);
  });
  t = t.replace(/__[A-Z_]+_(?:BEGIN|END)__/g, '');
  t = t.replace(/__(\d+)__/g, (_, n) => { const v = params[+n - 1]; return v == null ? '' : String(v); });
  t = t.replace(/\[(?:img|item|entity|fluid|recipe|technology|tech|planet|space-location|quality|virtual-signal|tile|equipment)=([^\]\s,]+)[^\]]*\]/g, (_, key) => {
    const tag = _.slice(1, _.indexOf('='));
    const secs = TAG_SECTIONS[tag];
    if (tag === 'img') return '';
    const v = L && secs && lookup(L, secs, key);
    return v != null ? cleanText(v, L) : pretty(key);
  });
  t = t.replace(/\[\/?(?:color|font|tip|special-item|gps)(?:=[^\]]*)?\]/g, '').replace(/\[color=[^\]]*\]/g, '');
  return t.replace(/[ \t]+\n/g, '\n').trim();
}

/** Resolve a LocalisedString (string | number | [key, ...params]) to plain text, or null when the key is unknown. */
export function resolveLocalised(loc, L) {
  if (loc == null) return null;
  if (typeof loc === 'string') return loc;
  if (typeof loc === 'number') return String(loc);
  if (!Array.isArray(loc) || !loc.length) return null;
  const [key, ...rest] = loc;
  if (key === '') {
    let out = '';
    for (const p of rest) { const r = resolveLocalised(p, L); if (r == null) return null; out += r; }
    return out;
  }
  const dot = String(key).indexOf('.');
  if (dot < 0) return null;
  const raw = L.get(key.slice(0, dot), key.slice(dot + 1));
  if (raw == null) return null;
  const params = rest.map(p => resolveLocalised(p, L) ?? '');
  return cleanText(raw, L, params);
}

export { pretty as titleize };
