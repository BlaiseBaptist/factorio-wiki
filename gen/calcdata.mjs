// Compact JSON the calculator needs (non-recycling recipes, machines, modules, beacon, mining).
import { parseEnergy } from './model.mjs';

const DEFAULT_MACHINE = {
  crafting: 'assembling-machine-2', 'advanced-crafting': 'assembling-machine-2', 'crafting-with-fluid': 'assembling-machine-2', smelting: 'electric-furnace',
  chemistry: 'chemical-plant', 'oil-processing': 'oil-refinery', centrifuging: 'centrifuge', 'rocket-building': 'rocket-silo', metallurgy: 'foundry',
  organic: 'biochamber', crushing: 'crusher', electromagnetics: 'electromagnetic-plant', cryogenics: 'cryogenic-plant', recycling: 'recycler',
  'captive-spawner-process': 'captive-biter-spawner',
};

// Fuel a blueprint feeds to machines that burn something.
const FUEL = { chemical: 'coal', nutrients: 'nutrients', food: 'bioflux' };
const BELTS = ['', 'fast-', 'express-', 'turbo-'];
// Inserters rarely hit their rated speed picking from belts, so blueprints plan on a little less.
const ARM_MARGIN = 0.9;

/** What the blueprint generator (packages/blueprint) needs: belts, inserters, poles and where machines connect to pipes. */
function blueprintData(M, machines, recipes, iconUrl) {
  const proto = id => M.entities.get(id)?.proto;
  const belts = BELTS.filter(p => proto(`${p}transport-belt`) && proto(`${p}underground-belt`) && proto(`${p}splitter`)).map(p => ({
    n: M.entities.get(`${p}transport-belt`).title, belt: `${p}transport-belt`, underground: `${p}underground-belt`, splitter: `${p}splitter`,
    rate: proto(`${p}transport-belt`).speed * 480, reach: proto(`${p}underground-belt`).max_distance,
  }));
  const arms = ids => ids.filter(proto).map(id => ({ name: id, rate: +(proto(id).rotation_speed * 60 * ARM_MARGIN).toFixed(4) }));
  // Stack inserters put several items in one place on a belt: one more than the research bonuses add up to.
  const stack = proto('stack-inserter'), research = [];
  if (stack) for (const t of Object.values(M.raw.technology ?? {})) for (const e of Array.isArray(t.effects) ? t.effects : []) if (e.type === 'belt-stack-size-bonus') for (let n = 0; n < e.modifier; n++) research.push([t, M.techs.get(t.name)?.title ?? t.name]);
  // The technology that unlocks the inserter comes first, then the levels in order.
  research.sort(([a], [b]) => (b.name === 'stack-inserter') - (a.name === 'stack-inserter') || a.name.localeCompare(b.name));
  const highest = Math.min(stack?.max_belt_stack_size ?? 1, research.length + 1);
  const stacker = highest > 1 ? { ...arms(['stack-inserter'])[0], max: highest, research: research.slice(0, highest - 1).map(t => t[1]) } : null;
  const pole = proto('medium-electric-pole'), pipe = proto('pipe-to-ground');
  if (!belts.length || !pole || !pipe) return null;
  const shape = {};
  for (const id of Object.keys(machines)) {
    const p = proto(id), [[x0, y0], [x1, y1]] = p.collision_box;
    const w = Math.ceil(x1 - x0), h = Math.ceil(y1 - y0);
    const ports = (type) => (p.fluid_boxes ?? []).filter(b => b.production_type === type)
      .map(b => b.pipe_connections.map(c => ({ x: Math.floor(c.position[0] + w / 2), y: Math.floor(c.position[1] + h / 2), d: c.direction / 4 }))[0]);
    const fuel = p.energy_source?.type === 'burner' && FUEL[p.energy_source.fuel_categories?.[0]];
    shape[id] = { w, h, type: p.type, electric: p.energy_source?.type === 'electric', in: ports('input'), out: ports('output') };
    if (fuel && M.items.get(fuel)?.fuel) shape[id].fuel = { key: `item:${fuel}`, value: M.items.get(fuel).fuel.value };
  }
  // Recipes that name a machine's fluid box instead of taking the next one.
  const boxes = {};
  for (const id of Object.keys(recipes)) {
    const { ingredients, results } = M.recipes.get(id).proto;
    for (const [side, list] of [['in', ingredients], ['out', results]]) for (const f of Array.isArray(list) ? list : []) if (f.fluidbox_index) ((boxes[id] ??= {})[side] ??= {})[`fluid:${f.name}`] = f.fluidbox_index - 1;
  }
  // Recipes and machines that only work in some places, and where.
  const usual = Object.fromEntries(Object.values(M.raw['surface-property'] ?? {}).map(p => [p.name, p.default_value]));
  const places = [...Object.values(M.raw.planet ?? {}), ...Object.values(M.raw.surface ?? {})].map(p => [p.name, { ...usual, ...p.surface_properties }]);
  const where = {};
  for (const [kind, ids, get] of [['machine', machines, proto], ['recipe', recipes, id => M.recipes.get(id).proto]]) for (const id of Object.keys(ids)) {
    const rules = get(id).surface_conditions;
    if (rules?.length) where[`${kind}:${id}`] = places.filter(([, has]) => rules.every(c => has[c.property] >= (c.min ?? -Infinity) && has[c.property] <= (c.max ?? Infinity))).map(p => p[0]);
  }
  return {
    stacker, small: Object.fromEntries([...M.items.values()].filter(i => i.stack < highest).map(i => [`item:${i.id}`, i.stack])),
    where, belts, near: arms(['inserter', 'fast-inserter']), far: arms(['long-handed-inserter']), machines: shape, boxes,
    pole: { name: 'medium-electric-pole', supply: Math.floor(pole.supply_area_distance), wire: pole.maximum_wire_distance },
    pipeReach: pipe.fluid_box.pipe_connections.find(c => c.max_underground_distance)?.max_underground_distance ?? 10,
    // A pipeline longer than this stops working; some is left for the pipes that connect to it.
    pipeExtent: (M.raw['utility-constants']?.default?.default_pipeline_extent ?? 320) - 40,
    parts: Object.fromEntries([...belts.flatMap(b => [b.belt, b.underground, b.splitter]), 'inserter', 'fast-inserter', 'long-handed-inserter', ...(stacker ? ['stack-inserter'] : []), 'medium-electric-pole', 'pipe', 'pipe-to-ground']
      .map(id => [id, { n: M.entities.get(id)?.title ?? id, ic: iconUrl('entity', id) }])),
    spoils: [...M.items.values()].filter(i => i.spoilTicks).map(i => `item:${i.id}`),
  };
}

