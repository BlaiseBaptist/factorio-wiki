// Turns Factorio's data.raw dump + locale into a linked data model (items, fluids, recipes, techs, entities, planets...).
import { resolveLocalised, cleanText, titleize } from './locale.mjs';

export const DLC_MODS = new Set(['space-age', 'quality', 'elevated-rails', 'recycler']);
export const MODS = ['core', 'base', 'elevated-rails', 'quality', 'recycler', 'space-age'];
const MOD_LABEL = { 'space-age': 'Space Age', quality: 'Space Age (Quality)', 'elevated-rails': 'Space Age (Elevated rails)', recycler: 'Space Age (Recycler)' };

/** Parse "375kW" / "7kJ" / "100MJ" / number into base units (W or J). */
export function parseEnergy(s) {
  if (typeof s === 'number') return s;
  const m = /^\s*([0-9.eE+-]+)\s*([kKMGTPEZY]?)[WJ]?\s*$/.exec(String(s ?? ''));
  if (!m) return null;
  return parseFloat(m[1]) * ({ '': 1, k: 1e3, K: 1e3, M: 1e6, G: 1e9, T: 1e12, P: 1e15, E: 1e18 }[m[2]] ?? 1);
}
export function fmtSI(v, unit = 'W') {
  if (v == null || isNaN(v)) return '';
  const a = Math.abs(v);
  const [d, p] = a >= 1e12 ? [1e12, 'T'] : a >= 1e9 ? [1e9, 'G'] : a >= 1e6 ? [1e6, 'M'] : a >= 1e3 ? [1e3, 'k'] : [1, ''];
  return `${+(v / d).toPrecision(4)} ${p}${unit}`;
}
export const fmtNum = (n, d = 3) => n == null ? '' : String(+Number(n).toPrecision(d));

/** Chance of a result (2.1: `independent_probability`, or a share of one roll in `shared_probability`; 2.0: `probability`). */
export function chance(r) {
  const s = r.shared_probability;
  return (r.probability ?? 1) * (r.independent_probability ?? 1) * (s ? (s.max ?? 1) - (s.min ?? 0) : 1);
}
/** Expected output amount of one result entry (probabilities and min/max ranges averaged). */
export function expectedAmount(r) {
  const base = r.amount != null ? r.amount : ((r.amount_min ?? 0) + (r.amount_max ?? 0)) / 2;
  return (base + (r.extra_count_fraction ?? 0)) * chance(r);
}
/** Normalise a recipe's categories (2.1: `categories`; 2.0: `category` + `additional_categories`). */
export function recipeCategories(r) {
  const cats = new Set(r.categories ?? []);
  if (!r.categories) { cats.add(r.category ?? 'crafting'); for (const c of r.additional_categories ?? []) cats.add(c); }
  return [...cats];
}
/** Evaluate a technology count formula such as "1.2^L*1000" or "200*L" for level L. Returns null on anything unsafe. */
export function evalFormula(f, L) {
  if (typeof f !== 'string' || !/^[0-9L.+\-*/()^ ]+$/.test(f)) return null;
  try { const v = Function(`"use strict";const L=${+L};return (${f.replace(/\^/g, '**')})`)(); return Number.isFinite(v) ? v : null; } catch { return null; }
}
export const iconMod = p => { const m = /__([\w-]+)__/.exec(p?.icon ?? p?.icons?.[0]?.icon ?? ''); return m ? m[1] : null; };

const ITEM_SKIP_TYPES = new Set(['blueprint', 'blueprint-book', 'copy-paste-tool', 'upgrade-item', 'deconstruction-item', 'selection-tool', 'spidertron-remote']);

