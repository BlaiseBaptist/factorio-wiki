// Static site generator: data-raw dump + locale -> build/site (or $OUT).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { loadLocale, cleanText, resolveLocalised } from './locale.mjs';
import { buildModel, MODS, KINDS, normalizeRaw, fmtSI, fmtNum, techCost, evalFormula } from './model.mjs';
import { computeStats, FIELDS, fmtField, KIND_COLS, sortValue } from './stats.mjs';
import { fetchIcons } from './icons.mjs';
import { buildCalcData } from './calcdata.mjs';
import { SITE_URL, BASE_PATH } from './config.mjs';
import { WIKIS_NAV, wikisFooterLink, wikisBody } from './wikis.mjs';
import { rebaseTree } from './rebase.mjs';

const t0 = Date.now();
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.resolve(ROOT, process.env.OUT || 'build/site');
const VENDOR = path.join(ROOT, 'vendor/factorio');
const DUMP = process.env.DUMP || path.join(VENDOR, 'script-output/data-raw-dump.json');
const VERSION = fs.existsSync(path.join(ROOT, 'vendor/VERSION')) ? fs.readFileSync(path.join(ROOT, 'vendor/VERSION'), 'utf8').trim() : 'unknown';
const log = (...a) => console.log('[gen]', ...a);

const raw = JSON.parse(fs.readFileSync(DUMP, 'utf8'));
normalizeRaw(raw);
const L = loadLocale(path.join(VENDOR, 'data'), MODS);
const M = buildModel(raw, L);
computeStats(M);
log(`model: ${M.items.size} items, ${M.fluids.size} fluids, ${M.recipes.size} recipes, ${M.techs.size} techs, ${M.entities.size} entities`);

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n, d = 4) => n == null || isNaN(n) ? '' : Math.abs(n) >= 1e6 ? n.toLocaleString('en-US', { maximumFractionDigits: 0 }) : String(+Number(n).toPrecision(d));
const fmtTime = s => s == null ? '' : s >= 3600 ? `${fmt(s / 3600, 3)} h` : s >= 60 ? `${fmt(s / 60, 3)} min` : `${fmt(s, 3)} s`;

// ---------- icons ----------
const ICON_DIR = path.join(ROOT, 'vendor/icons');
const iconKey = (type, id) => {
  switch (type) {
    case 'item': return `item/${id}`;
    case 'fluid': return `fluid/${id}`;
    case 'entity': { const e = M.entities.get(id); return e?.item ? `item/${e.item}` : `entity/${id}`; }
    case 'recipe': {
      const r = M.recipes.get(id); if (!r) return null;
      const m = r.main ?? (r.recycling ? r.ingredients[0] : null) ?? (r.results.length ? r.results[0] : null);
      return m ? (m.type === 'fluid' ? `fluid/${m.name}` : `item/${m.name}`) : `recipe/${id}`;
    }
    case 'tech': {
      const t = M.techs.get(id); if (!t) return null;
      for (const rid of t.unlocks) { const k = iconKey('recipe', rid); if (k) return k; }
      return null;
    }
    case 'planet': return `planet/${id}`;
    case 'quality': return `quality/${id}`;
    case 'chunk': return M.items.has(id) ? `item/${id}` : `chunk/${id}`;
    default: return null;
  }
};
const wants = new Map();
const want = (key, names, max) => { if (!wants.has(key)) wants.set(key, { key: key.replace('/', '__'), names: [...new Set(names.filter(Boolean))], max }); };
for (const it of M.items.values()) want(`item/${it.id}`, [it.title], 150000);
for (const f of M.fluids.values()) want(`fluid/${f.id}`, [f.title], 150000);
for (const e of M.entities.values()) if (!e.item) want(`entity/${e.id}`, [e.title], 150000);
for (const r of M.recipes.values()) if (!r.main && !r.recycling && !r.results.length) want(`recipe/${r.id}`, [r.title], 150000);
for (const p of M.planets.values()) want(`planet/${p.id}`, [p.title], 700000);
for (const q of M.qualities) want(`quality/${q.id}`, [`Quality ${q.title}`, `Quality_${q.id}`], 100000);
let haveIcons = new Set();
if (process.env.NO_ICONS !== '1') {
  try { haveIcons = await fetchIcons([...wants.values()], ICON_DIR, log); } catch (e) { log('icon fetch failed (continuing without):', e.message); }
}
const iconFiles = new Map();
for (const w of wants.values()) if (haveIcons.has(w.key)) iconFiles.set(w.key.replace('__', '/'), path.join(ICON_DIR, `${w.key}.png`));
const iconUrl = (type, id) => { const k = iconKey(type, id); return k && iconFiles.has(k) ? `/icons/${k}.png` : null; };
const phHue = s => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
const initials = t => t.replace(/[^A-Za-z0-9 ]/g, '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '?';
function ic(type, id, cls = 'ic') {
  const u = iconUrl(type, id);
  if (u) return `<img class="${cls}" src="${u}" alt="" loading="lazy" decoding="async">`;
  const r = refOf(type, id);
  return `<span class="${cls} ph" style="--h:${phHue(id)}" aria-hidden="true">${esc(initials(r.title))}</span>`;
}

// ---------- refs & chips ----------
const URLS = { item: 'item', fluid: 'fluid', recipe: 'recipe', tech: 'tech', entity: 'entity', planet: 'planet' };
function refOf(type, id) {
  const m = { item: M.items, fluid: M.fluids, recipe: M.recipes, tech: M.techs, entity: M.entities, planet: M.planets }[type]?.get(id);
  return { title: m?.title ?? id, url: m ? `/${URLS[type]}/${id}/` : null, ok: !!m, dlc: m?.dlc };
}
const dlcBadge = o => o?.dlc ? `<span class="badge dlc" title="${esc(o.dlcLabel || 'Space Age')}">Space Age</span>` : '';
function chip(type, id, o = {}) {
  const r = refOf(type, id);
  const amt = o.amount != null ? `<span class="amt">${o.amount}×</span> ` : '';
  const extra = (o.prob != null && o.prob < 1 ? ` <small class="muted">${fmt(o.prob * 100, 3)}%</small>` : '') + (o.temp != null ? ` <small class="muted">${o.temp}°C</small>` : '');
  const inner = `${ic(type, id)}<span>${amt}${esc(r.title)}${extra}</span>`;
  return r.url ? `<a class="chip${r.dlc ? ' dlcchip' : ''}" href="${r.url}">${inner}</a>` : `<span class="chip">${inner}</span>`;
}
const chips = list => `<span class="chips">${list.join('')}</span>`;
const ingChip = i => chip(i.type, i.name, { amount: fmt(i.amount), temp: i.temperature ?? undefined });
const resChip = x => chip(x.type, x.name, { amount: x.amount != null ? fmt(x.amount) : `${fmt(x.min)}–${fmt(x.max)}`, prob: x.prob });
const recipeChip = rid => { const r = M.recipes.get(rid); const t = refOf('recipe', rid); return `<a class="chip${r?.dlc ? ' dlcchip' : ''}" href="${t.url}">${ic('recipe', rid)}<span>${esc(r.title)}${r.recycling ? '' : ''}</span></a>`; };

// ---------- layout ----------
const NAV = [['/items/', 'Items'], ['/fluids/', 'Fluids'], ['/recipes/', 'Recipes'], ['/techs/', 'Technologies'], ['/tech-tree/', 'Technology tree'], ['/machines/', 'Buildings'], ['/space/', 'Space'], ['/quality/', 'Quality'], ['/calc/', 'Calculator']];
const asset = f => {
  const src = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), f));
  fs.mkdirSync(path.join(OUT, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(OUT, 'assets', f), src);
  return `/assets/${f}?v=${crypto.createHash('sha1').update(src).digest('hex').slice(0, 8)}`;
};
const pages = [];
function page({ title, body, crumbs = [], desc = '', path: p = '/', scripts = [], noindex = false }) {
  const full = title === 'Factorio Wiki' ? title : `${title} · Factorio Wiki`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(full)}</title><meta name="description" content="${esc(desc || 'Self-hosted, ad-free Factorio reference: items, recipes, technologies, buildings and a production calculator, including Space Age.')}">