export function buildCalcData(M, iconUrl = () => null) {
  const key = (t, n) => `${t === 'fluid' ? 'fluid' : 'item'}:${n}`;
  const items = {};
  for (const it of M.items.values()) items[key('item', it.id)] = { n: it.title, ic: iconUrl('item', it.id), dlc: it.dlc ? 1 : 0 };
  for (const f of M.fluids.values()) items[key('fluid', f.id)] = { n: f.title, ic: iconUrl('fluid', f.id), dlc: f.dlc ? 1 : 0 };
  const recipes = {};
  let o = 0;
  const sorted = [...M.recipes.values()].filter(r => !r.recycling && !r.hidden && r.ingredients.length + r.results.length > 0)
    .sort((a, b) => (a.order || '').localeCompare(b.order || '') || a.id.localeCompare(b.id));
  for (const r of sorted) {
    if (r.categories.every(c => c === 'parameters' || c === 'hand-crafting')) continue;
    recipes[r.id] = {
      n: r.title, t: r.time, cats: r.categories, in: r.ingredients.map(i => [key(i.type, i.name), i.amount]),
      out: r.results.map(x => [key(x.type, x.name), +x.expected.toPrecision(8), x.ignoredProd || 0]), p: r.allowProd ? 1 : 0, mp: r.maxProd, o: o++, en: r.enabled ? 1 : 0,
      b: /^(empty|fill)-.*-barrel$/.test(r.id) ? 1 : 0, main: r.main ? key(r.main.type, r.main.name) : null, dlc: r.dlc ? 1 : 0,
    };
  }
  const machines = {}, drills = {}, mining = {}, cats = new Set();
  const mach = e => ({ n: e.title, ic: iconUrl('entity', e.id), w: e.f.power && e.f.energyType === 'electric' ? e.f.power : (e.f.power || 0), burner: e.f.energyType === 'burner' ? 1 : 0, slots: e.f.slots || 0, bp: e.f.baseProd || 0, allowed: e.f.allowed || ['speed', 'consumption', 'productivity', 'pollution', 'quality'], dlc: e.dlc ? 1 : 0 });
  for (const k of ['assembling-machines', 'furnaces', 'rockets']) for (const e of M.kinds.get(k).entities) {
    if (!e.f.craftSpeed || !e.f.cats) continue;
    machines[e.id] = { ...mach(e), s: e.f.craftSpeed, cats: e.f.cats.filter(c => c !== 'parameters') };
    e.f.cats.forEach(c => cats.add(c));
  }
  for (const e of M.kinds.get('mining-drills').entities) {
    if (e.f.miningSpeed) drills[e.id] = { ...mach(e), s: e.f.miningSpeed, cats: e.f.resCats || [] };
  }
  const offshore = M.entities.get('offshore-pump');
  if (offshore) { drills[offshore.id] = { ...mach(offshore), s: 1, cats: [] }; mining['fluid:water'] = { pump: offshore.id, rate: offshore.f.pump || 1200 }; }
  const rawDefault = new Set(['fluid:water']);
  for (const e of M.kinds.get('resources').entities) {
    const m = e.proto.minable; if (!m) continue;
    const results = m.results ?? (m.result ? [{ name: m.result, type: 'item' }] : []);
    for (const r of results) {
      const k = key(r.type ?? 'item', r.name);
      if ((r.type ?? 'item') === 'item' || k === 'fluid:crude-oil') rawDefault.add(k);
      if ((r.type ?? 'item') === 'item' && !m.required_fluid_unused && !mining[k]) mining[k] = { time: m.mining_time ?? 1, cat: e.proto.category ?? 'basic-solid' };
    }
  }
  const modules = {};
  for (const m of M.modules) {
    const e = m.effect;
    modules[m.item.id] = { n: m.item.title, ic: iconUrl('item', m.item.id), speed: e.speed || 0, cons: e.consumption || 0, prod: e.productivity || 0, pol: e.pollution || 0, qual: e.quality || 0, cat: m.category, tier: m.tier };
  }
  const bp = M.entities.get('beacon')?.proto;
  const beacon = bp ? { eff: bp.distribution_effectivity ?? 1.5, slots: bp.module_slots ?? 2, profile: (bp.profile ?? []).slice(0, 64), allowed: bp.allowed_effects ?? [] } : null;
  const defaultsMachine = {};
  for (const [c, id] of Object.entries(DEFAULT_MACHINE)) if (machines[id]?.cats.includes(c)) defaultsMachine[c] = id;
  return {
    items, recipes, machines, drills, bp: blueprintData(M, machines, recipes, iconUrl), mining, modules, beacon, rawDefault: [...rawDefault], categories: [...cats].sort(),
    quality: M.qualities.map(q => ({ id: q.id, n: q.title, level: q.level, ic: iconUrl('quality', q.id) })),
    defaults: { machine: defaultsMachine, drill: { 'basic-solid': drills['electric-mining-drill'] ? 'electric-mining-drill' : null } },
  };
}
