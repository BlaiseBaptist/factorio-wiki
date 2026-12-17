// Compact JSON the calculator needs (non-recycling recipes, machines, modules, beacon, mining).
import { parseEnergy } from './model.mjs';

const DEFAULT_MACHINE = {
  crafting: 'assembling-machine-2', 'advanced-crafting': 'assembling-machine-2', 'crafting-with-fluid': 'assembling-machine-2', smelting: 'electric-furnace',
  chemistry: 'chemical-plant', 'oil-processing': 'oil-refinery', centrifuging: 'centrifuge', 'rocket-building': 'rocket-silo', metallurgy: 'foundry',
  organic: 'biochamber', crushing: 'crusher', electromagnetics: 'electromagnetic-plant', cryogenics: 'cryogenic-plant', recycling: 'recycler',
  'captive-spawner-process': 'captive-biter-spawner',
};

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
    items, recipes, machines, drills, mining, modules, beacon, rawDefault: [...rawDefault], categories: [...cats].sort(),
    quality: M.qualities.map(q => ({ id: q.id, n: q.title, level: q.level, ic: iconUrl('quality', q.id) })),
    defaults: { machine: defaultsMachine, drill: { 'basic-solid': drills['electric-mining-drill'] ? 'electric-mining-drill' : null } },
  };
}