// Entity kinds, in priority order. `types` are data.raw types; enemies/resources are not placeable.
export const KINDS = [
  { slug: 'assembling-machines', title: 'Assembling machines', blurb: 'Assemblers, chemical plants, refineries and other crafting machines.', types: ['assembling-machine'] },
  { slug: 'furnaces', title: 'Furnaces & recyclers', blurb: 'Smelting furnaces and the recycler.', types: ['furnace'] },
  { slug: 'mining-drills', title: 'Mining drills', blurb: 'Drills, pumpjacks and miners.', types: ['mining-drill'] },
  { slug: 'agriculture', title: 'Agriculture', blurb: 'Agricultural towers (Gleba).', types: ['agricultural-tower'] },
  { slug: 'labs', title: 'Labs', blurb: 'Research buildings.', types: ['lab'] },
  { slug: 'belts', title: 'Belts, splitters & undergrounds', blurb: 'Item transport on belts.', types: ['transport-belt', 'splitter', 'underground-belt', 'lane-splitter', 'loader', 'loader-1x1'] },
  { slug: 'inserters', title: 'Inserters', blurb: 'Moving items between buildings.', types: ['inserter'] },
  { slug: 'power-producers', title: 'Power producers', blurb: 'Generators, boilers, reactors, solar panels and accumulators.', types: ['generator', 'burner-generator', 'solar-panel', 'boiler', 'reactor', 'fusion-generator', 'fusion-reactor', 'accumulator', 'lightning-attractor', 'heat-pipe', 'electric-energy-interface'] },
  { slug: 'poles', title: 'Electric poles', blurb: 'Wire reach and supply area.', types: ['electric-pole', 'power-switch'] },
  { slug: 'turrets', title: 'Turrets', blurb: 'Defensive structures; see also the ammo table.', types: ['ammo-turret', 'electric-turret', 'fluid-turret', 'artillery-turret'] },
  { slug: 'beacons', title: 'Beacons', blurb: 'Distribute module effects.', types: ['beacon'] },
  { slug: 'rockets', title: 'Rockets & space platforms', blurb: 'Rocket silo, cargo landing pad, space platform hub, thrusters and collectors.', types: ['rocket-silo', 'cargo-landing-pad', 'space-platform-hub', 'cargo-bay', 'thruster', 'asteroid-collector', 'cargo-pod', 'rocket-silo-rocket'] },
  { slug: 'pipes', title: 'Pipes, pumps & tanks', blurb: 'Fluid handling.', types: ['pipe', 'pipe-to-ground', 'pump', 'offshore-pump', 'storage-tank', 'valve', 'infinity-pipe'] },
  { slug: 'storage', title: 'Storage & logistics', blurb: 'Chests, roboports and robots.', types: ['container', 'logistic-container', 'roboport', 'construction-robot', 'logistic-robot', 'linked-container'] },
  { slug: 'trains', title: 'Trains & rails', blurb: 'Rolling stock, rails and signals.', types: ['locomotive', 'cargo-wagon', 'fluid-wagon', 'artillery-wagon', 'train-stop', 'rail-signal', 'rail-chain-signal', 'straight-rail', 'curved-rail-a', 'curved-rail-b', 'half-diagonal-rail', 'elevated-straight-rail', 'rail-ramp', 'rail-support'] },
  { slug: 'vehicles', title: 'Vehicles', blurb: 'Cars and the spidertron.', types: ['car', 'spider-vehicle'] },
  { slug: 'circuits', title: 'Circuit network & lights', blurb: 'Combinators, lamps and signals.', types: ['arithmetic-combinator', 'decider-combinator', 'constant-combinator', 'selector-combinator', 'display-panel', 'lamp', 'programmable-speaker', 'radar'] },
  { slug: 'defense', title: 'Walls, gates & mines', blurb: 'Passive defences.', types: ['wall', 'gate', 'land-mine'] },
  { slug: 'resources', title: 'Resources', blurb: 'Ores and other minable deposits.', types: ['resource'], placeable: false },
  { slug: 'enemies', title: 'Enemies', blurb: 'Biters, spitters, worms, nests and demolishers.', types: ['unit', 'unit-spawner', 'segmented-unit', 'turret'], placeable: false },
  { slug: 'other', title: 'Other buildings', blurb: 'Everything else you can build.', types: ['*'] },
];

const SECTION_BY_TYPE = {
  fluid: 'fluid-name', technology: 'technology-name', planet: 'space-location-name', 'space-location': 'space-location-name',
  quality: 'quality-name', 'asteroid-chunk': 'asteroid-chunk-name', 'surface-property': 'surface-property-name',
};

/** Lua dumps empty tables as `{}`; turn those into `[]` so list fields are always arrays. */
export function normalizeRaw(x) {
  if (Array.isArray(x)) { for (let i = 0; i < x.length; i++) x[i] = normalizeRaw(x[i]); return x; }
  if (x && typeof x === 'object') {
    const ks = Object.keys(x);
    if (!ks.length) return [];
    for (const k of ks) x[k] = normalizeRaw(x[k]);
  }
  return x;
}