<link rel="canonical" href="${esc(SITE_URL + p)}"><meta property="og:title" content="${esc(full)}"><meta property="og:site_name" content="Factorio Wiki"><meta property="og:url" content="${esc(SITE_URL + p)}">${noindex ? '<meta name="robots" content="noindex">' : ''}
<link rel="icon" href="/favicon.png" type="image/png"><link rel="apple-touch-icon" href="/favicon.png"><link rel="stylesheet" href="${ASSET.base}"><link rel="stylesheet" href="${ASSET.css}"></head>
<body><header class="top"><a class="brand" href="/"><img src="/favicon.png" alt="" class="logo">Factorio&nbsp;Wiki</a>
<nav>${NAV.map(([h, l]) => `<a href="${h}"${p.startsWith(h) && h !== '/' ? ' class="cur"' : ''}>${l}</a>`).join('')}<a class="wikis${p === WIKIS_NAV[0] ? ' cur' : ''}" href="${WIKIS_NAV[0]}">${WIKIS_NAV[1]}</a></nav>
<div class="search"><input id="q" type="search" placeholder="Search…  ( / )" autocomplete="off" aria-label="Search"><div id="results"></div></div></header>
<main>${crumbs.length ? `<div class="crumbs">${crumbs.map(([h, l]) => h ? `<a href="${h}">${esc(l)}</a>` : `<span>${esc(l)}</span>`).join(' › ')}</div>` : ''}${body}</main>
<footer>Generated from Factorio <b>${esc(VERSION)}</b> (base + Space Age) game data · built ${new Date().toISOString().slice(0, 10)} · ${wikisFooterLink()} · icons © Wube Software via the <a href="https://wiki.factorio.com/">official wiki</a></footer>
<script src="${ASSET.app}" defer></script>${scripts.map(s => `<script src="${s}" defer></script>`).join('')}</body></html>`;
}
const ASSET = { base: asset('base.css'), css: asset('style.css'), app: asset('app.js') };
function write(rel, content, meta) {
  const p = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  if (meta) pages.push(meta);
}
function emit(urlPath, opts) { write(urlPath.replace(/^\//, '') + 'index.html', page({ ...opts, path: urlPath }), urlPath); }

const table = (heads, rows, { cls = '', id = '' } = {}) => `<div class="tw"><table class="data sortable ${cls}"${id ? ` id="${id}"` : ''}><thead><tr>${heads.map(h => { const o = typeof h === 'string' ? { t: h } : h; return `<th${o.num ? ' data-num' : ''}>${o.t}</th>`; }).join('')}</tr></thead><tbody>${rows.map(r => `<tr${r.attrs ? ' ' + r.attrs : ''}>${(r.cells ?? r).map((c, i) => { if (c && typeof c === 'object') return `<td data-v="${esc(c.v ?? '')}"${c.cls ? ` class="${c.cls}"` : ''}>${c.h}</td>`; const h = heads[i]; return `<td>${c ?? ''}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>`;
const num = (v, text) => ({ v: v ?? '', h: text ?? (v == null ? '' : esc(fmt(v))) });
const hero = (type, id, title, badges, meta, desc) => `<div class="hero"><div class="bigicon">${ic(type, id, 'big')}</div><div><h1>${esc(title)} ${badges}</h1><div class="meta">${meta}</div>${desc ? `<p class="desc">${esc(desc).replace(/\n/g, '<br>')}</p>` : ''}</div></div>`;
const stat = (rows) => `<table class="stats">${rows.filter(Boolean).map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table>`;
const section = (title, inner, open = true) => inner ? `<section><h2>${title}</h2>${inner}</section>` : '';
const more = (items, limit = 40, label = 'items') => items.length <= limit ? chips(items) : `${chips(items.slice(0, limit))}<details><summary>Show all ${items.length} ${label}</summary>${chips(items.slice(limit))}</details>`;

// ---------- shared fragments ----------
const machineChip = id => chip('entity', id);
const recipeBox = r => {
  const prods = r.results.map(resChip);
  return `<div class="rbox"><div class="rhead"><a href="/recipe/${r.id}/">${esc(r.title)}</a>${dlcBadge(r)}${r.recycling ? '<span class="badge">Recycling</span>' : ''}${r.enabled ? '' : ''}<span class="muted rmeta">${fmt(r.time)} s · ${r.categories.map(esc).join(', ')}</span></div>
<div class="rbody"><span class="chips">${r.ingredients.map(ingChip).join('')}</span><span class="arrow">→</span><span class="chips">${prods.join('')}</span></div></div>`;
};
const unlockHtml = (techs, enabled) => techs.length ? chips(techs.map(t => chip('tech', t))) + (enabled ? ' <span class="muted">(also available from the start)</span>' : '') : enabled ? '<span class="yes">Available from the start</span>' : '<span class="muted">Not unlocked by research</span>';
const recipeTable = (rids, { productOnly = false } = {}) => table(['Recipe', 'Ingredients', 'Results', { t: 'Time', num: 1 }, 'Made in'],
  rids.map(id => M.recipes.get(id)).map(r => [`<a href="/recipe/${r.id}/">${esc(r.title)}</a>${dlcBadge(r)}`, chips(r.ingredients.map(ingChip)), chips(r.results.map(resChip)), num(r.time), r.machines.slice(0, 4).map(m => esc(M.entities.get(m)?.title ?? m)).join(', ') + (r.machines.length > 4 ? '…' : '')]), { cls: 'compact' });

// ---------- items ----------
function groupedTiles(entries, typeOf) {
  const byGroup = new Map();
  for (const x of entries) {
    const sg = x.subgroup, g = M.subgroupGroup.get(sg) ?? 'other';
    if (!byGroup.has(g)) byGroup.set(g, new Map());
    const m = byGroup.get(g); if (!m.has(sg)) m.set(sg, []); m.get(sg).push(x);
  }
  const groups = [...byGroup.keys()].sort((a, b) => (M.groups.get(a)?.order ?? 'zz').localeCompare(M.groups.get(b)?.order ?? 'zz'));
  return groups.map(g => {
    const gi = M.groups.get(g);
    const subs = [...byGroup.get(g)].sort((a, b) => ((gi?.subgroups.find(s => s.id === a[0])?.order) ?? 'zz').localeCompare((gi?.subgroups.find(s => s.id === b[0])?.order) ?? 'zz'));
    return `<section><h2 id="${g}">${esc(gi?.title ?? g)}</h2>${subs.map(([sg, list]) => `<div class="grid">${list.sort((a, b) => a.order.localeCompare(b.order) || a.title.localeCompare(b.title)).map(x => `<a class="tile${x.dlc ? ' dlcchip' : ''}" href="/${typeOf}/${x.id}/" title="${esc(x.title)}${x.dlc ? ' (Space Age)' : ''}">${ic(typeOf, x.id, 'tilei')}<span>${esc(x.title)}</span></a>`).join('')}</div>`).join('')}</section>`;
  }).join('');
}
emit('/items/', { title: 'Items', crumbs: [['/', 'Home'], [null, 'Items']], desc: 'All Factorio items grouped by category.',
  body: `<h1>Items</h1><p class="muted">${M.items.size} items. <span class="badge dlc">Space Age</span> marks content that needs the Space Age expansion (including its quality, elevated rails and recycler features).</p>${groupedTiles([...M.items.values()], 'item')}` });
emit('/fluids/', { title: 'Fluids', crumbs: [['/', 'Home'], [null, 'Fluids']], desc: 'All Factorio fluids.',
  body: `<h1>Fluids</h1>${table(['Fluid', { t: 'Default temp (°C)', num: 1 }, { t: 'Max temp (°C)', num: 1 }, { t: 'Fuel value', num: 1 }, 'Made by'],
    [...M.fluids.values()].sort((a, b) => a.order.localeCompare(b.order)).map(f => [`<a href="/fluid/${f.id}/">${ic('fluid', f.id)} ${esc(f.title)}</a>${dlcBadge(f)}`, num(f.defaultTemp), num(f.maxTemp), f.fuel ? { v: f.fuel, h: fmtSI(f.fuel, 'J') } : num(null), f.recipes.length ? `${f.recipes.length} recipe${f.recipes.length > 1 ? 's' : ''}` : '<span class="muted">—</span>']))}` });

const fuelUsers = cat => [...M.entities.values()].filter(e => e.f.fuelCats?.includes(cat));
const miningSourceHtml = s => {
  if (s.via === 'mining') return `Mined from ${chip('entity', s.entity)}${s.fluid ? ' <small class="muted">(needs a fluid)</small>' : ''}`;
  if (s.via === 'spoil') return `Spoilage of ${chip('item', s.item)}`;
  if (s.via === 'burnt') return `Left over after burning ${chip('item', s.item)}`;
  if (s.via === 'launch') return `Rocket launch product of ${chip('item', s.item)}`;
  if (s.via === 'harvest') return `Harvested from ${chip('item', s.item)}`;
  return '';
};
for (const it of M.items.values()) {
  const rs = it.recipes.map(id => M.recipes.get(id));
  const made = rs.filter(r => !r.recycling), recy = rs.filter(r => r.recycling);
  const usedBy = it.usedIn.map(id => M.recipes.get(id));
  const usedNormal = usedBy.filter(r => !r.recycling && !r.hidden);
  const buildOf = [...new Set(usedNormal.flatMap(r => r.results.map(x => x.type === 'item' ? M.items.get(x.name) : null)).filter(x => x?.place))].map(x => x.id);
  const recycleRecipe = M.recipes.get(`${it.id}-recycling`);
  const ammo = M.ammo.find(a => a.item.id === it.id);
  const turrets = ammo ? [...M.entities.values()].filter(e => e.ammo?.some(a => a.item.id === it.id)) : [];
  const labs = it.type === 'item' ? [...M.kinds.get('labs').entities].filter(l => l.proto.inputs?.includes(it.id)) : [];
  const researchUse = M.techs && [...M.techs.values()].filter(t => t.ingredients.some(i => i.name === it.id));
  const ent = it.place ? M.entities.get(it.place) : null;
  const mod = M.modules.find(m => m.item.id === it.id);
  const rows = [
    ['Type', esc(it.type)], ['Stack size', fmt(it.stack)], it.weight ? ['Weight', `${fmt(it.weight)}`] : null,
    it.fuel ? ['Fuel value', `${fmtSI(it.fuel.value, 'J')} (${esc(it.fuel.categories.join(', '))})`] : null,
    it.fuel?.accel ? ['Vehicle fuel effect', `acceleration ×${fmt(it.fuel.accel)}, top speed ×${fmt(it.fuel.top)}`] : null,
    it.spoilTicks ? ['Spoils after', `${fmtTime(it.spoilTicks / 60)}${it.spoilResult ? ` into ${chip('item', it.spoilResult)}` : ''}`] : null,
    it.burnt ? ['Burnt result', chip('item', it.burnt)] : null,
    ent ? ['Places', `<a href="/entity/${ent.id}/">${esc(ent.title)}</a>`] : null,
    mod ? ['Module', `${esc(mod.category)}, tier ${mod.tier}: ${Object.entries(mod.effect).map(([k, v]) => `${esc(k)} ${v > 0 ? '+' : ''}${fmt(v * 100)}%`).join(', ')}`] : null,
    ammo ? ['Ammo', `${esc(ammo.category)}, ${ammo.magazine} per ${ammo.magazine > 1 ? 'magazine' : 'item'}${ammo.perShot ? `, ${fmt(ammo.perShot)} damage per shot (${Object.entries(ammo.byType).map(([k, v]) => `${fmt(v)} ${esc(k)}`).join(' + ')})` : ''}`] : null,
  ];
  const body = hero('item', it.id, it.title, dlcBadge(it), `Item${it.dlc ? ` · ${esc(it.dlcLabel)}` : ''}`, it.desc)
    + stat(rows)
    + section('Crafting', made.length ? made.map(recipeBox).join('') : '<p class="muted">Not craftable.</p>')
    + section('Unlocked by', unlockHtml(it.unlockedBy, it.startsEnabled))
    + section('Other sources', it.sources.length ? `<ul>${it.sources.map(s => `<li>${miningSourceHtml(s)}</li>`).join('')}</ul>` : '')
    + section(`Used as an ingredient (${usedNormal.length})`, usedNormal.length ? more(usedNormal.map(r => recipeChip(r.id)), 36, 'recipes') : '')
    + section('Used to build', buildOf.length ? more(buildOf.map(id => chip('item', id)), 36) : '')
    + section('Fuel for', it.fuel ? more(fuelUsers(it.fuel.category ?? it.fuel.categories[0]).map(e => chip('entity', e.id)), 30) : '')
    + section('Ammo for', turrets.length ? chips(turrets.map(e => chip('entity', e.id))) : '')
    + section('Lab input', labs.length ? chips(labs.map(l => chip('entity', l.id))) : '')
    + section('Researched with this', researchUse.length ? `<p>Used by ${researchUse.length} technologies. <a href="/techs/?pack=${it.id}">See the list</a></p>` : '')
    + section('Recycling', recycleRecipe ? recipeBox(recycleRecipe) : '')
    + (it.launch.length ? section('Rocket launch products', chips(it.launch.map(resChip))) : '')
    + `<p class="calclinks"><a class="calcchip" href="/calc/#item=${it.id}&rate=60">${ic('item', it.id)} Open in the calculator</a></p>`;
  emit(`/item/${it.id}/`, { title: it.title, desc: it.desc || `${it.title}: recipes, uses and stats.`, crumbs: [['/', 'Home'], ['/items/', 'Items'], [null, it.title]], body });
}
for (const f of M.fluids.values()) {
  const made = f.recipes.map(id => M.recipes.get(id)).filter(r => !r.recycling), used = f.usedIn.map(id => M.recipes.get(id)).filter(r => !r.recycling && !r.hidden);
  const body = hero('fluid', f.id, f.title, dlcBadge(f), `Fluid${f.dlc ? ` · ${esc(f.dlcLabel)}` : ''}`, f.desc)
    + stat([['Default temperature', `${fmt(f.defaultTemp)} °C`], f.maxTemp ? ['Maximum temperature', `${fmt(f.maxTemp)} °C`] : null, f.heatCap ? ['Heat capacity', `${fmtSI(f.heatCap, 'J')} /°C`] : null, f.fuel ? ['Fuel value', `${fmtSI(f.fuel, 'J')} per unit`] : null])
    + section('Produced by', made.length ? made.map(recipeBox).join('') : '')
    + section('Other sources', f.sources.length ? `<ul>${f.sources.map(s => `<li>${miningSourceHtml(s)}</li>`).join('')}</ul>` : '')
    + section('Unlocked by', f.recipes.length ? unlockHtml(f.unlockedBy, made.some(r => r.enabled)) : '')
    + section(`Used in (${used.length})`, used.length ? more(used.map(r => recipeChip(r.id)), 40, 'recipes') : '')
    + `<p class="calclinks"><a class="calcchip" href="/calc/#item=fluid:${f.id}&rate=600">${ic('fluid', f.id)} Open in the calculator</a></p>`;
  emit(`/fluid/${f.id}/`, { title: f.title, desc: f.desc || `${f.title}: sources and uses.`, crumbs: [['/', 'Home'], ['/fluids/', 'Fluids'], [null, f.title]], body });
}

// ---------- recipes ----------
const visibleRecipes = [...M.recipes.values()].filter(r => !r.hidden && !r.recycling && (r.results.length || r.ingredients.length));
const recipeRows = list => list.sort((a, b) => a.title.localeCompare(b.title)).map(r => ({
  attrs: `data-cat="${esc(r.categories.join(' '))}" data-dlc="${r.dlc ? 1 : 0}"`,
  cells: [`<a href="/recipe/${r.id}/">${ic('recipe', r.id)} ${esc(r.title)}</a>${dlcBadge(r)}`, chips(r.ingredients.map(ingChip)), chips(r.results.map(resChip)), num(r.time), esc(r.categories.join(', ')), r.machines.map(m => esc(M.entities.get(m)?.title ?? m)).join(', ')],
}));
const allCats = [...new Set(visibleRecipes.flatMap(r => r.categories))].sort();
const recipeHeads = ['Recipe', 'Ingredients', 'Results', { t: 'Time (s)', num: 1 }, 'Categories', 'Made in'];
emit('/recipes/', { title: 'Recipes', crumbs: [['/', 'Home'], [null, 'Recipes']], desc: 'Every craftable Factorio recipe with ingredients, results, time and crafting machines.',
  body: `<h1>Recipes</h1><p class="muted">${visibleRecipes.length} recipes. <a href="/recipes/recycling/">Recycling recipes</a> (${[...M.recipes.values()].filter(r => r.recycling).length}) are listed separately. <a href="/categories/">Crafting categories</a>.</p>
<div class="filter" data-filter="table#rt"><input id="rfilter" type="search" placeholder="Filter this table…" aria-label="Filter recipes"> <button data-dlc="all" class="on">All</button><button data-dlc="0">Base only</button><button data-dlc="1">Space Age</button></div>
${table(recipeHeads, recipeRows(visibleRecipes), { id: 'rt' })}` });
emit('/recipes/recycling/', { title: 'Recycling recipes', crumbs: [['/', 'Home'], ['/recipes/', 'Recipes'], [null, 'Recycling']], desc: 'Recycler recipes (Space Age).',
  body: `<h1>Recycling recipes ${'<span class="badge dlc">Space Age</span>'}</h1><p class="muted">The recycler returns 25% of the ingredients of the recipe it is given.</p><div class="filter" data-filter="table#rt"><input id="rfilter" type="search" placeholder="Filter this table…" aria-label="Filter recipes"></div>${table(recipeHeads, recipeRows([...M.recipes.values()].filter(r => r.recycling)), { id: 'rt' })}` });
emit('/categories/', { title: 'Crafting categories', crumbs: [['/', 'Home'], ['/recipes/', 'Recipes'], [null, 'Categories']], desc: 'Which machines craft which recipe categories.',
  body: `<h1>Crafting categories</h1><p class="muted">A machine can craft a recipe when it supports at least one of the recipe's categories.</p>${table(['Category', { t: 'Recipes', num: 1 }, 'Machines'],
    [...M.categories.values()].filter(c => c.recipes.length).sort((a, b) => a.id.localeCompare(b.id)).map(c => [esc(c.id), num(c.recipes.length), c.machines.size ? chips([...c.machines].map(m => chip('entity', m))) : '<span class="muted">hand only / none</span>']))}` });
for (const r of M.recipes.values()) {
  if (r.hidden && !r.recycling) continue;
  const main = r.main ?? r.results[0];
  const prodAmount = main ? main.expected : 0;
  const machineRows = r.machines.map(id => { const e = M.entities.get(id); if (!e?.f.craftSpeed) return null; const per = r.time / e.f.craftSpeed; return [chip('entity', id), num(e.f.craftSpeed), num(per, `${esc(fmt(per))} s`), num(prodAmount ? prodAmount / per * 60 : null), num(e.f.power ?? null, e.f.power ? fmtSI(e.f.power, 'W') : '')]; }).filter(Boolean);
  const body = hero('recipe', r.id, r.title, dlcBadge(r) + (r.recycling ? '<span class="badge">Recycling</span>' : ''), `Recipe · ${r.categories.map(esc).join(', ')}`, r.desc)
    + stat([['Ingredients', chips(r.ingredients.map(ingChip)) || '—'], ['Results', chips(r.results.map(resChip)) || '—'], ['Crafting time', `${fmt(r.time)} s`],
      ['Productivity', r.allowProd ? `Allowed (up to +${fmt(r.maxProd * 100)}%)` : 'Not allowed'], ['Quality', r.allowQuality ? 'Allowed' : 'Not allowed'],
      ['Enabled at start', r.enabled ? '<span class="yes">Yes</span>' : 'No — needs research'], r.surface?.length ? ['Surface conditions', r.surface.map(c => `${esc(c.property)} ${c.min != null ? `≥ ${fmt(c.min)}` : ''}${c.max != null ? ` ≤ ${fmt(c.max)}` : ''}`).join('; ')] : null])
    + section('Unlocked by', unlockHtml(r.unlockedBy, r.enabled))
    + section('Crafted in', machineRows.length ? table(['Machine', { t: 'Speed', num: 1 }, { t: 'Seconds / craft', num: 1 }, { t: `${esc(main ? refOf(main.type, main.name).title : 'Output')} / min`, num: 1 }, { t: 'Power', num: 1 }], machineRows) : '<p class="muted">No machine crafts this (hand-crafting only).</p>')
    + (main ? `<p class="calclinks"><a class="calcchip" href="/calc/#item=${main.type === 'fluid' ? 'fluid:' : ''}${main.name}&rate=60&recipe=${r.id}">${ic('recipe', r.id)} Open in the calculator</a></p>` : '');
  emit(`/recipe/${r.id}/`, { title: r.title + (r.recycling ? '' : ' (recipe)'), desc: `${r.title}: ${r.ingredients.map(i => `${fmt(i.amount)}× ${refOf(i.type, i.name).title}`).join(', ')} → ${r.results.map(x => refOf(x.type, x.name).title).join(', ')}`, crumbs: [['/', 'Home'], ['/recipes/', 'Recipes'], [null, r.title]], body, noindex: r.recycling });
}

// ---------- technologies ----------
const packChips = ings => chips(ings.map(i => chip('item', i.name, { amount: fmt(i.amount) })));
function effectHtml(e) {
  if (e.type === 'unlock-recipe') return `Unlocks recipe ${recipeChip(e.recipe)}`;
  if (e.type === 'unlock-space-location') return `Unlocks ${chip('planet', e.space_location)}`;
  if (e.type === 'unlock-quality') return `Unlocks quality ${esc(M.qualities.find(q => q.id === e.quality)?.title ?? e.quality)}`;
  if (e.type === 'give-item') return `Gives ${chip('item', e.item, { amount: e.count ?? 1 })}`;
  if (e.type === 'nothing') return esc(resolveLocalised(e.effect_description, L) ?? 'Nothing (marker)');
  if (e.type === 'change-recipe-productivity') return `${chip('recipe', e.recipe)} productivity ${e.change > 0 ? '+' : ''}${fmt(e.change * 100)}%`;
  const v = e.modifier, pct = typeof v === 'number' && (!Number.isInteger(v) || Math.abs(v) < 1);
  const shown = typeof v === 'boolean' ? '' : pct ? `${v > 0 ? '' : ''}${fmt(v * 100)}%` : fmt(v);
  const keys = [e.ammo_category && `${e.type}-${e.ammo_category}`, e.turret_id && `${e.type}-${e.turret_id}`, e.type].filter(Boolean);
  for (const k of keys) { const t = L.get('modifier-description', k); if (t != null) return esc(cleanText(t, L, [shown])); }
  return esc(`${e.type.replace(/-/g, ' ')}${e.ammo_category ? ` (${e.ammo_category})` : ''}${shown ? `: ${shown}` : ''}`);
}
const triggerHtml = t => {
  if (!t) return '';
  const what = t.item ? chip('item', t.item.name ?? t.item) : t.entity ? chip('entity', t.entity.name ?? t.entity) : t.fluid ? chip('fluid', t.fluid) : '';
  return `${esc(t.type.replace(/-/g, ' '))} ${what}${t.count > 1 ? ` × ${t.count}` : ''}`;
};
const techCostText = t => t.trigger ? 'Trigger' : t.formula && !/^\d+$/.test(t.formula) ? `${fmt(t.count)} (level ${t.level}; ${esc(t.formula)})` : fmt(t.count);
const techsSorted = [...M.techs.values()].sort((a, b) => a.depth - b.depth || a.order.localeCompare(b.order));
emit('/techs/', { title: 'Technologies', crumbs: [['/', 'Home'], [null, 'Technologies']], desc: 'All Factorio technologies with costs, prerequisites and unlocks.',
  body: `<h1>Technologies</h1><p class="muted">${M.techs.size} technologies. See the <a href="/tech-tree/">technology tree</a> for prerequisites at a glance.</p>
<div class="filter" data-filter="table#tt"><input id="rfilter" type="search" placeholder="Filter this table…" aria-label="Filter technologies"> <button data-dlc="all" class="on">All</button><button data-dlc="0">Base only</button><button data-dlc="1">Space Age</button></div>
${table(['Technology', { t: 'Cost (units)', num: 1 }, { t: 'Time / unit', num: 1 }, 'Science packs', { t: 'Depth', num: 1 }, 'Unlocks'], techsSorted.map(t => ({
    attrs: `data-dlc="${t.dlc ? 1 : 0}" data-packs="${esc(t.ingredients.map(i => i.name).join(' '))}"`,
    cells: [`<a href="/tech/${t.id}/">${ic('tech', t.id)} ${esc(t.title)}</a>${dlcBadge(t)}`, t.trigger ? { v: 0, h: '<span class="muted">trigger</span>' } : num(t.count, techCostText(t)), num(t.time), packChips(t.ingredients), num(t.depth), more(t.unlocks.map(recipeChip), 3, '')],
  })), { id: 'tt' })}` });

for (const t of M.techs.values()) {
  const cost = t.trigger || t.count == null ? null : techCost(t);
  const levels = t.formula && t.maxLevel !== undefined && !/^\d+$/.test(t.formula) ? (() => { const hi = t.maxLevel === 'infinite' ? t.level + 4 : Math.min(+t.maxLevel, t.level + 9); const out = []; for (let l = t.level; l <= hi; l++) out.push([l, evalFormula(t.formula, l)]); return out; })() : [];
  const body = hero('tech', t.id, t.title, dlcBadge(t), `Technology${t.maxLevel === 'infinite' ? ' · infinite' : ''}${t.dlc ? ` · ${esc(t.dlcLabel)}` : ''}`, t.desc)
    + stat([
      t.trigger ? ['Research trigger', triggerHtml(t.trigger)] : ['Cost', `${techCostText(t)} units × ${fmt(t.time)} s`],
      t.ingredients.length ? ['Science packs per unit', packChips(t.ingredients)] : null,
      cost ? ['Total science packs', packChips(cost.total.map(x => ({ name: x.name, amount: x.amount })))] : null,
      cost ? ['Total lab-time (one lab, speed 1)', fmtTime(cost.seconds)] : null,
      ['Prerequisites', t.prerequisites.length ? chips(t.prerequisites.map(p => chip('tech', p))) : '<span class="muted">None</span>'],
      ['Required for', t.dependents.length ? chips(t.dependents.map(p => chip('tech', p))) : '<span class="muted">Nothing</span>'],
    ])
    + section('Effects', t.effects.length ? `<ul class="effects">${t.effects.map(e => `<li>${effectHtml(e)}</li>`).join('')}</ul>` : '')
    + section('Cost by level', levels.length > 1 ? table([{ t: 'Level', num: 1 }, { t: 'Units', num: 1 }], levels.map(([l, c]) => [num(l), num(c, esc(fmt(c)))])) : '')
    + section('Unlocked recipes', t.unlocks.length ? table(['Recipe', 'Ingredients', 'Results'], t.unlocks.map(id => M.recipes.get(id)).map(r => [`<a href="/recipe/${r.id}/">${esc(r.title)}</a>`, chips(r.ingredients.map(ingChip)), chips(r.results.map(resChip))]), { cls: 'compact' }) : '');
  emit(`/tech/${t.id}/`, { title: t.title, desc: t.desc || `${t.title}: research cost, prerequisites and unlocks.`, crumbs: [['/', 'Home'], ['/techs/', 'Technologies'], [null, t.title]], body });
}

// tech tree: columns by depth, rows ordered by barycentre of prerequisites
{
  const byDepth = new Map();
  for (const t of techsSorted) { if (!byDepth.has(t.depth)) byDepth.set(t.depth, []); byDepth.get(t.depth).push(t); }
  const pos = new Map();
  const NW = 168, NH = 34, GX = 56, GY = 10;
  let maxY = 0;
  for (const d of [...byDepth.keys()].sort((a, b) => a - b)) {
    const col = byDepth.get(d);
    const bary = t => t.prerequisites.length ? t.prerequisites.reduce((s, p) => s + (pos.get(p)?.y ?? 0), 0) / t.prerequisites.length : 0;
    col.sort((a, b) => bary(a) - bary(b) || a.order.localeCompare(b.order));
    let y = 0;
    for (const t of col) { const want = Math.max(y, bary(t) - 0); const yy = d === 0 ? y : Math.max(y, want); pos.set(t.id, { x: d * (NW + GX), y: yy }); y = yy + NH + GY; }
    maxY = Math.max(maxY, y);
  }
  const anc = new Map();
  const ancestors = id => { if (anc.has(id)) return anc.get(id); const s = new Set(); anc.set(id, s); for (const p of M.techs.get(id).prerequisites) { s.add(p); for (const a of ancestors(p)) s.add(a); } return s; };
  const maxD = Math.max(...byDepth.keys());
  const W = (maxD + 1) * (NW + GX), H = maxY;
  const edges = [];
  for (const t of techsSorted) for (const p of t.prerequisites) { const a = pos.get(p), b = pos.get(t.id); const x1 = a.x + NW, y1 = a.y + NH / 2, x2 = b.x, y2 = b.y + NH / 2, mx = (x1 + x2) / 2; edges.push(`<path data-a="${p}" data-b="${t.id}" d="M${x1} ${y1}C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}"/>`); }
  const nodes = techsSorted.map(t => { const p = pos.get(t.id); return `<a class="tn${t.dlc ? ' dlc' : ''}" href="/tech/${t.id}/" style="left:${p.x}px;top:${p.y}px;width:${NW}px;height:${NH}px" data-id="${t.id}" data-pre="${[...ancestors(t.id)].join(' ')}" title="${esc(t.title)}">${ic('tech', t.id)}<span>${esc(t.title)}</span></a>`; }).join('');
  emit('/tech-tree/', { title: 'Technology tree', crumbs: [['/', 'Home'], ['/techs/', 'Technologies'], [null, 'Technology tree']], desc: 'Interactive Factorio technology tree.',
    body: `<h1>Technology tree</h1><p class="muted">Columns are prerequisite depth. Hover a technology to highlight everything it needs; Space Age technologies have a purple edge.</p><div class="tree-wrap"><div class="tree" style="width:${W}px;height:${H}px"><svg width="${W}" height="${H}" class="tedges">${edges.join('')}</svg>${nodes}</div></div>` });
}

// ---------- buildings ----------
const itemRecipes = e => e.item ? M.items.get(e.item)?.recipes.map(id => M.recipes.get(id)).filter(r => !r.recycling) ?? [] : [];
const costChips = e => { const r = itemRecipes(e)[0]; return r ? chips(r.ingredients.map(ingChip)) : ''; };
const resTable = e => {
  const rs = e.proto.resistances; if (!rs?.length) return '';
  return table(['Damage type', { t: 'Flat', num: 1 }, { t: 'Percent', num: 1 }], rs.map(r => [esc(L.get('damage-type-name', r.type) ?? r.type), num(r.decrease ?? 0), num(r.percent ?? 0, `${fmt(r.percent ?? 0)}%`)]));
};
const FKIND = k => FIELDS[k][1];
const ammoRows = (e) => e.ammo?.length ? table(['Ammo', { t: 'Damage / shot', num: 1 }, 'Damage types', { t: 'Shots / s', num: 1 }, { t: 'Base DPS', num: 1 }, { t: 'Per item', num: 1 }], e.ammo.filter(a => a.perShot > 0).map(a => {
  const dps = a.perShot * (e.f.shots ?? 0) * (e.f.dmgMod ?? 1);
  return [chip('item', a.item.id), num(a.perShot), Object.entries(a.byType).map(([k, v]) => `${fmt(v)} ${esc(k)}`).join(' + '), num(e.f.shots ?? null), num(dps || null), num(a.perItem)];
})) + '<p class="muted">Base values only: no damage or fire-rate research, no turret damage bonuses, area-of-effect and secondary effects not counted.</p>' : '';
const miningTable = e => {
  const cats = e.f.resCats; if (!cats) return '';
  const res = M.kinds.get('resources').entities.filter(r => cats.includes(r.f.resCat) && r.proto.minable && !r.proto.minable.required_fluid_unused);
  if (!res.length) return '';
  return table(['Resource', { t: 'Mining time', num: 1 }, { t: 'Output / s', num: 1 }, { t: 'Output / min', num: 1 }], res.map(r => { const rate = e.f.miningSpeed / (r.f.miningTime || 1); return [chip('entity', r.id), num(r.f.miningTime), num(rate), num(rate * 60)]; }))
    + `<p class="muted">Base rate with no modules or mining productivity research. Drain on the deposit: ${fmt(e.f.drainPct ?? 100)}% per mined unit.</p>`;
};
function entityBody(e) {
  const f = e.f;
  const rows = Object.keys(FIELDS).filter(k => f[k] != null && !['minable', 'resistances_n'].includes(k)).map(k => [FIELDS[k][0], esc(fmtField(FKIND(k), f[k]))]);
  const item = e.item ? M.items.get(e.item) : null;
  const surf = e.proto.surface_conditions;
  const recipes = e.f.cats ? visibleRecipes.concat(e.f.cats.includes('recycling') ? [...M.recipes.values()].filter(r => r.recycling) : []).filter(r => r.machines.includes(e.id)) : [];
  const resultIn = e.type === 'resource' ? [...M.planets.values()].filter(p => p.resources.includes(e.id)) : [];
  const mined = e.type === 'resource' ? (e.proto.minable?.results ?? (e.proto.minable?.result ? [{ type: 'item', name: e.proto.minable.result }] : [])) : [];
  const drills = e.type === 'resource' ? M.kinds.get('mining-drills').entities.filter(d => d.f.resCats?.includes(e.f.resCat)) : [];
  const ap = e.proto.attack_parameters;
  const spawns = e.type === 'unit-spawner' ? (e.proto.result_units ?? []).map(u => Array.isArray(u) ? u[0] : u.unit).filter(Boolean) : [];
  return hero(item ? 'item' : 'entity', item ? item.id : e.id, e.title, dlcBadge(e), `${esc(M.kinds.get(e.kindSlug).title)} · ${esc(e.type)}${e.dlc ? ` · ${esc(e.dlcLabel)}` : ''}`, e.desc)
    + stat([...rows, item ? ['Item', `<a href="/item/${item.id}/">${esc(item.title)}</a> (stack ${item.stack})`] : null, e.item && costChips(e) ? ['Cost', costChips(e)] : null, f.minable && e.type !== 'resource' ? ['Mining time', `${fmt(f.minable)} s`] : null,
      surf?.length ? ['Surface conditions', surf.map(c => `${esc(M.L.get('surface-property-name', c.property) ?? c.property)}${c.min != null ? ` ≥ ${fmt(c.min)}` : ''}${c.max != null ? ` ≤ ${fmt(c.max)}` : ''}`).join('; ')] : null,
      mined.length ? ['Yields', chips(mined.map(r => chip(r.type ?? 'item', r.name)))] : null, e.type === 'resource' && e.proto.minable?.required_fluid ? ['Needs fluid', `${chip('fluid', e.proto.minable.required_fluid)} (${fmt(e.proto.minable.fluid_amount)} per unit)`] : null,
      spawns.length ? ['Spawns', chips(spawns.map(u => chip('entity', u)))] : null,
      e.proto.inputs ? ['Accepts science packs', chips(e.proto.inputs.map(n => chip('item', n)))] : null,
      resultIn.length ? ['Found on', chips(resultIn.map(p => chip('planet', p.id)))] : null])
    + section('Resistances', resTable(e))
    + section('Ammo', ammoRows(e))
    + section('Mining output', miningTable(e))
    + section('Drills that can mine this', drills.length ? chips(drills.map(d => chip('entity', d.id))) : '')
    + section(`Recipes (${recipes.length})`, recipes.length ? `<p class="muted">Everything this machine can craft; see each recipe for timing.</p>${more(recipes.map(r => recipeChip(r.id)), 30, 'recipes')}` : '')
    + (item ? section('Crafting', itemRecipes(e).map(recipeBox).join('')) + section('Unlocked by', unlockHtml(item.unlockedBy, item.startsEnabled)) : '')
    + (item?.fuel ? '' : '')
    + (e.f.fuelCats ? section('Accepted fuels', more(e.f.fuelCats.flatMap(c => M.fuelCats?.get(c) ?? []).map(id => chip('item', id)), 30, 'fuels')) : '')
    + (item ? `<p class="calclinks"><a class="calcchip" href="/calc/#item=${item.id}&rate=1">${ic('item', item.id)} Calculate what it costs to build</a></p>` : '');
}
for (const e of M.entities.values()) {
  const k = M.kinds.get(e.kindSlug);
  emit(`/entity/${e.id}/`, { title: e.title, desc: e.desc || `${e.title}: stats and recipe.`, crumbs: [['/', 'Home'], ['/machines/', 'Buildings'], [`/machines/${k.slug}/`, k.title], [null, e.title]], body: entityBody(e) });
}
const kindTable = k => {
  const cols = (KIND_COLS[k.slug] ?? []).filter(c => k.entities.some(e => e.f[c] != null));
  const heads = ['Name', ...cols.map(c => ({ t: esc(FIELDS[c][0]), num: !['list', 'str'].includes(FKIND(c)) ? 1 : 0 })), ...(k.placeable === false ? [] : ['Cost'])];
  return table(heads, k.entities.map(e => ({ attrs: `data-dlc="${e.dlc ? 1 : 0}"`, cells: [`<a href="/entity/${e.id}/">${ic('entity', e.id)} ${esc(e.title)}</a>${dlcBadge(e)}`, ...cols.map(c => { const v = e.f[c]; const kk = FKIND(c); return ['list', 'str'].includes(kk) ? esc(fmtField(kk, v)) : num(sortValue(v), esc(fmtField(kk, v))); }), ...(k.placeable === false ? [] : [costChips(e)])] })));
};
const ammoPage = () => table(['Ammo', 'Category', { t: 'Per magazine', num: 1 }, { t: 'Damage / shot', num: 1 }, { t: 'Damage / item', num: 1 }, 'Damage types', 'Used by'], M.ammo.map(a => ({ attrs: `data-dlc="${a.item.dlc ? 1 : 0}"`, cells: [chip('item', a.item.id), esc(a.category), num(a.magazine), num(a.perShot || null), num(a.perItem || null), Object.entries(a.byType).map(([k, v]) => `${fmt(v)} ${esc(k)}`).join(' + ') || '<span class="muted">complex</span>', chips([...M.entities.values()].filter(e => e.ammo?.some(x => x.item.id === a.item.id)).map(e => chip('entity', e.id)))] })));
const EFFECTS = ['speed', 'consumption', 'productivity', 'pollution', 'quality'];
const modulePage = () => table(['Module', 'Category', { t: 'Tier', num: 1 }, ...EFFECTS.map(x => ({ t: x[0].toUpperCase() + x.slice(1), num: 1 })), 'Cost'], M.modules.map(m => ({ attrs: `data-dlc="${m.item.dlc ? 1 : 0}"`, cells: [chip('item', m.item.id), esc(m.category), num(m.tier), ...EFFECTS.map(x => m.effect[x] != null ? num(m.effect[x], `${m.effect[x] > 0 ? '+' : ''}${fmt(m.effect[x] * 100)}%`) : num(null)), chips((M.recipes.get(m.item.id)?.ingredients ?? []).map(ingChip))] })));
const kindList = [...M.kinds.values()].filter(k => k.entities.length);
for (const k of kindList) {
  emit(`/machines/${k.slug}/`, { title: k.title, desc: k.blurb, crumbs: [['/', 'Home'], ['/machines/', 'Buildings'], [null, k.title]],
    body: `<h1>${esc(k.title)}</h1><p class="muted">${esc(k.blurb)} Click a column to sort.</p>${kindTable(k)}${k.slug === 'turrets' ? `<h2>Ammo</h2><p><a href="/ammo/">All ammunition</a></p>` : ''}` });
}
emit(WIKIS_NAV[0], { title: 'Wikis', crumbs: [['/', 'Home'], [null, 'Wikis']], desc: 'The other self-hosted game wikis.', body: wikisBody('factorio') });
emit('/ammo/', { title: 'Ammunition', crumbs: [['/', 'Home'], ['/machines/', 'Buildings'], [null, 'Ammunition']], desc: 'Factorio ammo damage comparison.', body: `<h1>Ammunition</h1><p class="muted">Direct damage extracted from the prototype data (projectile and stream damage included; secondary and area effects are not).</p>${ammoPage()}` });
emit('/modules/', { title: 'Modules', crumbs: [['/', 'Home'], ['/machines/', 'Buildings'], [null, 'Modules']], desc: 'Factorio module effects by tier.', body: `<h1>Modules</h1><p class="muted">Effects per module. Beacons transmit only speed, consumption and pollution effects.</p>${modulePage()}` });
emit('/machines/', { title: 'Buildings', crumbs: [['/', 'Home'], [null, 'Buildings']], desc: 'Factorio buildings grouped by kind with sortable comparison tables.',
  body: `<h1>Buildings</h1><ul class="cards">${kindList.map(k => `<li><a href="/machines/${k.slug}/">${ic('entity', k.entities[0].id, 'cardic')}<div><b>${esc(k.title)}</b><br><small class="muted">${esc(k.blurb)}</small></div><span>${k.entities.length}</span></a></li>`).join('')}
<li><a href="/modules/">${ic('item', 'speed-module-3', 'cardic')}<div><b>Modules</b><br><small class="muted">Speed, productivity, efficiency, quality.</small></div><span>${M.modules.length}</span></a></li>
<li><a href="/ammo/">${ic('item', 'piercing-rounds-magazine', 'cardic')}<div><b>Ammunition</b><br><small class="muted">Damage per shot and per item.</small></div><span>${M.ammo.length}</span></a></li></ul>` });

// ---------- space ----------
const satisfies = (conds, props) => !conds?.length || conds.every(c => { const v = props[c.property]; return v != null && (c.min == null || v >= c.min) && (c.max == null || v <= c.max); });
const propName = id => cleanText(L.get('surface-property-name', id) ?? id.replace(/-/g, ' '), L);
const planets = [...M.planets.values()].sort((a, b) => (a.proto.distance ?? 0) - (b.proto.distance ?? 0));
for (const p of planets) {
  const conns = M.connections.filter(c => c.from === p.id || c.to === p.id);
  const badEnt = [...M.entities.values()].filter(e => e.item && e.proto.surface_conditions?.length && !satisfies(e.proto.surface_conditions, p.props));
  const badRec = visibleRecipes.filter(r => r.surface?.length && !satisfies(r.surface, p.props));
  const goodRec = visibleRecipes.filter(r => r.surface?.length && satisfies(r.surface, p.props));
  const body = hero('planet', p.id, p.title, dlcBadge(p), p.type === 'planet' ? 'Planet' : 'Space location', p.desc)
    + stat([['Orbit distance', fmt(p.proto.distance)], ['Gravity pull', fmt(p.proto.gravity_pull)]])
    + section('Surface properties', p.type === 'planet' ? table(['Property', { t: 'Value', num: 1 }], Object.entries(p.props).map(([k, v]) => [esc(propName(k)), num(v)])) : '')
    + section('Resources', p.resources.length ? chips(p.resources.filter(r => M.entities.has(r)).map(r => chip('entity', r))) : '')
    + section('Space connections', conns.length ? table(['Route', { t: 'Length', num: 1 }], conns.map(c => [`<a href="/space/#${c.id}">${esc(c.title)}</a>`, num(c.length)])) : '')
    + section(`Buildings that cannot be placed here (${badEnt.length})`, badEnt.length ? more(badEnt.map(e => chip('entity', e.id)), 30) : '')
    + section(`Recipes available only under specific conditions (${goodRec.length} possible here, ${badRec.length} blocked)`, goodRec.length || badRec.length ? `<h3>Craftable here</h3>${more(goodRec.map(r => recipeChip(r.id)), 30, 'recipes')}<h3>Blocked here</h3>${more(badRec.map(r => recipeChip(r.id)), 30, 'recipes')}` : '');
  emit(`/planet/${p.id}/`, { title: p.title, desc: p.desc || `${p.title}: surface properties, resources and restrictions.`, crumbs: [['/', 'Home'], ['/space/', 'Space'], [null, p.title]], body });
}
const chunkRows = [...M.chunks.values()];
emit('/space/', { title: 'Space', crumbs: [['/', 'Home'], [null, 'Space']], desc: 'Planets, space locations, space connections and asteroids (Space Age).',
  body: `<h1>Space ${'<span class="badge dlc">Space Age</span>'}</h1>
<h2>Planets &amp; locations</h2><div class="cards">${planets.map(p => `<a class="card" href="/planet/${p.id}/">${ic('planet', p.id, 'cardic')}<div><b>${esc(p.title)}</b><br><small class="muted">${p.type === 'planet' ? 'Planet' : 'Space location'}${p.dlc ? '' : ' · base game'}</small></div></a>`).join('')}</div>
<h2>Space connections</h2>${table(['Route', { t: 'Length (km)', num: 1 }, 'Asteroids (spawn weight start → end)'], M.connections.map(c => ({ attrs: `id="${c.id}"`, cells: [`${chip('planet', c.from)} → ${chip('planet', c.to)}`, num(c.length), Object.entries(c.spawns).map(([a, s]) => `${M.items.has(a) ? chip('item', a) : esc(M.asteroids.find(x => x.id === a)?.title ?? a)} <small class="muted">${fmt(s.start, 2)} → ${fmt(s.end, 2)}</small>`).join('<br>')] })))}
<p><a href="/asteroids/">Asteroids &amp; chunks</a></p>` });
emit('/asteroids/', { title: 'Asteroids', crumbs: [['/', 'Home'], ['/space/', 'Space'], [null, 'Asteroids']], desc: 'Asteroid chunks and asteroids.',
  body: `<h1>Asteroids ${'<span class="badge dlc">Space Age</span>'}</h1><h2>Chunks</h2>${table(['Chunk', { t: 'Mining time', num: 1 }, 'Reprocessing'], chunkRows.map(c => [M.items.has(c.id) ? chip('item', c.id) : esc(c.title), num(c.miningTime), chips([...M.recipes.values()].filter(r => r.ingredients.some(i => i.name === c.id) && !r.recycling && !r.hidden).map(r => recipeChip(r.id))) || '—']))}
<h2>Asteroids</h2>${table(['Asteroid', { t: 'Health', num: 1 }], M.asteroids.map(a => [esc(a.title), num(a.health)]))}` });
emit('/quality/', { title: 'Quality', crumbs: [['/', 'Home'], [null, 'Quality']], desc: 'Quality tiers and their multipliers.',
  body: (() => { const keys = [...new Set(M.qualities.flatMap(q => Object.keys(q.mult)))]; return `<h1>Quality ${'<span class="badge dlc">Space Age</span>'}</h1><p class="muted">Multipliers straight from the quality prototypes. The calculator also applies +30% crafting speed per quality level to machines.</p>${table(['Tier', { t: 'Level', num: 1 }, { t: 'Next-tier roll', num: 1 }, ...keys.map(k => ({ t: esc(k.replace(/_multiplier$/, '').replace(/_/g, ' ')), num: 1 }))], M.qualities.map(q => [`${ic('quality', q.id)} <b style="color:rgb(${(Array.isArray(q.color) && q.color.length >= 3 ? q.color : q.color && q.color.r != null ? [q.color.r, q.color.g, q.color.b] : [200, 200, 200]).slice(0, 3).map(c => Math.round(c)).join(',')})">${esc(q.title)}</b>`, num(q.level), num(q.nextProb), ...keys.map(k => num(q.mult[k] ?? null))]))}`; })() });

// ---------- calculator, home, misc ----------
const calcData = buildCalcData(M, iconUrl);
// The blueprint generator is optional here: build.sh compiles packages/blueprint first.
const generator = path.join(ROOT, 'packages/blueprint/target/wasm32-unknown-unknown/release/blueprint.wasm');
if (!fs.existsSync(generator)) { log('no blueprint generator built; the calculator goes without blueprints'); calcData.bp = null; }
else {
  calcData.version = VERSION.split('.').map(Number);
  fs.copyFileSync(generator, path.join(OUT, 'assets/blueprint.wasm'));
}
const blueprintScript = asset('blueprint.js'), workerVersion = crypto.createHash('sha1');
for (const f of ['blueprint.js', 'blueprint-worker.js', 'blueprint.wasm']) if (f !== 'blueprint.wasm' || calcData.bp) workerVersion.update(fs.readFileSync(f === 'blueprint.wasm' ? generator : path.join(ROOT, 'gen', f)));
const blueprintWorker = asset('blueprint-worker.js').replace(/v=.*/, `v=${workerVersion.digest('hex').slice(0, 8)}`);
write('calc-data.json', JSON.stringify(calcData));
emit('/calc/', { title: 'Production calculator', crumbs: [['/', 'Home'], [null, 'Calculator']], desc: 'Factorio production calculator: machines and raw inputs for any item rate.',
  scripts: [asset('calc.js'), blueprintScript, asset('calc-ui.js')],
  body: `<h1>Production calculator</h1><p class="muted">Pick what we want to make and how fast. The calculator works back through the whole production chain using the real recipe numbers from Factorio ${esc(VERSION)}: how many of each machine we need, the raw resources they eat and the electric power. Switch recipes and machines in the chain; tick “supplied” for anything we bring in ourselves. “Make a blueprint” lays the whole chain out as one blueprint string to paste into the game. Everything is saved in the URL.</p><div id="calc" class="calc" data-blueprint-worker="${blueprintWorker}"><noscript>The calculator needs JavaScript.</noscript></div>` });

emit('/', { title: 'Factorio Wiki', desc: 'Self-hosted, ad-free Factorio reference with Space Age: items, recipes, technologies, buildings and a production calculator.',
  body: `<div class="welcome"><h1>Factorio Wiki</h1><p>A fast, ad-free reference generated from the game's own data (Factorio ${esc(VERSION)}, base + Space Age). Press <kbd>/</kbd> to search anywhere.</p><input id="bigq" type="search" placeholder="Search items, recipes, technologies, buildings…" autocomplete="off" aria-label="Search"></div>
<ul class="cards"><li><a href="/items/">${ic('item', 'iron-gear-wheel', 'cardic')}<b>Items</b><span>${M.items.size}</span></a></li><li><a href="/fluids/">${ic('fluid', 'crude-oil', 'cardic')}<b>Fluids</b><span>${M.fluids.size}</span></a></li><li><a href="/recipes/">${ic('item', 'electronic-circuit', 'cardic')}<b>Recipes</b><span>${visibleRecipes.length}</span></a></li>
<li><a href="/techs/">${ic('item', 'automation-science-pack', 'cardic')}<b>Technologies</b><span>${M.techs.size}</span></a></li><li><a href="/tech-tree/">${ic('item', 'logistic-science-pack', 'cardic')}<b>Technology tree</b></a></li><li><a href="/machines/">${ic('item', 'assembling-machine-2', 'cardic')}<b>Buildings</b><span>${M.entities.size}</span></a></li>
<li><a href="/space/">${ic('item', 'space-platform-foundation', 'cardic')}<b>Space</b><span>${M.planets.size}</span></a></li><li><a href="/quality/">${ic('quality', 'legendary', 'cardic')}<b>Quality</b></a></li><li><a href="/calc/">${ic('item', 'production-science-pack', 'cardic')}<b>Calculator</b></a></li></ul>
<h2>Quick links</h2><div class="chips">${['firearm-magazine', 'transport-belt', 'assembling-machine-3', 'electric-furnace', 'rocket-part', 'productivity-module-3', 'beacon', 'nuclear-reactor'].filter(i => M.items.has(i)).map(i => chip('item', i)).join('')}</div>
<h2>Space Age content</h2><p class="muted">Anything marked <span class="badge dlc">Space Age</span> needs the expansion (this includes quality, elevated rails and the recycler).</p>` });
write('404.html', page({ title: 'Not found', path: '/404.html', noindex: true, body: '<section class="notfound"><h1>Not found</h1><p>Try the search box above, or head <a href="/">home</a>.</p></section>' }));
write('favicon.png', fs.readFileSync(path.join(ROOT, 'assets/icon.png')));

// icons into site
for (const [k, file] of iconFiles) { const dest = path.join(OUT, 'icons', k + '.png'); fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.copyFileSync(file, dest); }

// search index
const entries = [];
const add = (type, label, o) => entries.push({ n: o.title, i: o.id, u: `/${type}/${o.id}/`, t: label, ic: iconUrl(type, o.id), h: o.h ? 1 : 0 });
for (const it of M.items.values()) add('item', 'Item', it);
for (const f of M.fluids.values()) add('fluid', 'Fluid', f);
for (const e of M.entities.values()) if (!(e.item && M.items.get(e.item)?.title === e.title)) add('entity', M.kinds.get(e.kindSlug).title, e);
for (const t of M.techs.values()) add('tech', 'Technology', t);
for (const p of M.planets.values()) add('planet', 'Space', p);
for (const r of visibleRecipes) if (![...M.items.values(), ...M.fluids.values()].some(x => x.title === r.title)) add('recipe', 'Recipe', { ...r, h: 1 });
for (const [u, n] of [['/calc/', 'Production calculator'], ['/tech-tree/', 'Technology tree'], ['/space/', 'Space & connections'], ['/quality/', 'Quality'], ['/modules/', 'Modules'], ['/ammo/', 'Ammunition'], ['/asteroids/', 'Asteroids'], ['/categories/', 'Crafting categories']]) entries.push({ n, i: n, u, t: 'Page', ic: null, h: 0 });
write('search.json', JSON.stringify(entries));
write('robots.txt', `User-agent: *\nAllow: /\nSitemap: ${SITE_URL}/sitemap.xml\n`);
write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${pages.filter(p => !p.startsWith('/recipe/') || true).map(p => `<url><loc>${esc(SITE_URL + p)}</loc></url>`).join('')}</urlset>`);
rebaseTree(OUT, BASE_PATH);
log(`wrote ${pages.length} pages to ${OUT} in ${((Date.now() - t0) / 1000).toFixed(1)}s (site: ${SITE_URL}, base: ${BASE_PATH || '/'})`);
