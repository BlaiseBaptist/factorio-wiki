// Derived per-entity stats (comparison-table features, ammo damage, module effects).
import { parseEnergy, fmtSI, fmtNum, findDamage } from './model.mjs';

const num = v => (typeof v === 'number' && isFinite(v) ? v : null);
const sizeOf = p => {
  if (p.tile_width && p.tile_height) return [p.tile_width, p.tile_height];
  const b = p.collision_box; if (!Array.isArray(b) || b.length < 2) return null;
  return [Math.max(1, Math.ceil(b[1][0] - b[0][0] - 0.0001)), Math.max(1, Math.ceil(b[1][1] - b[0][1] - 0.0001))];
};

/** key -> [label, formatter name, unit/extra]. Order here is the order of rows on entity pages. */
export const FIELDS = {
  health: ['Health', 'int'], size: ['Size', 'size'], craftSpeed: ['Crafting speed', 'num'], power: ['Power / heat', 'power'], drain: ['Drain', 'power'],
  energyType: ['Energy source', 'str'], fuelCats: ['Fuel categories', 'list'], effectivity: ['Efficiency', 'pct'], pollution: ['Pollution', 'per-min'],
  slots: ['Module slots', 'int'], baseProd: ['Base productivity', 'pct'], allowed: ['Allowed module effects', 'list'], cats: ['Crafting categories', 'list'],
  miningSpeed: ['Mining speed', 'num'], area: ['Mining area', 'size'], resCats: ['Resource categories', 'list'], drainPct: ['Resource drain', 'pct-raw'],
  labSpeed: ['Research speed', 'num'], inputs: ['Science pack inputs', 'list'],
  beltSpeed: ['Belt speed', 'items-s'], maxDist: ['Max. length', 'int'],
  swings: ['Rotation speed', 'deg-s'], handBonus: ['Hand stack size bonus', 'int'], filters: ['Filter slots', 'int'], energyMove: ['Energy / movement', 'energy'],
  wire: ['Wire reach', 'tiles'], supply: ['Supply area', 'size'], beaconEff: ['Distribution efficiency', 'num'], beaconRange: ['Range', 'size'],
  production: ['Power output', 'power'], capacity: ['Energy capacity', 'energy'], fluidUse: ['Fluid consumption', 'per-s'], maxTemp: ['Max. temperature', 'temp'], targetTemp: ['Target temperature', 'temp'], neighbour: ['Neighbor bonus', 'num'],
  inv: ['Inventory slots', 'int'], radiusC: ['Construction radius', 'tiles'], radiusL: ['Logistics radius', 'tiles'], robotSlots: ['Robot slots', 'int'], matSlots: ['Repair slots', 'int'],
  speedTiles: ['Speed', 'tiles-s'], payload: ['Payload', 'int'], pump: ['Pumping speed', 'per-s'], volume: ['Storage volume', 'int'],
  maxSpeedKmh: ['Max speed', 'kmh'], weight: ['Weight', 'int'], braking: ['Braking force', 'int'], maxPower: ['Max power', 'power'],
  range: ['Range', 'tiles'], minRange: ['Minimum range', 'tiles'], shots: ['Shooting speed', 'per-s'], ammoCat: ['Ammo category', 'str'], dmgMod: ['Damage modifier', 'num'], dps: ['Base DPS (energy/fluid)', 'num'], rotation: ['Rotation speed', 'deg-s'],
  miningTime: ['Mining time', 'sec'], resCat: ['Resource category', 'str'], infinite: ['Infinite resource', 'str'], moveSpeed: ['Movement speed', 'tiles-s'],
  territory: ['Territory radius', 'tiles'], reveal: ['Sector reveal range', 'int'], minable: ['Mining time', 'num'],
};

export function fmtField(kind, v) {
  if (v == null) return '';
  switch (kind) {
    case 'int': return String(Math.round(v));
    case 'num': return fmtNum(v, 4);
    case 'size': return Array.isArray(v) ? `${v[0]}×${v[1]}` : String(v);
    case 'power': return fmtSI(v, 'W');
    case 'energy': return fmtSI(v, 'J');
    case 'pct': return `${fmtNum(v * 100, 4)}%`;
    case 'pct-raw': return `${fmtNum(v, 4)}%`;
    case 'items-s': return `${fmtNum(v, 4)} items/s`;
    case 'per-s': return `${fmtNum(v, 4)} /s`;
    case 'per-min': return `${fmtNum(v, 4)} /min`;
    case 'tiles': return `${fmtNum(v, 4)} tiles`;
    case 'tiles-s': return `${fmtNum(v, 4)} tiles/s`;
    case 'sec': return `${fmtNum(v, 4)} s`;
    case 'deg-s': return `${fmtNum(v, 4)}°/s`;
    case 'kmh': return `${fmtNum(v, 4)} km/h`;
    case 'temp': return `${fmtNum(v, 4)} °C`;
    case 'list': return Array.isArray(v) ? v.join(', ') : String(v);
    default: return String(v);
  }
}
/** Numeric sort value for a feature (arrays like size sort by area). */
export const sortValue = v => Array.isArray(v) && v.length === 2 && typeof v[0] === 'number' ? v[0] * v[1] : typeof v === 'number' ? v : '';

