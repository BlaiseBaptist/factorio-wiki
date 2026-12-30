/* Turns a calculator setup into requests for the blueprint generator (packages/blueprint). Pure; shared by the page and tests. */
(function (root) {
  'use strict';
  const isFluid = k => k.startsWith('fluid:');

  /** Fluid boxes the game gives each of a recipe's fluids: spare boxes go to the first ones. */
  function assignPorts(boxes, flows, fixed) {
    const fluids = flows.filter(f => isFluid(f.key));
    if (fluids.some(f => fixed && fixed[f.key] != null)) {
      const taken = new Set(Object.values(fixed));
      const rest = boxes.filter((_, i) => !taken.has(i));
      for (const f of fluids) f.ports = fixed[f.key] != null ? [boxes[fixed[f.key]]].filter(Boolean) : rest.splice(0, 1);
      return;
    }
    let at = 0;
    fluids.forEach((f, i) => { const n = Math.ceil((boxes.length - at) / (fluids.length - i)); f.ports = boxes.slice(at, at + n); at += n; });
  }

  /**
   * C: the calculator (gen/calc.js); opts: what `solve` takes, plus `belt` (index into data.bp.belts, or null for automatic)
   * and `stack` (how high belts may be stacked; 1 for not at all, or null for as high as the game allows).
   * Returns { requests, notes }, the requests in the order to try them, or { why }.
   */
  function buildRequests(C, data, opts, version, unit) {
    const bp = data.bp;
    if (!bp) return { why: 'this build of the wiki has no blueprint data' };
    if (opts.beacons) return { why: 'blueprints cannot include beacons yet; set beacons to 0' };
    const mod = opts.module && data.modules[opts.module];
    if (mod && mod.qual > 0) return { why: 'quality modules make items of mixed quality, which would jam the belts' };
    const stages = [], ids = new Map(), notes = [];
    const name = k => (data.items[k] || {}).n || k;
    const supplied = k => { const f = opts.raw && opts.raw[k]; return !C.recipesFor(data, k).length || f === true || (f !== false && C.isRawDefault(data, k)); };
    let why = null, places = null;

    // One stage per item. Unlike the calculator, every item has a single source: two recipes sharing one line could block each other,
    // so byproducts leave through their own outlets. An item needed to make itself comes from outside.
    const open = new Set(), order = [];
    const visit = key => {
      let s = ids.get(key);
      if (s == null) {
        s = stages.length; ids.set(key, s);
        const chosen = opts.recipes && opts.recipes[key], rid = C.recipesFor(data, key).includes(chosen) ? chosen : C.defaultRecipe(data, key);
        const r = data.recipes[rid], mid = C.machineFor(data, rid, opts), shape = bp.machines[mid], m = data.machines[mid];
        if (!shape) { why ||= `no machine can craft ${r.n}`; stages.push(null); return s; }
        if (shape.type === 'rocket-silo') why ||= `${r.n} never leaves the rocket silo`;
        const eff = C.effects(data, m, r, opts), inputs = [], outputs = [];
        for (const [k, amount] of r.in) { const f = inputs.find(x => x.key === k); if (f) f.amount += amount; else inputs.push({ key: k, amount }); }
        for (const o of r.out) if (!outputs.some(x => x.key === o[0])) outputs.push({ key: o[0], amount: C.outPerCraft(r, o[0], eff.prod) });
        outputs.sort((a, b) => (b.key === key) - (a.key === key));
        const fixed = bp.boxes[rid] || {};
        assignPorts(shape.in, inputs, fixed.in);
        const listed = r.out.map(o => o[0]);
        assignPorts(shape.out, [...outputs].sort((a, b) => listed.indexOf(a.key) - listed.indexOf(b.key)), fixed.out);
        const st = { recipe: rid, machine: mid, auto: shape.type === 'furnace', crafts: 0, speed: eff.speed / r.t, inputs, outputs };
        const q = data.quality.find(x => x.level === (opts.quality || 0));
        if (q && q.level) st.quality = q.id;
        const usable = mod && m.slots && (!(mod.prod > 0) || (r.p && m.allowed.includes('productivity')));
        if (usable) st.module = [opts.module, opts.moduleCount == null ? m.slots : Math.min(m.slots, opts.moduleCount)];
        const eaten = inputs.map(f => ({ ...f }));
        if (m.burner) {
          if (!shape.fuel) why ||= `nothing here can fuel ${m.n}`;
          else {
            const amount = m.w * eff.cons / st.speed / shape.fuel.value, f = inputs.find(x => x.key === shape.fuel.key);
            if (f) f.amount += amount; else inputs.push({ key: shape.fuel.key, amount });
            notes.push(`${m.n} burns ${name(shape.fuel.key)}, which the inlets below include.`);
          }
        }
        for (const at of [bp.where[`recipe:${rid}`], bp.where[`machine:${mid}`]]) if (at) {
          places = places ? places.filter(p => at.includes(p)) : at;
          if (!places.length) why ||= `no planet can make all of this together; ${opts.targets.some(t => t.rate > 0 && t.key === key) ? `remove ${name(key)} from the outputs, or pick another recipe or machine for it` : `tick “supplied” for ${name(key)}, or for what else is tied to one planet`}`;
        }
        stages.push(st); open.add(key);
        for (const f of inputs) {
          f.from = supplied(f.key) || open.has(f.key) || !eaten.some(x => x.key === f.key) ? null : visit(f.key);
          if (f.from == null && f.key !== key && open.has(f.key)) notes.push(`This chain needs ${name(f.key)} to make ${name(f.key)}, so bring some in.`);
        }
        open.delete(key); order.unshift(s);
      }
      return s;
    };
    const per = r => +(r * (unit === 60 ? 60 : 1)).toPrecision(4) + (unit === 60 ? '/min' : '/s');
    const wanted = (opts.targets || []).filter(t => t.rate > 0), bought = wanted.find(t => supplied(t.key));
    if (!wanted.length) return { why: 'there is nothing to make' };
    if (bought) return { why: `${name(bought.key)} is not crafted here; untick “supplied” or pick another product` };
    const targets = wanted.map(t => ({ stage: visit(t.key), rate: t.rate }));
    if (why) return { why };

    // How often each recipe runs, consumers first.
    const need = stages.map(() => 0);
    for (const t of targets) need[t.stage] += t.rate;
    for (const s of order) {
      const { recipe, inputs, outputs: [out] } = stages[s], self = inputs.find(f => f.key === out.key);
      if (self) { // what it uses itself leaves through one more outlet
        if (self.amount >= out.amount) return { why: `${data.recipes[recipe].n} uses as much ${name(out.key)} as it makes; pick another recipe or supply it` };
        const back = need[s] * self.amount / (out.amount - self.amount);
        targets.push({ stage: s, rate: back }); need[s] += back;
        notes.push(`${data.recipes[recipe].n} uses some of what it makes: send ${per(back)} of the ${name(out.key)} that comes out back to its inlet, and bring some in to start it.`);
      }
      const crafts = stages[s].crafts = need[s] / out.amount;
      for (const f of inputs) if (f.from != null) need[f.from] += f.amount * crafts;
    }

    if (stages.some(s => [...s.inputs, ...s.outputs].some(f => bp.spoils.includes(f.key)))) notes.push('Some items here spoil. Keep the products moving, or spoilage will block the belts.');
    if (wanted.length > 1) notes.push('The inlets cover exactly these outputs, so take each product at its own rate.');

    const products = wanted.map(n => `${name(n.key)} ${per(n.rate)}`);
    const used = {};
    for (const s of stages) for (const f of s.inputs) if (f.from == null) used[f.key] = (used[f.key] || 0) + f.amount * s.crafts;
    if (stages.some(s => s.outputs.slice(1).some(o => stages.some(x => x.inputs.some(f => f.key === o.key))))) notes.push('The blueprint does not feed spare products back in, so it can take in more than the chain below.');
    const common = {
      version, label: products.join(' + ').slice(0, 190), near: bp.near, far: bp.far, pole: bp.pole, pipe_reach: bp.pipeReach, pipe_extent: bp.pipeExtent,
      description: `Makes ${products.join(', ')}.\nNeeds ${Object.entries(used).map(([k, r]) => `${name(k)} ${per(r)}`).join(', ') || 'nothing'}.\nConnect any pole to your grid.`,
      icons: [...new Set(targets.map(t => stages[t.stage].outputs[0].key))].slice(0, 4),
      machines: Object.fromEntries(stages.map(s => [s.machine, { w: bp.machines[s.machine].w, h: bp.machines[s.machine].h, electric: bp.machines[s.machine].electric }])),
      stages: stages.map(s => ({ ...s, inputs: s.inputs.map(f => ({ ...f, from: f.from ?? null })) })), targets,
    };
    const most = bp.stacker ? Math.max(1, Math.min(bp.stacker.max, opts.stack ?? bp.stacker.max)) : 1;
    const requests = [];
    // If stacking leaves no room for some machine's inserters, plain belts may still work.
    for (const high of most > 1 ? [most, 1] : [1]) {
      const height = k => Math.min(high, (bp.small || {})[k] ?? high);
      // Automatic: the slowest belt that carries every item inside the factory on one line, then faster ones.
      let tiers = bp.belts;
      if (opts.belt != null && bp.belts[opts.belt]) tiers = [bp.belts[opts.belt]];
      else {
        const places = Math.max(0, ...stages.flatMap(s => [...s.inputs, ...s.outputs].filter(f => !isFluid(f.key)).map(f => f.amount * s.crafts / height(f.key))));
        const at = bp.belts.findIndex(b => b.rate * 0.95 >= places);
        tiers = at < 0 ? bp.belts.slice(-1) : bp.belts.slice(at);
      }
      const stacking = high > 1 ? { stacker: { name: bp.stacker.name, rate: bp.stacker.rate }, stages: common.stages.map(s => ({ ...s, ...Object.fromEntries(['inputs', 'outputs'].map(side => [side, s[side].map(f => ({ ...f, stack: isFluid(f.key) ? 1 : height(f.key) }))])) })) } : {};
      for (const { belt, underground, splitter, rate, reach } of tiers) requests.push({ ...common, ...stacking, belt: { belt, underground, splitter, rate, reach } });
    }
    return { requests, notes: [...new Set(notes)] };
  }

  /** Loads the generator; the result maps one request to one answer. */
  async function loadGenerator(bytes) {
    const { instance } = await WebAssembly.instantiate(bytes, {});
    const w = instance.exports;
    return request => {
      const data = new TextEncoder().encode(JSON.stringify(request)), at = w.bp_alloc(data.length);
      new Uint8Array(w.memory.buffer, at, data.length).set(data);
      const out = w.bp_solve(at, data.length);
      return JSON.parse(new TextDecoder().decode(new Uint8Array(w.memory.buffer, out, w.bp_out_len())));
    };
  }

  /** The first request that works, or why the last one did not. */
  function firstAnswer(generate, requests) {
    let answer = { why: 'nothing to try' };
    for (const r of requests) { answer = generate(r); if (!answer.why) return { ...answer, belt: r.belt.belt }; }
    return answer;
  }

  const api = { buildRequests, loadGenerator, firstAnswer };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.FBlueprint = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
