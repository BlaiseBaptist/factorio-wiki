/* Production calculator maths (pure; shared by the browser UI and node tests).
 * Rates are items (or fluid units) per SECOND everywhere in here; the UI converts.
 * data: see gen/calcdata.mjs. Keys are "item:<name>" / "fluid:<name>".
 */
(function (root) {
  'use strict';
  const cache = new WeakMap();

  function index(data) {
    let ix = cache.get(data);
    if (ix) return ix;
    ix = { byOut: {} };
    for (const [id, r] of Object.entries(data.recipes)) for (const [k] of r.out) (ix.byOut[k] ||= []).push(id);
    for (const l of Object.values(ix.byOut)) l.sort((a, b) => data.recipes[a].o - data.recipes[b].o);
    ix.raw = new Set(data.rawDefault || []);
    cache.set(data, ix);
    return ix;
  }
  const recipesFor = (data, key) => index(data).byOut[key] || [];
  const isRawDefault = (data, key) => index(data).raw.has(key) || !recipesFor(data, key).length;

  /** Preferred recipe for an item: same-named recipe, then recipes where it is the main product, then the first. */
  function defaultRecipe(data, key) {
    const all = recipesFor(data, key);
    if (!all.length) return null;
    const rs = all.filter(id => !data.recipes[id].b).length ? all.filter(id => !data.recipes[id].b) : all; // barrel (un)filling is a last resort
    const name = key.slice(key.indexOf(':') + 1);
    return rs.find(id => id === name) || rs.find(id => data.recipes[id].main === key && data.recipes[id].en) || rs.find(id => data.recipes[id].main === key) || rs[0];
  }

  /** Machines that can run a recipe (any shared category). */
  function machinesFor(data, rid) {
    const r = data.recipes[rid];
    return Object.keys(data.machines).filter(m => data.machines[m].cats.some(c => r.cats.includes(c)));
  }

  /** Chosen machine for a recipe: per-recipe override, else per-category choice (first category that has one), else the best speed. */
  function machineFor(data, rid, opts = {}) {
    const r = data.recipes[rid];
    const ov = opts.recipeMachine && opts.recipeMachine[rid];
    if (ov && data.machines[ov] && machinesFor(data, rid).includes(ov)) return ov;
    for (const c of r.cats) {
      const pick = (opts.machines && opts.machines[c]) || (data.defaults && data.defaults.machine && data.defaults.machine[c]);
      if (pick && data.machines[pick] && data.machines[pick].cats.includes(c)) return pick;
    }
    const all = machinesFor(data, rid).sort((a, b) => data.machines[b].s - data.machines[a].s);
    return all[0] || null;
  }

  const sum = (arr, f) => arr.reduce((a, x) => a + f(x), 0);

  /**
   * Effective multipliers for one machine running one recipe.
   * Returns { speed (crafting speed incl. quality/modules/beacons), prod (extra output fraction), cons (power multiplier) }.
   */
  function effects(data, machine, recipe, opts = {}) {
    const m = typeof machine === 'string' ? data.machines[machine] || (data.drills && data.drills[machine]) : machine;
    const q = opts.quality || 0;
    let sp = 0, pr = (m.bp || 0), co = 0;
    const slots = m.slots || 0;
    const mod = opts.module && data.modules[opts.module];
    const allowed = new Set(m.allowed || ['speed', 'consumption', 'productivity', 'pollution', 'quality']);
    const prodOk = recipe ? !!recipe.p : true;
    if (mod && slots) {
      const usable = !((mod.prod || 0) > 0 && (!prodOk || !allowed.has('productivity')));
      if (usable) {
        const n = opts.moduleCount == null ? slots : Math.min(slots, opts.moduleCount);
        if (allowed.has('speed')) sp += n * (mod.speed || 0);
        if (allowed.has('consumption')) co += n * (mod.cons || 0);
        if (allowed.has('productivity')) pr += n * (mod.prod || 0);
      }
    }
    const b = opts.beacons;
    if (b && b.count > 0 && b.module && data.beacon) {
      const bm = data.modules[b.module];
      if (bm) {
        const prof = data.beacon.profile || [];
        const factor = b.count * (prof[Math.min(b.count, prof.length) - 1] ?? 1 / Math.sqrt(b.count)) * data.beacon.eff * (b.slots == null ? data.beacon.slots : b.slots);
        if (allowed.has('speed')) sp += factor * (bm.speed || 0);
        if (allowed.has('consumption')) co += factor * (bm.cons || 0);
      }
    }
    const maxProd = recipe ? (recipe.mp ?? 3) : 3;
    return {
      speed: m.s * (1 + 0.3 * q) * Math.max(0.2, 1 + sp),
      prod: Math.min(Math.max(pr, 0), maxProd),
      cons: Math.max(0.2, 1 + co),
    };
  }

  /** Output amount of `key` per craft, honouring productivity (ignored_by_productivity part is not boosted). */
  function outPerCraft(recipe, key, prod) {
    return sum(recipe.out.filter(o => o[0] === key), o => ((o[1] - (o[2] || 0)) * (1 + prod)) + (o[2] || 0));
  }

  /**
   * Build the production tree.
   * opts: { targets:[{key, rate}], recipes:{key:recipeId}, raw:{key:bool}, machines:{category:machineId},
   *         recipeMachine:{recipeId:machineId}, module, moduleCount, beacons:{count,module,slots}, quality, drill }
   */
  function solve(data, opts) {
    const rec = {}, raw = {}, by = {};
    const roots = [];
    function build(key, rate, path) {
      const info = data.items[key] || {};
      const node = { key, name: info.n || key, rate, children: [] };
      const forcedRaw = opts.raw && opts.raw[key];
      const rids = recipesFor(data, key);
      const wantRaw = forcedRaw === true || (forcedRaw !== false && isRawDefault(data, key));
      if (!rids.length || wantRaw || path.has(key)) {
        node.raw = true;
        if (path.has(key) && !wantRaw) node.loop = true;
        raw[key] = (raw[key] || 0) + rate;
        return node;
      }
      let rid = opts.recipes && opts.recipes[key];
      if (!rid || !rids.includes(rid)) rid = defaultRecipe(data, key);
      const r = data.recipes[rid];
      const mid = machineFor(data, rid, opts);
      node.recipe = rid; node.alternatives = rids; node.machine = mid;
      const m = mid ? data.machines[mid] : null;
      const eff = m ? effects(data, m, r, opts) : { speed: 1, prod: 0, cons: 1 };
      const per = outPerCraft(r, key, eff.prod);
      const crafts = rate / per;
      const exact = m ? crafts * r.t / eff.speed : 0;
      Object.assign(node, { crafts, machines: exact, speed: eff.speed, prod: eff.prod, cons: eff.cons, noMachine: !m });
      const row = rec[rid] || (rec[rid] = { recipe: rid, machine: mid, crafts: 0, exact: 0, speed: eff.speed, prod: eff.prod, power: 0 });
      row.crafts += crafts; row.exact += exact;
      if (m && m.w && !m.burner) row.power += exact * m.w * eff.cons;
      for (const o of r.out) if (o[0] !== key) { by[o[0]] = (by[o[0]] || 0) + crafts * outPerCraft(r, o[0], eff.prod); }
      const next = new Set(path); next.add(key);
      for (const [k, a] of r.in) node.children.push(build(k, a * crafts, next));
      return node;
    }
    for (const t of opts.targets || []) if (t.rate > 0) roots.push(build(t.key, t.rate, new Set()));
    // an item that is both a byproduct and a target/ingredient is simply shown as surplus; no re-use is assumed
    const recipes = Object.values(rec).map(x => ({ ...x, count: x.machine ? Math.ceil(x.exact - 1e-9) : 0 }));
    const machineTotals = {};
    for (const x of recipes) if (x.machine) machineTotals[x.machine] = (machineTotals[x.machine] || 0) + x.count;
    const rawList = Object.entries(raw).map(([key, rate]) => ({ key, rate, ...miningFor(data, key, rate, opts) })).sort((a, b) => b.rate - a.rate);
    const power = sum(recipes, x => x.power) + sum(rawList, x => x.power || 0);
    return { roots, recipes, raw: rawList, byproducts: Object.entries(by).map(([key, rate]) => ({ key, rate })), machineTotals, power };
  }

  /** How many drills / pumps would supply `rate` of a raw resource. */
  function miningFor(data, key, rate, opts) {
    const mi = data.mining && data.mining[key];
    if (!mi) return {};
    if (mi.pump) { const m = data.drills[mi.pump]; return { drill: mi.pump, drills: rate / mi.rate, drillsCeil: Math.ceil(rate / mi.rate - 1e-9), power: m && m.w ? Math.ceil(rate / mi.rate - 1e-9) * m.w : 0 }; }
    const id = (opts.drills && opts.drills[mi.cat]) || (opts.drill && data.drills[opts.drill] && data.drills[opts.drill].cats.includes(mi.cat) ? opts.drill : null)
      || (data.defaults && data.defaults.drill && data.defaults.drill[mi.cat]) || Object.keys(data.drills).find(d => data.drills[d].cats.includes(mi.cat));
    const d = id && data.drills[id];
    if (!d) return {};
    const e = effects(data, d, null, { ...opts, quality: 0 });
    const perDrill = (d.s * (e.speed / d.s) / mi.time) * (1 + e.prod);
    const n = rate / perDrill;
    return { drill: id, drills: n, drillsCeil: Math.ceil(n - 1e-9), power: d.w && !d.burner ? Math.ceil(n - 1e-9) * d.w * e.cons : 0 };
  }

  const api = { recipesFor, defaultRecipe, isRawDefault, machinesFor, machineFor, effects, outPerCraft, solve, miningFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.FCalc = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