export function buildModel(raw, L) {
  normalizeRaw(raw);
  const R = t => raw[t] ?? {};
  const M = { L, raw, items: new Map(), fluids: new Map(), recipes: new Map(), techs: new Map(), entities: new Map(), planets: new Map(), connections: [], qualities: [], chunks: new Map(), categories: new Map(), placeBy: new Map(), kinds: new Map(), groups: new Map() };

  const name = (p, sections, fallback) => {
    if (p.localised_name != null) { const r = resolveLocalised(p.localised_name, L); if (r != null) return r; }
    for (const s of sections) { const v = L.get(s, p.name); if (v != null) return cleanText(v, L); }
    return fallback ?? titleize(p.name);
  };
  const desc = (p, sections) => {
    if (p.localised_description != null) { const r = resolveLocalised(p.localised_description, L); if (r != null) return r; }
    for (const s of sections) { const v = L.get(s, p.name); if (v != null) return cleanText(v, L); }
    return '';
  };
  const originOf = (sections, p, extra) => {
    for (const s of sections) { const o = L.origin(s, p.name); if (o) return o; }
    return iconMod(p) ?? extra ?? 'base';
  };
  const dlcInfo = mod => DLC_MODS.has(mod) ? { dlc: true, dlcLabel: MOD_LABEL[mod] } : { dlc: false, dlcLabel: '' };

  // ---- items ----
  const itemTypes = new Set();
  for (const [t, m] of Object.entries(raw)) for (const p of Object.values(m)) if (p && typeof p === 'object' && p.stack_size != null) itemTypes.add(t);
  for (const t of itemTypes) {
    if (ITEM_SKIP_TYPES.has(t)) continue;
    for (const p of Object.values(R(t))) {
      if (p.hidden || /^parameter-\d+$/.test(p.name) || p.name === 'item-unknown' || p.name.endsWith('-unknown')) continue;
      const placeName = p.place_result ?? null;
      const secs = ['item-name', 'entity-name', 'equipment-name'];
      const title = p.localised_name != null ? name(p, secs) : (L.get('item-name', p.name) != null ? cleanText(L.get('item-name', p.name), L)
        : placeName && L.get('entity-name', placeName) != null ? cleanText(L.get('entity-name', placeName), L)
        : p.place_as_equipment_result && L.get('equipment-name', p.place_as_equipment_result) != null ? cleanText(L.get('equipment-name', p.place_as_equipment_result), L) : titleize(p.name));
      const mod = originOf(['item-name'], p, placeName ? L.origin('entity-name', placeName) : null);
      const it = {
        kind: 'item', id: p.name, type: t, title, desc: desc(p, ['item-description', 'entity-description']), proto: p, mod, ...dlcInfo(mod),
        stack: p.stack_size, weight: p.weight ?? null, subgroup: p.subgroup ?? 'other', order: p.order ?? '', place: placeName,
        fuel: p.fuel_value != null ? { value: parseEnergy(p.fuel_value), category: p.fuel_category ?? null, categories: p.fuel_categories ?? (p.fuel_category ? [p.fuel_category] : []), accel: p.fuel_acceleration_multiplier ?? null, top: p.fuel_top_speed_multiplier ?? null, emissions: p.fuel_emissions_multiplier ?? null } : null,
        spoilTicks: p.spoil_ticks ?? null, spoilResult: p.spoil_result ?? null, burnt: p.burnt_result ?? null,
        launch: (p.rocket_launch_products ?? []).map(normResult), plant: p.plant_result ?? null,
        recipes: [], usedIn: [], sources: [], fuelOf: [],
      };
      M.items.set(p.name, it);
      if (placeName && !M.placeBy.has(placeName)) M.placeBy.set(placeName, p.name);
    }
  }
  // ---- fluids ----
  for (const p of Object.values(R('fluid'))) {
    if (p.hidden || p.name.endsWith('-unknown') || /^parameter-/.test(p.name)) continue;
    const mod = originOf(['fluid-name'], p);
    M.fluids.set(p.name, { kind: 'fluid', id: p.name, title: name(p, ['fluid-name']), desc: desc(p, ['fluid-description']), proto: p, mod, ...dlcInfo(mod), subgroup: p.subgroup ?? 'fluid', order: p.order ?? '',
      defaultTemp: p.default_temperature, maxTemp: p.max_temperature ?? null, heatCap: parseEnergy(p.heat_capacity), fuel: p.fuel_value != null ? parseEnergy(p.fuel_value) : null, gasTemp: p.gas_temperature ?? null,
      recipes: [], usedIn: [], sources: [] });
  }
  const thing = (type, n) => type === 'fluid' ? M.fluids.get(n) : M.items.get(n);
  function normResult(r) {
    const t = r.type ?? 'item';
    return { type: t, name: r.name, amount: r.amount ?? null, min: r.amount_min ?? null, max: r.amount_max ?? null, prob: chance(r), expected: expectedAmount(r), ignoredProd: r.ignored_by_productivity ?? 0, temperature: r.temperature ?? null, extra: r.extra_count_fraction ?? 0 };
  }
  const normIng = r => ({ type: r.type ?? 'item', name: r.name, amount: r.amount, temperature: r.temperature ?? null, minT: r.minimum_temperature ?? null, maxT: r.maximum_temperature ?? null, ignoredStats: r.ignored_by_stats ?? 0 });

  // ---- crafting machines & categories ----
  const craftTypes = ['assembling-machine', 'furnace', 'rocket-silo'];
  const machinesByCat = new Map();
  for (const t of craftTypes) for (const p of Object.values(R(t))) {
    if (p.hidden || !M.placeBy.has(p.name)) continue;
    for (const c of p.crafting_categories ?? []) { if (!machinesByCat.has(c)) machinesByCat.set(c, []); machinesByCat.get(c).push(p.name); }
  }
  // ---- recipes ----
  for (const p of Object.values(R('recipe'))) {
    const cats = recipeCategories(p);
    const ingredients = (p.ingredients ?? []).map(normIng), results = (p.results ?? (p.result ? [{ type: 'item', name: p.result, amount: p.result_count ?? 1 }] : [])).map(normResult);
    const mainName = p.main_product === '' ? null : (p.main_product ?? (results.length === 1 ? results[0].name : null));
    const main = mainName ? results.find(r => r.name === mainName) ?? null : null;
    const recycling = cats.includes('recycling');
    let title;
    if (p.localised_name != null) title = resolveLocalised(p.localised_name, L);
    title ??= L.get('recipe-name', p.name) != null ? cleanText(L.get('recipe-name', p.name), L) : main ? (thing(main.type, main.name)?.title ?? titleize(main.name)) : titleize(p.name);
    const own = L.origin('recipe-name', p.name);
    const mod = recycling ? 'recycler' : own ?? iconMod(p) ?? (main ? thing(main.type, main.name)?.mod : null) ?? 'base';
    const r = {
      kind: 'recipe', id: p.name, title, desc: desc(p, ['recipe-description']), proto: p, mod, ...dlcInfo(mod), time: p.energy_required ?? 0.5, ingredients, results, main, categories: cats, recycling,
      enabled: p.enabled !== false, hidden: !!p.hidden, subgroup: p.subgroup ?? (main ? thing(main.type, main.name)?.subgroup : null) ?? 'other', order: p.order ?? '',
      allowProd: !!p.allow_productivity, maxProd: p.maximum_productivity ?? 3, allowQuality: p.allow_quality !== false, surface: p.surface_conditions ?? null,
      machines: [], unlockedBy: [], autoRecycle: p.auto_recycle,
    };
    for (const c of cats) { if (!M.categories.has(c)) M.categories.set(c, { id: c, title: titleize(c), recipes: [], machines: new Set(machinesByCat.get(c) ?? []) }); M.categories.get(c).recipes.push(r.id); }
    r.machines = [...new Set(cats.flatMap(c => machinesByCat.get(c) ?? []))];
    M.recipes.set(p.name, r);
  }
  for (const c of raw['recipe-category'] ? Object.keys(raw['recipe-category']) : []) if (!M.categories.has(c)) M.categories.set(c, { id: c, title: titleize(c), recipes: [], machines: new Set(machinesByCat.get(c) ?? []) });

  // ---- technologies ----
  for (const p of Object.values(R('technology'))) {
    if (p.hidden || p.enabled === false) continue;
    const lvl = /-(\d+)$/.exec(p.name);
    let title = p.localised_name != null ? resolveLocalised(p.localised_name, L) : null;
    if (title == null) {
      const direct = L.get('technology-name', p.name);
      if (direct != null) title = cleanText(direct, L);
      else if (lvl && L.get('technology-name', p.name.replace(/-\d+$/, '')) != null) title = `${cleanText(L.get('technology-name', p.name.replace(/-\d+$/, '')), L)} ${lvl[1]}`;
      else title = titleize(p.name);
    }
    let d = p.localised_description != null ? resolveLocalised(p.localised_description, L) : null;
    d ??= L.get('technology-description', p.name) != null ? cleanText(L.get('technology-description', p.name), L) : (lvl && L.get('technology-description', p.name.replace(/-\d+$/, '')) != null ? cleanText(L.get('technology-description', p.name.replace(/-\d+$/, '')), L) : '');
    const mod = L.origin('technology-name', p.name) ?? L.origin('technology-name', p.name.replace(/-\d+$/, '')) ?? iconMod(p) ?? 'base';
    const u = p.unit ?? null;
    const level = lvl ? +lvl[1] : 1;
    M.techs.set(p.name, {
      kind: 'tech', id: p.name, title, desc: d, proto: p, mod, ...dlcInfo(mod), prerequisites: (p.prerequisites ?? []).filter(x => R('technology')[x] && !R('technology')[x].hidden), dependents: [],
      effects: p.effects ?? [], trigger: p.research_trigger ?? null, maxLevel: p.max_level ?? (lvl ? undefined : 1), level,
      count: u ? (u.count ?? (u.count_formula ? evalFormula(u.count_formula, level) : null)) : null, formula: u?.count_formula ?? null,
      ingredients: (u?.ingredients ?? []).map(([n, a]) => ({ name: n, amount: a })), time: u?.time ?? null, order: p.order ?? p.name, upgrade: !!p.upgrade,
      unlocks: [], depth: 0,
    });
  }
  for (const t of M.techs.values()) {
    t.prerequisites = t.prerequisites.filter(x => M.techs.has(x));
    for (const pre of t.prerequisites) M.techs.get(pre).dependents.push(t.id);
    for (const e of t.effects) if (e.type === 'unlock-recipe' && M.recipes.has(e.recipe)) { t.unlocks.push(e.recipe); M.recipes.get(e.recipe).unlockedBy.push(t.id); }
  }
  const depth = (t, seen = new Set()) => {
    if (t.depthDone) return t.depth;
    if (seen.has(t.id)) return 0;
    seen.add(t.id);
    t.depth = t.prerequisites.length ? 1 + Math.max(...t.prerequisites.map(x => depth(M.techs.get(x), seen))) : 0;
    t.depthDone = true;
    return t.depth;
  };
  for (const t of M.techs.values()) depth(t);

  // ---- item/fluid <-> recipe relations ----
  const bucket = (type, n) => thing(type, n);
  for (const r of M.recipes.values()) {
    for (const x of r.results) bucket(x.type, x.name)?.recipes.push(r.id);
    for (const x of new Set(r.ingredients.map(i => i.type + ':' + i.name))) { const [ty, n] = x.split(':'); bucket(ty, n)?.usedIn.push(r.id); }
  }
  for (const it of M.items.values()) {
    const rs = it.recipes.map(id => M.recipes.get(id));
    it.unlockedBy = [...new Set(rs.flatMap(r => r.unlockedBy))];
    it.startsEnabled = rs.some(r => r.enabled && !r.recycling);
  }
  for (const f of M.fluids.values()) f.unlockedBy = [...new Set(f.recipes.map(id => M.recipes.get(id)).flatMap(r => r.unlockedBy))];

  // ---- entities ----
  const kindOfType = new Map();
  for (const k of KINDS) for (const t of k.types) if (t !== '*') kindOfType.set(t, k);
  const other = KINDS.find(k => k.types.includes('*'));
  const entityTypes = Object.keys(raw).filter(t => kindOfType.has(t));
  for (const k of KINDS) M.kinds.set(k.slug, { ...k, entities: [] });
  for (const t of entityTypes) {
    const k = kindOfType.get(t);
    for (const p of Object.values(R(t))) {
      if (p.hidden) continue;
      const placeable = M.placeBy.has(p.name);
      if (k.placeable !== false && !placeable) continue;
      if (k.slug === 'enemies' && (p.subgroup !== 'enemies' && !/biter|spitter|worm|spawner|demolisher|stomper|strafer/.test(p.name))) continue;
      if (k.slug === 'resources' && p.infinite === undefined && !p.minable) continue;
      addEntity(p, k);
    }
  }
  // any other placeable entity we have a placing item for
  for (const [entName, itemName] of M.placeBy) {
    if (M.entities.has(entName)) continue;
    for (const [t, m] of Object.entries(raw)) {
      const p = m?.[entName];
      if (!p || typeof p !== 'object' || p.type !== t || p.stack_size != null || kindOfType.has(t) || p.hidden) continue;
      if (/achievement|corpse|ghost|projectile|explosion|particle/.test(t)) continue;
      addEntity(p, other); break;
    }
  }
  function addEntity(p, k) {
    const itemName = M.placeBy.get(p.name) ?? null;
    const item = itemName ? M.items.get(itemName) : null;
    const secs = ['entity-name'];
    const title = p.localised_name != null ? name(p, secs) : L.get('entity-name', p.name) != null ? cleanText(L.get('entity-name', p.name), L) : item ? item.title : titleize(p.name);
    const mod = L.origin('entity-name', p.name) ?? item?.mod ?? iconMod(p) ?? 'base';
    const e = { kind: 'entity', id: p.name, type: p.type, kindSlug: k.slug, title, desc: desc(p, ['entity-description']) || item?.desc || '', proto: p, mod, ...dlcInfo(mod), item: itemName, f: {}, rows: [], order: p.order ?? item?.order ?? '' };
    M.entities.set(p.name, e);
    M.kinds.get(k.slug).entities.push(e);
    return e;
  }
  for (const k of M.kinds.values()) k.entities.sort((a, b) => (a.order || 'zzz').localeCompare(b.order || 'zzz') || a.title.localeCompare(b.title));

  // ---- resources / mining sources ----
  for (const p of Object.values(R('resource'))) {
    const mt = p.minable; if (!mt) continue;
    const results = mt.results ?? (mt.result ? [{ name: mt.result, amount: mt.count ?? 1, type: 'item' }] : []);
    for (const r of results) { const it = thing(r.type ?? 'item', r.name); if (it) it.sources.push({ via: 'mining', entity: p.name, fluid: !!mt.required_fluid }); }
  }
  for (const it of M.items.values()) {
    if (it.spoilResult && M.items.has(it.spoilResult)) M.items.get(it.spoilResult).sources.push({ via: 'spoil', item: it.id });
    if (it.burnt && M.items.has(it.burnt)) M.items.get(it.burnt).sources.push({ via: 'burnt', item: it.id });
    for (const r of it.launch) thing(r.type, r.name)?.sources.push({ via: 'launch', item: it.id });
    if (it.plant && raw.plant?.[it.plant]) { const pm = raw.plant[it.plant].minable; for (const r of pm?.results ?? (pm?.result ? [{ name: pm.result, type: 'item' }] : [])) thing(r.type ?? 'item', r.name)?.sources.push({ via: 'harvest', item: it.id }); }
  }
  for (const it of M.items.values()) if (it.fuel) for (const cat of it.fuel.categories) (M.fuelCats ??= new Map()).set(cat, [...(M.fuelCats.get(cat) ?? []), it.id]);

  // ---- planets & space ----
  const props = R('surface-property');
  for (const t of ['planet', 'space-location']) for (const p of Object.values(R(t))) {
    if (p.name.endsWith('-unknown') || p.hidden) continue;
    const mod = L.origin('space-location-name', p.name) ?? iconMod(p) ?? 'base';
    const sp = {}; for (const [k, v] of Object.entries(props)) sp[k] = p.surface_properties?.[k] ?? v.default_value;
    const spec = p.map_gen_settings?.property_expression_names ?? {};
    const resources = [...new Set(Object.keys(spec).map(k => /^entity:([^:]+):probability$/.exec(k)?.[1]).filter(Boolean))];
    const ctl = Object.keys(p.map_gen_settings?.autoplace_controls ?? {});
    M.planets.set(p.name, { kind: 'planet', id: p.name, type: p.type, title: name(p, ['space-location-name']), desc: desc(p, ['space-location-description']), proto: p, mod, ...dlcInfo(mod), props: sp, resources, controls: ctl, order: p.order ?? '' });
  }
  for (const p of Object.values(R('space-connection'))) {
    const from = M.planets.get(p.from), to = M.planets.get(p.to);
    const spawns = {};
    for (const a of p.asteroid_spawn_definitions ?? []) {
      const pts = a.spawn_points ?? [{ distance: 0, probability: a.probability }];
      spawns[a.asteroid] = { type: a.type, start: pts[0].probability, end: pts[pts.length - 1].probability };
    }
    const title = L.get('space-connection-name', p.name) ? cleanText(L.get('space-connection-name', p.name), L) : `${from?.title ?? titleize(p.from)} → ${to?.title ?? titleize(p.to)}`;
    M.connections.push({ kind: 'connection', id: p.name, title, from: p.from, to: p.to, length: p.length, spawns, mod: L.origin('space-connection-name', p.name) ?? 'space-age', dlc: true, dlcLabel: 'Space Age' });
  }
  for (const p of Object.values(R('quality'))) {
    if (p.name === 'quality-unknown') continue;
    M.qualities.push({ kind: 'quality', id: p.name, title: name(p, ['quality-name']), desc: desc(p, ['quality-description']), proto: p, level: p.level, next: p.next ?? null, nextProb: p.next_probability ?? 0, color: p.color,
      mult: Object.fromEntries(Object.entries(p).filter(([k, v]) => /_multiplier$/.test(k) && typeof v === 'number')) });
  }
  M.qualities.sort((a, b) => a.level - b.level);
  for (const p of Object.values(R('asteroid-chunk'))) {
    if (/^parameter-|unknown/.test(p.name)) continue;
    const mod = iconMod(p) ?? 'space-age';
    M.chunks.set(p.name, { kind: 'chunk', id: p.name, title: name(p, ['asteroid-chunk-name', 'entity-name']), proto: p, mod, ...dlcInfo(mod), result: p.minable?.result ?? null, miningTime: p.minable?.mining_time ?? null });
  }
  M.asteroids = Object.values(R('asteroid')).map(p => ({ id: p.name, title: name(p, ['entity-name']), health: p.max_health, mass: p.mass, resistances: p.resistances ?? [] }));

  // ---- groups (items/recipes) ----
  const sg = R('item-subgroup'), gr = R('item-group');
  for (const g of Object.values(gr)) M.groups.set(g.name, { id: g.name, title: cleanText(L.get('item-group-name', g.name) ?? titleize(g.name), L), order: g.order ?? '', subgroups: [] });
  for (const s of Object.values(sg)) M.groups.get(s.group)?.subgroups.push({ id: s.name, title: cleanText(L.get('item-subgroup-name', s.name) ?? titleize(s.name), L), order: s.order ?? '' });
  for (const g of M.groups.values()) g.subgroups.sort((a, b) => a.order.localeCompare(b.order));
  M.subgroupGroup = new Map(Object.values(sg).map(s => [s.name, s.group]));
  return M;
}