export const KIND_COLS = {
  'assembling-machines': ['craftSpeed', 'power', 'slots', 'baseProd', 'size', 'pollution', 'health'],
  furnaces: ['craftSpeed', 'power', 'slots', 'size', 'pollution', 'health'],
  'mining-drills': ['miningSpeed', 'power', 'area', 'size', 'slots', 'pollution', 'health'],
  agriculture: ['power', 'size', 'health'],
  labs: ['labSpeed', 'power', 'slots', 'size', 'health'],
  belts: ['beltSpeed', 'maxDist', 'health'],
  inserters: ['swings', 'handBonus', 'filters', 'energyMove', 'drain', 'health'],
  'power-producers': ['production', 'power', 'capacity', 'fluidUse', 'size', 'health'],
  poles: ['wire', 'supply', 'size', 'health'],
  turrets: ['range', 'minRange', 'shots', 'dps', 'ammoCat', 'size', 'health'],
  beacons: ['beaconEff', 'slots', 'beaconRange', 'power', 'size', 'health'],
  rockets: ['size', 'power', 'inv', 'health'],
  pipes: ['pump', 'volume', 'size', 'health'],
  storage: ['inv', 'radiusC', 'radiusL', 'speedTiles', 'payload', 'size', 'health'],
  trains: ['maxPower', 'maxSpeedKmh', 'weight', 'braking', 'inv', 'health'],
  vehicles: ['power', 'inv', 'weight', 'health'],
  circuits: ['power', 'size', 'health'],
  defense: ['size', 'health'],
  resources: ['miningTime', 'resCat', 'infinite'],
  enemies: ['health', 'moveSpeed', 'range', 'territory'],
  other: ['size', 'health'],
};

