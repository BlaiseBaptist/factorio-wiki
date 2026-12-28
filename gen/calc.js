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
   * Minimise cost.x subject to A.x = d, x >= 0 (primal simplex, Bland's rule so it cannot cycle).
   * cols: [{ a: {row: coefficient}, cost: [tier0, tier1, ...] }], earlier cost tiers strictly dominate later ones.
   * basis: one starting column per row, together an identity matrix. d >= 0.
   */
  function simplex(cols, d, basis) {
    const EPS = 1e-9, n = cols.length, tiers = cols[0].cost.length;
    const T = d.map((v, i) => { const row = new Float64Array(n + 1); cols.forEach((c, j) => { row[j] = c.a[i] || 0; }); row[n] = v; return row; });
    const Z = Array.from({ length: tiers }, (_, t) => {
      const z = Float64Array.from([...cols.map(c => c.cost[t]), 0]);
      basis.forEach((b, i) => { const f = cols[b].cost[t]; if (f) for (let j = 0; j <= n; j++) z[j] -= f * T[i][j]; });
      return z;
    });
    const improves = j => { for (const z of Z) { if (z[j] < -EPS) return true; if (z[j] > EPS) return false; } return false; };
    for (let it = 0; it < 20000; it++) {
      let e = 0; while (e < n && !improves(e)) e++;
      if (e === n) break;
      let l = -1, best = Infinity;
      for (let i = 0; i < T.length; i++) if (T[i][e] > 1e-7) { // dividing by anything smaller magnifies rounding errors
        const q = T[i][n] / T[i][e];
        if (l < 0 || q < best - 1e-12 || (q <= best + 1e-12 && basis[i] < basis[l])) { best = Math.min(best, q); l = i; }
      }
      if (l < 0) break;
      const pr = T[l], pv = pr[e];
      for (let j = 0; j <= n; j++) pr[j] /= pv;
      for (const row of [...T, ...Z]) if (row !== pr && row[e]) { const f = row[e]; for (let j = 0; j <= n; j++) row[j] -= f * pr[j]; row[e] = 0; }
      basis[l] = e;
    }
    const x = new Array(n).fill(0);
    basis.forEach((b, i) => { x[b] = Math.max(0, T[i][n]); });
    return x;
  }

  /**
   * Balance every item over the chosen recipes, so byproducts are used before anything more is made and loops feed themselves.
   * uses: { recipeId: { net: {key: net output per craft}, owns: [keys this recipe was chosen for] } }
   * inLoop(key): the item is needed to make itself, so it is where a shortage may show up.
   * Returns { crafts: {recipeId: rate}, supply: {key: rate from outside}, surplus: {key: rate} }.
   */
  function balance(uses, targets, isRaw, inLoop) {
    const scale = Math.max(0, ...Object.values(targets));
    const keys = [...new Set([...Object.keys(targets), ...Object.values(uses).flatMap(u => Object.keys(u.net))])];
    if (!scale) return { crafts: {}, supply: {}, surplus: {} };
    const row = Object.fromEntries(keys.map((k, i) => [k, i]));
    // Each recipe runs exactly as much as one item it was chosen for needs, or not at all when byproducts already cover them.
    // Usually there is one way to do that; where recipes share outputs, take the way that misses least, then
    // runs the fewest recipes (reuses the most), then needs the least raw input. Sorted, so ties don't depend on the order of the outputs.
    const made = {};
    for (const u of Object.values(uses)) for (const k in u.net) if (u.net[k] > 0) made[k] = (made[k] || 0) + 1;
    const modes = Object.entries(uses).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([id, u]) => [id, [...[...u.owns].sort(), ...(u.owns.every(k => made[k] > (u.net[k] > 0 ? 1 : 0)) ? [null] : [])]]);
    const looped = new Set(keys.filter(k => !isRaw(k) && inLoop(k)));
    const attempt = pick => {
      const ids = Object.keys(uses).filter(id => pick[id] !== null), exact = new Set(Object.values(pick));
      const size = ids.map(id => Math.max(1e-12, ...Object.values(uses[id].net).map(Math.abs)));
      const cols = ids.map((id, i) => ({ a: Object.fromEntries(Object.entries(uses[id].net).map(([k, v]) => [row[k], v / size[i]])), cost: [0, 0, 0] }));
      // Cost tiers: outside supply of things the chain can make, then of loops that cannot feed themselves, then raw input.
      for (const k of keys) cols.push({ a: { [row[k]]: 1 }, cost: isRaw(k) ? [0, 0, 1] : looped.has(k) ? [0, 1, 0] : [1, 0, 0] });
      const spare = keys.filter(k => !exact.has(k));
      for (const k of spare) cols.push({ a: { [row[k]]: -1 }, cost: [0, 0, 0] });
      const x = simplex(cols, keys.map(k => (targets[k] || 0) / scale), keys.map((_, i) => ids.length + i));
      const read = (names, from, f = () => 1) => Object.fromEntries(names.map((k, i) => [k, x[from + i] > 1e-9 ? x[from + i] * scale / f(i) : 0]));
      const supply = read(keys, ids.length), crafts = read(ids, 0, i => size[i]);
      const from = f => sum(keys.filter(f), k => supply[k]) / scale;
      const rank = [from(k => !isRaw(k) && !looped.has(k)), from(k => looped.has(k)), ids.filter(id => crafts[id] > 0).length, from(isRaw)];
      return { crafts, supply, surplus: read(spare, ids.length + keys.length), rank };
    };
    let best = null;
    const total = Math.min(512, modes.reduce((n, [, m]) => n * m.length, 1));
    for (let n = 0; n < total; n++) {
      let c = n;
      const res = attempt(Object.fromEntries(modes.map(([id, m]) => { const v = m[c % m.length]; c = Math.floor(c / m.length); return [id, v]; })));
      if (!best || (best.rank.map((v, i) => v - res.rank[i]).find(d => Math.abs(d) > 1e-7) || 0) > 0) best = res;
    }
    return best;
  }

  /**
   * Solve the chain: totals come from balance(); the tree splits them over the places each item is used.
   * opts: { targets:[{key, rate}], recipes:{key:recipeId}, raw:{key:bool}, machines:{category:machineId},
   *         recipeMachine:{recipeId:machineId}, module, moduleCount, beacons:{count,module,slots}, quality, drill }
   */
  function solve(data, opts) {
    const targets = (opts.targets || []).filter(t => t.rate > 0);
    const isRaw = key => {
      const forced = opts.raw && opts.raw[key];
      return !recipesFor(data, key).length || forced === true || (forced !== false && isRawDefault(data, key));
    };
    const chosen = {}, uses = {};
    const visit = key => {
      if (chosen[key] || isRaw(key)) return;
      let rid = opts.recipes && opts.recipes[key];
      if (!rid || !recipesFor(data, key).includes(rid)) rid = defaultRecipe(data, key);
      chosen[key] = rid;
      if (uses[rid]) { uses[rid].owns.push(key); return; }
      const r = data.recipes[rid], mid = machineFor(data, rid, opts), m = mid ? data.machines[mid] : null;
      const eff = m ? effects(data, m, r, opts) : { speed: 1, prod: 0, cons: 1 };
      const net = {};
      for (const k of new Set(r.out.map(o => o[0]))) net[k] = outPerCraft(r, k, eff.prod);
      for (const [k, a] of r.in) net[k] = (net[k] || 0) - a;
      uses[rid] = { r, mid, m, eff, net, owns: [key] };
      for (const [k] of r.in) visit(k);
    };
    const want = {};
    for (const t of targets) { want[t.key] = (want[t.key] || 0) + t.rate; visit(t.key); }
    const inLoop = key => {
      const seen = new Set(), todo = [key];
      while (todo.length) {
        const rid = chosen[todo.pop()];
        for (const [k] of rid ? uses[rid].r.in : []) {
          if (k === key) return true;
          if (!seen.has(k)) { seen.add(k); todo.push(k); }
        }
      }
      return false;
    };
    const { crafts: runs, supply, surplus } = balance(uses, want, isRaw, inLoop);

    const demand = { ...want };
    for (const [rid, u] of Object.entries(uses)) for (const [k, v] of Object.entries(u.net)) if (v < 0) demand[k] = (demand[k] || 0) - v * (runs[rid] || 0);
    const leftover = (rate, share) => 1 - share > 1e-6 ? rate * (1 - share) : 0;
    // A recipe chosen for several items is shown under the one that sets how often it runs; the others are its byproducts.
    const driver = rid => uses[rid].owns.find(k => !(surplus[k] > 0)) || uses[rid].owns[0];
    function build(key, rate, path) {
      const node = { key, name: (data.items[key] || {}).n || key, rate, children: [] };
      const rid = chosen[key];
      if (!rid || path.has(key)) {
        node.raw = true;
        if (rid) node.loop = true;
        else node.reused = leftover(rate, (supply[key] || 0) / demand[key]);
        return node;
      }
      const { r, mid, m, eff, net } = uses[rid];
      const own = net[key] > 0 && key === driver(rid) ? (runs[rid] || 0) * net[key] : 0;
      const share = demand[key] > 0 ? Math.min(1, own / demand[key]) : 0;
      if (!share && supply[key] > 0) { Object.assign(node, { raw: true, unmade: true, recipe: rid, alternatives: recipesFor(data, key) }); return node; } // the chosen recipe eats as much as it makes
      const crafts = share ? rate * share / net[key] : 0;
      const reused = leftover(rate, share);
      Object.assign(node, { recipe: rid, alternatives: recipesFor(data, key), machine: mid, crafts, reused, machines: m ? crafts * r.t / eff.speed : 0,
        speed: eff.speed, prod: eff.prod, cons: eff.cons, noMachine: !m });
      const next = new Set(path); next.add(key);
      if (crafts) for (const [k, a] of r.in) {
        const need = k === key ? a : Math.max(0, -net[k]); // what the recipe gives back is not needed from elsewhere
        if (need) node.children.push(build(k, need * crafts, next));
      }
      return node;
    }
    const roots = targets.map(t => build(t.key, t.rate, new Set()));
    const recipes = Object.entries(uses).filter(([rid]) => runs[rid] > 0).map(([rid, { r, mid, m, eff }]) => {
      const crafts = runs[rid], exact = m ? crafts * r.t / eff.speed : 0;
      return { recipe: rid, machine: mid, crafts, exact, speed: eff.speed, prod: eff.prod, power: m && m.w && !m.burner ? exact * m.w * eff.cons : 0, count: mid ? Math.ceil(exact - 1e-9) : 0 };
    });
    const machineTotals = {};
    for (const x of recipes) if (x.machine) machineTotals[x.machine] = (machineTotals[x.machine] || 0) + x.count;
    const nonZero = o => Object.entries(o).filter(([, rate]) => rate > 0);
    const rawList = nonZero(supply).map(([key, rate]) => ({ key, rate, ...miningFor(data, key, rate, opts) })).sort((a, b) => b.rate - a.rate);
    const power = sum(recipes, x => x.power) + sum(rawList, x => x.power || 0);
    return { roots, recipes, raw: rawList, byproducts: nonZero(surplus).map(([key, rate]) => ({ key, rate })), machineTotals, power };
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