/** Sum direct damage in an ammo_type / attack action, resolving projectile/stream prototypes one level down. */
export function findDamage(node, raw, depth = 0, acc = { total: 0, byType: {} }) {
  if (!node || typeof node !== 'object' || depth > 8) return acc;
  if (Array.isArray(node)) { for (const x of node) findDamage(x, raw, depth + 1, acc); return acc; }
  if (node.type === 'damage' && node.damage) { const a = node.damage.amount; acc.total += a; acc.byType[node.damage.type] = (acc.byType[node.damage.type] ?? 0) + a; return acc; }
  if (node.type === 'projectile' && node.projectile && raw.projectile?.[node.projectile]) { const pr = raw.projectile[node.projectile]; findDamage(pr.action, raw, depth + 1, acc); findDamage(pr.final_action, raw, depth + 1, acc); }
  if (node.type === 'stream' && node.stream && raw.stream?.[node.stream]) findDamage(raw.stream[node.stream].action, raw, depth + 1, acc);
  if (node.type === 'beam' && node.beam && raw.beam?.[node.beam]) findDamage(raw.beam[node.beam].action, raw, depth + 1, acc);
  for (const k of ['action', 'action_delivery', 'target_effects', 'source_effects', 'ammo_type', 'repeat_count_unused']) if (node[k]) findDamage(node[k], raw, depth + 1, acc);
  return acc;
}

export function techCost(t, level = t.level) {
  const count = t.formula ? evalFormula(t.formula, level) : t.count;
  return { count, time: t.time, total: t.ingredients.map(i => ({ name: i.name, amount: i.amount * (count ?? 0) })), seconds: (count ?? 0) * (t.time ?? 0) };
}