export function computeStats(M) {
  const raw = M.raw;
  const steam = M.fluids.get('steam');
  for (const e of M.entities.values()) {
    const p = e.proto, f = e.f;
    const set = (k, v) => { if (v != null && !(typeof v === 'number' && !isFinite(v)) && !(Array.isArray(v) && !v.length)) f[k] = v; };
    set('health', num(p.max_health));
    set('size', p.type === 'resource' ? null : sizeOf(p));
    set('minable', num(p.minable?.mining_time));
    const es = p.energy_source;
    if (es && typeof es === 'object' && !Array.isArray(es)) {
      set('energyType', es.type);
      if (es.type === 'burner') { set('fuelCats', es.fuel_categories ?? (es.fuel_category ? [es.fuel_category] : null)); set('effectivity', num(es.effectivity)); }
      set('drain', parseEnergy(es.drain));
      set('pollution', num(es.emissions_per_minute?.pollution));
      if (p.type === 'accumulator') set('capacity', parseEnergy(es.buffer_capacity));
    }
    set('power', parseEnergy(p.energy_usage ?? p.energy_consumption ?? p.consumption ?? p.active_energy_usage ?? p.power_input));
    set('slots', num(p.module_slots) || null);
    set('baseProd', num(p.effect_receiver?.base_effect?.productivity));
    set('allowed', p.allowed_effects);
    set('craftSpeed', num(p.crafting_speed));
    set('cats', p.crafting_categories);
    set('miningSpeed', num(p.mining_speed));
    if (p.type === 'mining-drill') { const n = Math.ceil((p.resource_searching_radius ?? 0) * 2 - 0.0001); set('area', n ? [n, n] : null); set('resCats', p.resource_categories); set('drainPct', num(p.resource_drain_rate_percent) ?? 100); }
    set('labSpeed', num(p.researching_speed)); set('inputs', p.inputs?.map(n => M.items.get(n)?.title ?? n));
    if (['transport-belt', 'underground-belt', 'splitter', 'loader', 'loader-1x1', 'lane-splitter'].includes(p.type)) set('beltSpeed', num(p.speed) * 480);
    set('maxDist', num(p.max_distance));
    if (p.type === 'inserter') { set('swings', num(p.rotation_speed) != null ? p.rotation_speed * 60 * 360 : null); set('handBonus', num(p.stack_size_bonus)); set('filters', num(p.filter_count)); set('energyMove', parseEnergy(p.energy_per_movement)); }
    set('wire', num(p.maximum_wire_distance));
    if (p.type === 'electric-pole') { const s = num(p.supply_area_distance) * 2; set('supply', s ? [s, s] : null); }
    if (p.type === 'beacon') { const s = 3 + 2 * (p.supply_area_distance ?? 0); set('beaconRange', [s, s]); set('beaconEff', num(p.distribution_effectivity)); }
    set('production', parseEnergy(p.production));
    if (p.type === 'generator' && num(p.fluid_usage_per_tick)) {
      set('fluidUse', p.fluid_usage_per_tick * 60); set('maxTemp', num(p.maximum_temperature));
      const fl = M.fluids.get(p.fluid_box?.filter ?? 'steam') ?? steam;
      if (fl?.heatCap && p.maximum_temperature) set('production', p.fluid_usage_per_tick * 60 * fl.heatCap * (p.maximum_temperature - (fl.defaultTemp ?? 15)) * (p.effectivity ?? 1));
    }
    if (p.type === 'boiler') set('targetTemp', num(p.target_temperature));
    set('neighbour', num(p.neighbour_bonus));
    set('inv', num(p.inventory_size) ?? num(p.inventory_size_bonus));
    if (p.type === 'roboport') { set('radiusC', num(p.construction_radius)); set('radiusL', num(p.logistics_radius)); set('robotSlots', num(p.robot_slots_count)); set('matSlots', num(p.material_slots_count)); }
    if (/robot$/.test(p.type)) { set('speedTiles', num(p.speed) * 60); set('payload', num(p.max_payload_size)); }
    if (p.type === 'pump' || p.type === 'offshore-pump') set('pump', num(p.pumping_speed) * 60);
    set('volume', num(p.fluid_box?.volume) ?? num(p.capacity));
    if (p.type === 'locomotive') { set('maxPower', parseEnergy(p.max_power)); set('maxSpeedKmh', num(p.max_speed) * 216); set('weight', num(p.weight)); set('braking', num(p.braking_force)); }
    if (p.type === 'cargo-wagon' || p.type === 'fluid-wagon' || p.type === 'artillery-wagon') { set('weight', num(p.weight)); set('inv', num(p.inventory_size) ?? num(p.capacity)); }
    if (p.type === 'car' || p.type === 'spider-vehicle') { set('power', parseEnergy(p.consumption)); set('weight', num(p.weight)); }
    if (p.type === 'radar') set('reveal', num(p.max_distance_of_sector_revealed));
    const ap = p.attack_parameters;
    if (ap && typeof ap === 'object' && !Array.isArray(ap)) {
      set('range', num(ap.range)); set('minRange', num(ap.min_range)); if (num(ap.cooldown) > 0) set('shots', 60 / ap.cooldown);
      set('ammoCat', ap.ammo_category); set('dmgMod', num(ap.damage_modifier)); set('rotation', num(p.rotation_speed) != null ? p.rotation_speed * 60 * 360 : null);
      if (['electric-turret', 'fluid-turret'].includes(p.type) && ap.ammo_type) {
        const dmg = findDamage(ap.ammo_type, raw).total;
        if (dmg > 0 && f.shots) set('dps', dmg * (ap.damage_modifier ?? 1) * f.shots);
      }
    }
    if (p.type === 'resource') {
      set('miningTime', num(p.minable?.mining_time)); set('resCat', p.category ?? 'basic-solid'); set('infinite', p.infinite ? 'Yes (yield depletes to a minimum)' : null);
    }
    if (['unit', 'segmented-unit'].includes(p.type)) set('moveSpeed', num(p.movement_speed ?? p.patrolling_speed) * 60);
    set('territory', num(p.territory_radius));
    set('resistances_n', null);
    if (p.type === 'assembling-machine' && !f.power && p.energy_source?.type === 'burner') set('power', parseEnergy(p.energy_usage));
  }

  // ammo damage + turret compatibility
  M.ammo = [];
  for (const it of M.items.values()) {
    if (it.type !== 'ammo') continue;
    const p = it.proto;
    const types = Array.isArray(p.ammo_type) ? p.ammo_type : [p.ammo_type];
    const dmg = { total: 0, byType: {} };
    for (const t of types) { const d = findDamage(t?.action, raw); dmg.total += d.total; for (const [k, v] of Object.entries(d.byType)) dmg.byType[k] = (dmg.byType[k] ?? 0) + v; }
    const mag = p.magazine_size ?? 1;
    M.ammo.push({ item: it, category: p.ammo_category, magazine: mag, perShot: dmg.total, byType: dmg.byType, perItem: dmg.total * mag, rangeMod: types[0]?.range_modifier ?? null, cooldownMod: types[0]?.cooldown_modifier ?? null, dmgMod: types[0]?.damage_modifier ?? null });
  }
  for (const e of M.entities.values()) {
    const cat = e.f.ammoCat;
    if (cat && ['ammo-turret', 'fluid-turret', 'artillery-turret'].includes(e.type)) e.ammo = M.ammo.filter(a => a.category === cat);
  }
  // module effects
  M.modules = [...M.items.values()].filter(i => i.type === 'module').map(i => ({ item: i, category: i.proto.category, tier: i.proto.tier ?? 1, effect: i.proto.effect ?? {} }))
    .sort((a, b) => a.category.localeCompare(b.category) || a.tier - b.tier);
  return M;
}
