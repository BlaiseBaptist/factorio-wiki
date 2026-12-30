// Calculator UI: wires FCalc (gen/calc.js) to the page. Layout follows the Mindustry wiki's calculator:
// a "Make" panel with big target pickers and stepper rate boxes, segmented options, summary cards and a list/tree chain.
(async () => {
  const root = document.getElementById('calc'); if (!root) return;
  const data = await (await fetch('/calc-data.json')).json();
  const C = window.FCalc;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmt = (n, d = 4) => Math.abs(n) >= 1e6 ? Math.round(n).toLocaleString('en-US') : String(+Number(n).toPrecision(d));
  const hue = k => [...k].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
  const ph = (k, name, cls) => `<span class="${cls} ph" style="--h:${hue(k)}">${esc(String(name).slice(0, 2).toUpperCase())}</span>`;
  const icon = (k, cls = 'ic') => { const i = data.items[k]; return i && i.ic ? `<img class="${cls}" src="${i.ic}" alt="">` : ph(k, i ? i.n : k, cls); };
  const mIcon = (id, cls = 'ic') => { const m = data.machines[id] || data.drills[id]; return m && m.ic ? `<img class="${cls}" src="${m.ic}" alt="">` : ''; };
  const mName = id => (data.machines[id] || data.drills[id] || {}).n || id;
  // Site root, which includes the path prefix when the site lives under one (see gen/rebase.mjs).
  const BASE = (document.querySelector('a.brand')?.getAttribute('href') || '/').replace(/\/$/, '');
  const link = k => { const [t, n] = k.split(':'); return `${BASE}/${t}/${n}/`; };
  const mLink = id => `${BASE}/entity/${id}/`;
  const iname = k => (data.items[k] || {}).n || k;
  const isFluid = k => k.startsWith('fluid:');
  const resChip = k => `<a class="chip" href="${link(k)}">${icon(k)}<span>${esc(iname(k))}</span></a>`;

  // ---- state; target rates are per second internally, the URL and inputs use the chosen unit ----
  const S = { targets: [], mul: 60, module: '', bn: 0, bm: '', q: 0, machines: {}, recipes: {}, raw: {}, recipeMachine: {}, view: 'list', belt: null, stack: null };
  const stacker = data.bp && data.bp.stacker;
  const normKey = k => (k.includes(':') ? k : 'item:' + k);
  {
    const h = new URLSearchParams(location.hash.slice(1));
    if (h.get('unit') === 's') S.mul = 1;
    const items = h.getAll('item'), rates = h.getAll('rate');
    items.forEach((k, i) => { k = normKey(k); const r = +rates[i]; if (data.items[k]) S.targets.push({ key: k, rate: (r > 0 ? r : i ? 0 : 60) / S.mul }); });
    if (!S.targets.length) S.targets.push({ key: 'item:electronic-circuit', rate: 60 / S.mul });
    const rid = h.get('recipe'), r = rid && data.recipes[rid];
    if (r && r.out.some(o => o[0] === S.targets[0].key)) S.recipes[S.targets[0].key] = rid;
    for (const [k, p] of [['module', 'mod'], ['bm', 'bm']]) if (h.get(p) && data.modules[h.get(p)]) S[k] = h.get(p);
    if (+h.get('bn') > 0) S.bn = +h.get('bn');
    if (+h.get('q') > 0) S.q = +h.get('q');
    if (h.get('view') === 'tree') S.view = 'tree';
    const belt = data.bp ? data.bp.belts.findIndex(b => b.belt === h.get('belt')) : -1;
    if (belt >= 0) S.belt = belt;
    const stack = +h.get('stack');
    if (stacker && stack >= 1 && stack < stacker.max && Number.isInteger(stack)) S.stack = stack;
  }
  const urlNum = v => String(+(+v).toFixed(4));
  const saveHash = () => {
    const p = new URLSearchParams();
    for (const t of S.targets) { p.append('item', t.key.startsWith('item:') ? t.key.slice(5) : t.key); p.append('rate', urlNum(t.rate * S.mul)); }
    if (S.mul === 1) p.set('unit', 's');
    if (S.targets.length === 1 && S.recipes[S.targets[0].key]) p.set('recipe', S.recipes[S.targets[0].key]);
    if (S.module) p.set('mod', S.module); if (S.bn) p.set('bn', S.bn); if (S.bm) p.set('bm', S.bm); if (S.q) p.set('q', S.q);
    if (S.view === 'tree') p.set('view', 'tree');
    if (S.belt != null) p.set('belt', data.bp.belts[S.belt].belt);
    if (S.stack != null) p.set('stack', S.stack);
    history.replaceState(null, '', '#' + p);
  };
  const unitLbl = k => S.mul === 60 ? '/min' : isFluid(k) ? 'units/s' : '/s';
  const rateTxt = (k, r) => `${fmt(r * S.mul)} <small>${unitLbl(k)}</small>`;

  const modOpts = sel => `<option value="">None</option>` + Object.entries(data.modules).sort((a, b) => a[1].cat.localeCompare(b[1].cat) || a[1].tier - b[1].tier).map(([id, m]) => `<option value="${id}"${sel === id ? ' selected' : ''}>${esc(m.n)}</option>`).join('');
  const cats = data.categories.filter(c => Object.values(data.recipes).some(r => r.cats.includes(c)));
  const catName = c => c.replace(/-/g, ' ').replace(/^./, s => s.toUpperCase());

  root.innerHTML = `<div class="setup">
  <div class="setup-main"><div class="setup-label">Make</div><div id="c-targets" class="targets"></div>
    <button id="c-add" class="add-out" type="button"><span>＋</span> Add another output</button></div>
  <div class="setup-opts">
    <div class="opt"><span class="opt-lbl">Rates</span><div class="seg" id="c-unit-seg"><button type="button" data-mul="1">per second</button><button type="button" data-mul="60">per minute</button></div></div>
    ${data.quality.length > 1 ? `<div class="opt"><span class="opt-lbl">Machine quality</span><div class="seg" id="c-q-seg">${data.quality.map(q => `<button type="button" data-q="${q.level}" title="${esc(q.n)}: +${fmt(q.level * 30)}% crafting speed">${q.ic ? `<img src="${q.ic}" alt="">` : ''}${esc(q.n)}</button>`).join('')}</div></div>` : ''}
    <div class="opt"><span class="opt-lbl">Modules</span><select id="c-mod" aria-label="Modules in every machine"></select></div>
    <div class="opt"><span class="opt-lbl">Beacons</span><div class="rate-box small"><button type="button" class="step" data-bstep="-1" aria-label="fewer beacons">−</button><input id="c-bn" type="number" min="0" max="64" step="1" inputmode="numeric" aria-label="Beacons per machine"><button type="button" class="step" data-bstep="1" aria-label="more beacons">+</button></div><select id="c-bm" aria-label="Beacon modules"></select></div>
  </div>
  <details class="setup-cats"><summary>Machine for each crafting category</summary><div class="catgrid" id="c-cats"></div></details>
</div>
<div id="c-pop" class="pop" hidden><div class="pop-search"><input id="c-pop-q" type="search" placeholder="Search items and fluids…" autocomplete="off"></div><div id="c-pop-list" class="pop-list"></div></div>
<div id="c-out"></div>`;
  const $ = id => root.querySelector('#' + id);
  $('c-mod').innerHTML = modOpts(S.module); $('c-bm').innerHTML = modOpts(S.bm);
  $('c-cats').innerHTML = cats.map(c => {
    const ms = Object.entries(data.machines).filter(([, m]) => m.cats.includes(c));
    const cur = S.machines[c] || data.defaults.machine[c] || ms[0][0];
    return `<label><span>${esc(catName(c))}</span><select data-cat="${c}">${ms.map(([id, m]) => `<option value="${id}"${cur === id ? ' selected' : ''}>${esc(m.n)}</option>`).join('')}</select></label>`;
  }).join('');

  const makeable = Object.entries(data.items).filter(([k]) => C.recipesFor(data, k).length).sort((a, b) => a[1].n.localeCompare(b[1].n));

  function renderSetup() {
    root.querySelectorAll('#c-unit-seg button').forEach(b => b.classList.toggle('on', +b.dataset.mul === S.mul));
    root.querySelectorAll('#c-q-seg button').forEach(b => b.classList.toggle('on', +b.dataset.q === S.q));
    $('c-bn').value = S.bn;
    $('c-targets').innerHTML = S.targets.map((t, i) => `<div class="target">
<button type="button" class="tpick" data-ti="${i}" aria-haspopup="listbox">${icon(t.key, 'tpic')}<span class="tname"><b>${esc(iname(t.key))}</b><small>${isFluid(t.key) ? 'Fluid' : 'Item'}</small></span><span class="caret">▾</span></button>
<div class="rate-box"><button type="button" class="step" data-ti="${i}" data-step="-1" aria-label="less">−</button><input class="t-rate" data-ti="${i}" type="number" min="0" step="any" inputmode="decimal" value="${urlNum(t.rate * S.mul)}" aria-label="rate"><button type="button" class="step" data-ti="${i}" data-step="1" aria-label="more">+</button><span class="unit">${S.mul === 60 ? 'per min' : isFluid(t.key) ? 'units/s' : 'per sec'}</span></div>
${S.targets.length > 1 ? `<button type="button" class="t-del" data-ti="${i}" aria-label="remove" title="Remove">✕</button>` : ''}</div>`).join('');
  }

  // ---- target picker popover ----
  let popFor = null;
  function openPicker(ti, btn) {
    popFor = ti;
    const pop = $('c-pop'), box = root.getBoundingClientRect(), r = btn.getBoundingClientRect();
    pop.hidden = false;
    pop.style.left = `${Math.max(0, Math.min(r.left - box.left, box.width - pop.offsetWidth))}px`;
    pop.style.top = `${r.bottom - box.top + 6}px`;
    $('c-pop-q').value = '';
    fillPicker('');
    $('c-pop-q').focus();
  }
  const closePicker = () => { $('c-pop').hidden = true; popFor = null; };
  function fillPicker(q) {
    const t = q.trim().toLowerCase(), cur = S.targets[popFor]?.key;
    const list = makeable.filter(([k, v]) => !t || v.n.toLowerCase().includes(t) || k.includes(t));
    $('c-pop-list').innerHTML = [[false, 'Items'], [true, 'Fluids']].map(([fl, label]) => {
      const o = list.filter(([k]) => isFluid(k) === fl);
      return o.length ? `<div class="pop-group"><div class="pop-h">${label}</div><div class="pop-grid">${o.map(([k, v]) => `<button type="button" class="pop-item${k === cur ? ' cur' : ''}${v.dlc ? ' dlc' : ''}" data-k="${k}" title="${esc(v.n)}">${icon(k)}<span>${esc(v.n)}</span></button>`).join('')}</div></div>` : '';
    }).join('') || '<p class="muted pop-empty">Nothing matches.</p>';
    $('c-pop-list').querySelector('.pop-item')?.classList.add('first');
  }
  function pickTarget(k) {
    const t = S.targets[popFor]; if (!t) return;
    t.key = k; closePicker(); render();
  }

  // ---- solving ----
  const solveOpts = () => ({
    targets: S.targets.map(t => ({ key: t.key, rate: t.rate })), recipes: S.recipes, raw: S.raw, machines: S.machines, recipeMachine: S.recipeMachine,
    module: S.module || null, quality: S.q, beacons: S.bn && S.bm ? { count: S.bn, module: S.bm } : null,
  });
  const solve = () => C.solve(data, solveOpts());
  const ceilN = n => Math.ceil(n - 1e-9);
  const isWhole = n => Math.abs(n - Math.round(n)) < 1e-6;
  const nodePower = n => n.machine && data.machines[n.machine].w && !data.machines[n.machine].burner ? n.machines * data.machines[n.machine].w * n.cons : 0;
  const mw = w => w >= 1e9 ? `${fmt(w / 1e9, 3)} GW` : w >= 1e6 ? `${fmt(w / 1e6, 3)} MW` : `${fmt(w / 1e3, 3)} kW`;

  // ---- list view ----
  const reusedTxt = (n, all) => n.reused ? `<span class="muted">${all ? '' : `${rateTxt(n.key, n.reused)} `}from byproducts</span>` : '';
  function nodeHtml(n, depth, ti) {
    const rate = `<span class="rate">${rateTxt(n.key, n.rate)}</span>`;
    const hasRecipes = C.recipesFor(data, n.key).length > 0;
    let right, sup = '';
    const alt = n.alternatives?.length > 1 ? `<select class="pick" data-recipe="${n.key}" aria-label="Recipe">${n.alternatives.map(id => `<option value="${id}"${id === n.recipe ? ' selected' : ''}>${esc(data.recipes[id].n)}</option>`).join('')}</select>` : '';
    if (n.raw) {
      const forced = S.raw[n.key] === true;
      right = n.unmade ? '<span class="no">this recipe uses as much as it makes; pick another or bring it in</span>' + alt : n.loop ? '<span class="muted">loop — supplied by the chain above</span>' : forced ? '<span class="muted">supplied</span>' : '<span class="muted">raw resource</span>';
      right += reusedTxt(n);
      if (hasRecipes && !n.loop) sup = `<label class="sup" title="${n.unmade ? "I'll supply this myself" : forced || !C.isRawDefault(data, n.key) ? 'Untick to make this in the chain' : 'Tick off to make this from a recipe instead'}"><input type="checkbox" data-raw="${n.key}"${n.unmade ? '' : ' checked'}> supplied</label>`;
    } else {
      const N = ceilN(n.machines), whole = isWhole(n.machines);
      const ms = C.machinesFor(data, n.recipe);
      const cnt = !n.machine ? '' : depth === 0 && ti != null
        ? whole ? `<span class="bstep"><button type="button" data-bti="${ti}" data-bn="${N - 1}"${N <= 1 ? ' disabled' : ''} title="One ${esc(mName(n.machine))} fewer" aria-label="one machine fewer">−</button><b>${N}×</b><button type="button" data-bti="${ti}" data-bn="${N + 1}" title="One more ${esc(mName(n.machine))}" aria-label="one machine more">+</button></span>`
          : `<button type="button" class="bset" data-bti="${ti}" data-bn="${N}" title="Set the target to exactly ${N} ${esc(mName(n.machine))}"><b>${N}×</b></button>`
        : `<b>${N}×</b>`;
      const mach = !n.machine ? '<span class="no">no machine can craft this</span>'
        : `<span class="bld">${mIcon(n.machine)}${cnt} <span class="muted">(${fmt(n.machines)})</span></span>${ms.length > 1 ? `<select class="pick" data-rm="${n.recipe}" aria-label="Machine">${ms.map(id => `<option value="${id}"${id === n.machine ? ' selected' : ''}>${esc(data.machines[id].n)}</option>`).join('')}</select>` : `<a href="${mLink(n.machine)}">${esc(mName(n.machine))}</a>`}`;
      const pw = nodePower(n);
      right = `${n.crafts ? mach : ''}${reusedTxt(n, !n.crafts)}${alt}${n.prod && n.crafts ? `<span class="prodtag" title="Productivity bonus">+${fmt(n.prod * 100, 3)}% prod</span>` : ''}${pw ? `<span class="pw">⚡ ${mw(pw)}</span>` : ''}`;
      if (depth > 0) sup = `<label class="sup" title="I'll supply this myself"><input type="checkbox" data-raw="${n.key}"> supplied</label>`;
    }
    return `<li><div class="row">${resChip(n.key)}${rate}<span class="arrow">←</span>${right}${sup}</div>${n.children.length ? `<ul>${n.children.map(c => nodeHtml(c, depth + 1)).join('')}</ul>` : ''}</li>`;
  }

  // ---- tree view: raw resources on the left flowing right into what we're making ----
  function flowHtml(roots) {
    const W = 210, H = 66, GX = 64, GY = 10, PAD = 12;
    const items = [];
    let slot = 0, maxDepth = 0;
    const depthOf = (n, d) => { maxDepth = Math.max(maxDepth, d); n.children.forEach(c => depthOf(c, d + 1)); };
    roots.forEach(r => depthOf(r, 0));
    const place = (n, d) => {
      const kids = n.children.map(c => place(c, d + 1));
      const y = kids.length ? (kids[0].y + kids.at(-1).y) / 2 : slot++ * (H + GY);
      const it = { n, d, x: PAD + (maxDepth - d) * (W + GX), y: y + PAD, kids: kids.map(k => k.it) };
      items.push(it);
      return { y, it };
    };
    roots.forEach(r => { place(r, 0); slot += 0.6; });
    const width = PAD * 2 + (maxDepth + 1) * (W + GX) - GX, height = PAD * 2 + Math.max(1, slot) * (H + GY);
    const edges = [], cards = [];
    for (const it of items) {
      for (const c of it.kids) {
        const x1 = c.x + W, y1 = c.y + H / 2, x2 = it.x, y2 = it.y + H / 2, mx = (x1 + x2) / 2;
        edges.push(`<path d="M${x1} ${y1}C${mx} ${y1} ${mx} ${y2} ${x2 - 6} ${y2}" marker-end="url(#farr)"/>`);
      }
      const n = it.n;
      let bottom;
      if (n.raw) bottom = `<span class="muted">${n.loop ? 'loop' : n.unmade ? 'not made' : S.raw[n.key] === true ? 'supplied' : 'raw'}</span>`;
      else if (!n.crafts) bottom = '<span class="muted">from byproducts</span>';
      else if (!n.machine) bottom = '<span class="no">no machine</span>';
      else { const pw = nodePower(n); bottom = `${mIcon(n.machine)}<b>${ceilN(n.machines)}×</b><span class="fb">${n.reused ? '' : esc(mName(n.machine))}</span>${pw ? `<span class="pw">⚡${mw(pw)}</span>` : ''}`; }
      if (n.reused && (n.raw || n.crafts)) bottom += `<span class="muted" title="from byproducts">+${fmt(n.reused * S.mul)} reused</span>`;
      cards.push(`<div class="fcard${it.d === 0 ? ' root' : ''}${n.raw ? ' leaf' : ''}" style="left:${it.x}px;top:${it.y}px;width:${W}px;height:${H}px"><a class="ftop" href="${link(n.key)}">${icon(n.key)}<span>${esc(iname(n.key))}</span><b>${rateTxt(n.key, n.rate)}</b></a><div class="fbot">${bottom}</div></div>`);
    }
    return `<div class="flow-wrap"><div class="flow" style="width:${width}px;height:${height}px"><svg width="${width}" height="${height}"><defs><marker id="farr" viewBox="0 0 8 8" refX="2" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L8 4L0 8z" fill="var(--muted)"/></marker></defs><g class="fedges">${edges.join('')}</g></svg>${cards.join('')}</div></div>
<p class="muted small">Resources flow left to right into what we're making. Switch recipes, machines and “supplied” in the list view.</p>`;
  }

  function renderOut() {
    stopBlueprint();
    const res = solve();
    const lines = res.recipes.filter(x => x.machine).sort((a, b) => res.machineTotals[b.machine] - res.machineTotals[a.machine] || a.machine.localeCompare(b.machine) || b.count - a.count);
    const multi = {}; for (const x of lines) multi[x.machine] = (multi[x.machine] || 0) + 1;
    const lineName = x => esc(mName(x.machine)) + (multi[x.machine] > 1 ? ` <span class="muted">(${esc(data.recipes[x.recipe].n)})</span>` : '');
    const drills = res.raw.filter(x => x.drill);
    $('c-out').innerHTML = `<div class="calc-sum">
<div class="sumcard"><h3>Buildings</h3>${lines.map(x => `<div class="sline"><a href="${mLink(x.machine)}">${mIcon(x.machine)}${lineName(x)}</a><b>${x.count}</b></div>`).join('')
  + drills.map(x => `<div class="sline"><a href="${mLink(x.drill)}">${mIcon(x.drill)}${esc(mName(x.drill))} <span class="muted">(${esc(iname(x.key))})</span></a><b>${x.drillsCeil}</b></div>`).join('') || '<p class="muted">none</p>'}</div>
<div class="sumcard"><h3>Power</h3><div class="big">⚡ ${mw(res.power)}<small> electric</small></div>
${res.raw.length ? `<h3>Raw inputs</h3>${res.raw.map(x => `<div class="sline">${resChip(x.key)}<b>${rateTxt(x.key, x.rate)}</b></div>`).join('')}` : ''}
${res.byproducts.length ? `<h3>Byproducts</h3>${res.byproducts.map(b => `<div class="sline">${resChip(b.key)}<b>${rateTxt(b.key, b.rate)}</b></div>`).join('')}` : ''}</div></div>
${data.bp ? `<div class="bp-row"><button type="button" id="c-bp-btn" class="bp-btn">📐 Make a blueprint</button><label class="bp-opt">Belts <select id="c-belt"><option value="">Automatic</option>${data.bp.belts.map((b, i) => `<option value="${i}"${S.belt === i ? ' selected' : ''}>${esc(b.n)}</option>`).join('')}</select></label>${stacker ? `<label class="bp-opt">Stacking <select id="c-stack">${[...Array(stacker.max).keys()].map(i => stacker.max - i).map(n => `<option value="${n}"${(S.stack ?? stacker.max) === n ? ' selected' : ''}>${n > 1 ? `Up to ${n} high` : 'Off'}</option>`).join('')}</select></label>` : ''}</div><div id="c-bp" aria-live="polite"></div>` : ''}
<div class="chain-head"><h2>Production chain</h2><div class="seg" id="c-view-seg"><button type="button" data-view="list" class="${S.view === 'tree' ? '' : 'on'}">☰ List</button><button type="button" data-view="tree" class="${S.view === 'tree' ? 'on' : ''}">⑂ Tree</button></div></div>
${S.view === 'tree' ? flowHtml(res.roots) : `<ul class="ctree">${S.targets.map((t, i) => t.rate > 0 ? nodeHtml(rootOf(res.roots, i), 0, i) : '').join('')}</ul>`}
<p class="muted small">The chain uses its own byproducts first; only what is left over is listed as a byproduct. Fractional numbers in brackets show the exact need; build the rounded-up count.</p>`;
    return res;
  }

  // ---- blueprint: laid out in a worker (packages/blueprint), drawn as one SVG ----
  let bpWorker = null, bpUrl = null;
  function stopBlueprint() {
    if (bpWorker) bpWorker.terminate();
    bpWorker = null;
    if (bpUrl) URL.revokeObjectURL(bpUrl);
    bpUrl = null;
  }
  const ROLE = { in: ['in', 'IN'], out: ['out', 'OUT'], by: ['ex', 'SPARE'] };
  const SIDES = ['north', 'east', 'south', 'west'];
  function makeBlueprint() {
    stopBlueprint();
    const box = $('c-bp'), src = root.dataset.blueprintWorker;
    const asked = window.FBlueprint.buildRequests(C, data, { ...solveOpts(), belt: S.belt, stack: S.stack }, data.version, S.mul);
    const refuse = why => { box.innerHTML = `<p class="bp-how"><b>No blueprint for this setup:</b> ${esc(why)}.</p>`; };
    if (asked.why) { refuse(asked.why); return; }
    box.innerHTML = '<p class="bp-how muted">Laying out the factory…</p>';
    const worker = bpWorker = new Worker(src);
    const done = a => {
      if (worker !== bpWorker) return; // the setup changed meanwhile
      worker.terminate(); bpWorker = null;
      if (a.why) refuse(a.why); else showBlueprint(box, a, asked);
    };
    worker.onmessage = ev => done(ev.data);
    worker.onerror = ev => done({ why: ev.message || 'the blueprint generator failed to start' });
    worker.postMessage({ requests: asked.requests });
  }

  /** Ports with a number each when several carry the same thing. */
  function portLabels(ports) {
    const total = {}, seen = {};
    for (const p of ports) total[p.role + p.key] = (total[p.role + p.key] || 0) + 1;
    return ports.map(p => {
      const k = p.role + p.key, n = seen[k] = (seen[k] || 0) + 1;
      return { ...p, cls: ROLE[p.role][0], label: `${ROLE[p.role][1]} ${iname(p.key)}${total[k] > 1 ? ` ${n}` : ''}${p.stack > 1 ? ` (stacked ×${p.stack})` : ''}` };
    });
  }

  const T = 32; // drawing units per tile
  function blueprintSvg(a, ports, src) {
    const beltTile = (x, y, d, fill, mark) => `<g transform="translate(${x * T + T / 2} ${y * T + T / 2}) rotate(${d * 90})"><rect x="-15" y="-16" width="30" height="32" fill="${fill}"/>${mark}</g>`;
    const chevron = '<path d="M-8 5L0 -5L8 5" fill="none" stroke="#e8c65a" stroke-width="4"/>';
    const ents = a.ents.map(([name, x, y, w, h, d, enter, stage]) => {
      const m = data.machines[name], part = data.bp.parts[name];
      const title = m ? `${m.n}: ${data.recipes[asked(a, stage)].n}` : part ? part.n : name;
      let art;
      if (m) {
        const r = data.recipes[asked(a, stage)], k = r.main || r.out[0][0], s = Math.min(w, h) * T, i = s * 0.5;
        const pic = src(m.ic), item = src((data.items[k] || {}).ic), cx = (x + w / 2) * T, cy = (y + h / 2) * T;
        art = `<rect x="${x * T + 2}" y="${y * T + 2}" width="${w * T - 4}" height="${h * T - 4}" rx="6" fill="#39332b" stroke="#6b5d49" stroke-width="2"/>`
          + (pic ? `<image href="${pic}" x="${cx - s / 2 + 4}" y="${cy - s / 2 + 4}" width="${s - 8}" height="${s - 8}" opacity=".45"/>` : '')
          + (item ? `<image href="${item}" x="${cx - i / 2}" y="${cy - i / 2}" width="${i}" height="${i}"/>` : `<text x="${cx}" y="${cy}" text-anchor="middle" dominant-baseline="central" font-size="13" fill="#efe6d8">${esc(iname(k).slice(0, 8))}</text>`);
      } else if (/splitter$/.test(name)) {
        art = [...Array(w * h).keys()].map(n => beltTile(x + (w > 1 ? n : 0), y + (h > 1 ? n : 0), d, '#6d5a2c', chevron)).join('') + `<rect x="${x * T + 3}" y="${y * T + 3}" width="${w * T - 6}" height="${h * T - 6}" rx="4" fill="none" stroke="#f0d98a" stroke-width="3"/>`;
      } else if (/underground-belt$/.test(name)) {
        art = beltTile(x, y, d, '#4a4030', `${chevron}<rect x="-15" y="${enter ? -16 : 6}" width="30" height="10" fill="#d8b04a"/>`);
      } else if (/belt$/.test(name)) art = beltTile(x, y, d, '#4a4030', chevron);
      else if (/inserter$/.test(name)) {
        const long = /^long/.test(name), color = long ? '#d9534f' : /^stack/.test(name) ? '#8fce5a' : /^fast/.test(name) ? '#5aa7e0' : '#e0a63a';
        art = `<g transform="translate(${x * T + T / 2} ${y * T + T / 2}) rotate(${d * 90})" stroke="${color}" fill="${color}"><path d="M0 ${long ? -14 : -10}V8" stroke-width="5"/><path d="M-7 5L0 15L7 5z"/></g>`;
      } else if (name === 'pipe') art = `<rect x="${x * T + 6}" y="${y * T + 6}" width="20" height="20" rx="5" fill="#7f9bb0"/>` + [[0, -1], [1, 0], [0, 1], [-1, 0]].map(([dx, dy], side) => a.open.has(`${x + dx},${y + dy},${(side + 2) % 4}`) ? `<rect x="${x * T + (dx ? (dx > 0 ? 20 : 0) : 10)}" y="${y * T + (dy ? (dy > 0 ? 20 : 0) : 10)}" width="12" height="12" fill="#7f9bb0"/>` : '').join('');
      else if (name === 'pipe-to-ground') art = `<g transform="translate(${x * T + T / 2} ${y * T + T / 2}) rotate(${d * 90})"><rect x="-6" y="-16" width="12" height="18" fill="#7f9bb0"/><rect x="-11" y="0" width="22" height="9" rx="2" fill="#4f6675"/></g>`;
      else art = `<circle cx="${x * T + T / 2}" cy="${y * T + T / 2}" r="9" fill="#8a6a45" stroke="#ffe66d" stroke-width="3"/>`;
      return `<g><title>${esc(title)}</title>${art}</g>`;
    }).join('');
    const mid = i => [(a.ents[i][1] + 0.5) * T, (a.ents[i][2] + 0.5) * T];
    const wires = a.wires.map(([i, j]) => { const [x1, y1] = mid(i), [x2, y2] = mid(j); return `<path d="M${x1} ${y1}Q${(x1 + x2) / 2} ${(y1 + y2) / 2 + 8} ${x2} ${y2}"/>`; }).join('');
    // Labels sit just outside the edge their port opens to, stepping outward where they would overlap.
    const W = a.w * T, H = a.h * T, fill = { in: '#7fd6ff', out: '#84f491', ex: '#ffb86b' }, placed = [];
    let [x0, y0, x1, y1] = [0, 0, W, H];
    const labels = ports.map(p => {
      const w = p.label.length * 9.4 + 14, h = 24, px = p.x * T + T / 2, py = p.y * T + T / 2;
      const [dx, dy] = [[0, -1], [1, 0], [0, 1], [-1, 0]][p.side];
      let x = dx ? (dx > 0 ? W + 10 : -10 - w) : px - w / 2, y = dy ? (dy > 0 ? H + 10 : -10 - h) : py - h / 2;
      while (placed.some(b => x < b[0] + b[2] + 4 && b[0] < x + w + 4 && y < b[1] + h + 2 && b[1] < y + h + 2)) { if (dy) y += dy * (h + 4); else x += dx * 12; }
      placed.push([x, y, w]);
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + w); y1 = Math.max(y1, y + h);
      const lx = dx ? (dx > 0 ? x : x + w) : px, ly = dy ? (dy > 0 ? y : y + h) : py;
      return `<g><path d="M${px} ${py}L${lx} ${ly}" stroke="${fill[p.cls]}" stroke-width="3" opacity=".7"/><rect x="${p.x * T + 1}" y="${p.y * T + 1}" width="${T - 2}" height="${T - 2}" fill="none" stroke="${fill[p.cls]}" stroke-width="4"/><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="5" fill="${fill[p.cls]}"/><text x="${x + w / 2}" y="${y + h / 2}" text-anchor="middle" dominant-baseline="central">${esc(p.label)}</text></g>`;
    }).join('');
    x0 -= 12; y0 -= 12; x1 += 12; y1 += 12;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} ${y0} ${x1 - x0} ${y1 - y0}" width="${x1 - x0}" height="${y1 - y0}"><title>${esc(a.title)}</title><defs><pattern id="bpgrid" width="${T}" height="${T}" patternUnits="userSpaceOnUse"><path d="M${T} 0H0V${T}" fill="none" stroke="#2a251f"/></pattern></defs><rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" fill="#14110d"/><rect width="${W}" height="${H}" fill="url(#bpgrid)" stroke="#463b2f"/>${ents}<g fill="none" stroke="#d98a4b" stroke-width="2" opacity=".7">${wires}</g><g font-family="system-ui,sans-serif" font-size="15" font-weight="700" fill="#111">${labels}</g></svg>`;
  }
  const asked = (a, stage) => a.stages[stage].recipe;

  const embedded = new Map();
  /** An icon as a data URL, so the image also works as a file of its own. */
  const embed = url => {
    if (!embedded.has(url)) embedded.set(url, fetch(url).then(r => (r.ok ? r.blob() : null)).then(b => b && new Promise(ok => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = () => ok(null); f.readAsDataURL(b); })).catch(() => null));
    return embedded.get(url);
  };

  async function showBlueprint(box, a, req) {
    const ports = portLabels(a.ports), q = req.requests[0];
    a.stages = q.stages; a.title = q.label; a.open = new Set();
    for (const [name, x, y, , , d] of a.ents) { if (name === 'pipe') for (let s = 0; s < 4; s++) a.open.add(`${x},${y},${s}`); else if (name === 'pipe-to-ground') a.open.add(`${x},${y},${d}`); }
    for (const p of ports) if (isFluid(p.key)) a.open.add(`${p.x + [0, 1, 0, -1][p.side]},${p.y + [-1, 0, 1, 0][p.side]},${(p.side + 2) % 4}`);
    const chip = p => `<span class="port ${p.cls}">${esc(p.label)}</span>`;
    const list = (role, head) => { const l = ports.filter(p => p.role === role); return l.length ? `<div><h3>${head}</h3>${l.map(p => `<div class="sline">${chip(p)}<span class="muted small">${SIDES[p.side]} edge</span><b>${rateTxt(p.key, p.rate)}</b></div>`).join('')}</div>` : ''; };
    const counts = {};
    for (const [name] of a.ents) counts[name] = (counts[name] || 0) + 1;
    const inward = ports.filter(p => p.role === 'in' && p.stack > 1), high = S.stack ?? (stacker ? stacker.max : 1);
    let stacked = '';
    if (counts['stack-inserter']) stacked += ` Stack inserters here work in hands of up to ${high}, so research ${stacker.research.slice(0, high - 1).map(esc).join(', ')} first.`;
    if (inward.length) stacked += ` Inlets marked “stacked” only reach their rate if the belt you bring in is stacked at least that high, by stack inserters or big mining drills.`;
    const partIcon = id => { const p = data.machines[id] || data.bp.parts[id]; return p && p.ic ? `<img class="ic" src="${p.ic}" alt="">` : ''; };
    const partName = id => (data.machines[id] || data.bp.parts[id] || {}).n || id;
    box.innerHTML = `<div class="bp"><div class="bp-head"><b>${esc(a.title)}</b> <span class="muted">${a.w}×${a.h} tiles · ${a.ents.length} entities</span></div>
<p class="bp-how">Place it once and connect any pole to your grid. Feed the ${chip({ cls: 'in', label: 'IN' })} belts and pipes at the rates below and collect from ${chip({ cls: 'out', label: 'OUT' })}.${ports.some(p => p.role === 'by') ? ` Keep ${chip({ cls: 'ex', label: 'SPARE' })} outlets flowing: if one backs up, the machines behind it stop.` : ''} Long chains take a while to fill their belts and pipes before they reach full speed.${stacked}${req.notes.length ? ' ' + req.notes.map(esc).join(' ') : ''}</p>
<div class="bp-ports">${list('in', 'Inlets')}${list('out', 'Outlets')}${list('by', 'Spare products')}</div>
<div class="bp-actions"><button type="button" id="c-bp-copy">Copy blueprint string</button><a id="c-bp-open" target="_blank" rel="noopener">Open image</a><span class="muted small">In the game: Import string, in the shortcut bar.</span></div>
<div class="bp-view" tabindex="0" role="img" aria-label="Layout of the blueprint"></div>
<details><summary>What it takes to build</summary><div class="bp-parts">${Object.entries(counts).sort((x, y) => y[1] - x[1]).map(([id, n]) => `<div class="sline"><a href="${mLink(id)}">${partIcon(id)}${esc(partName(id))}</a><b>${n}</b></div>`).join('')}</div></details>
<details><summary>Blueprint string</summary><textarea readonly rows="4" aria-label="Blueprint string"></textarea></details></div>`;
    const area = box.querySelector('textarea');
    area.value = a.blueprint;
    area.addEventListener('focus', () => area.select());
    $('c-bp-copy').addEventListener('click', async ev => {
      const b = ev.currentTarget;
      try { await navigator.clipboard.writeText(a.blueprint); b.textContent = 'Copied ✓'; }
      catch { area.closest('details').open = true; area.focus(); b.textContent = 'Press Ctrl+C to copy'; }
      setTimeout(() => { b.textContent = 'Copy blueprint string'; }, 2500);
    });
    const view = box.querySelector('.bp-view');
    view.innerHTML = blueprintSvg(a, ports, u => u);
    const icons = [...new Set(view.innerHTML.match(/href="[^"]+"/g) || [])].map(h => h.slice(6, -1));
    const urls = new Map(await Promise.all(icons.map(async u => [u, await embed(u)])));
    if (!view.isConnected) return; // a newer blueprint replaced this one
    bpUrl = URL.createObjectURL(new Blob([blueprintSvg(a, ports, u => urls.get(u))], { type: 'image/svg+xml' }));
    $('c-bp-open').href = bpUrl;
  }

  function render() { saveHash(); renderSetup(); renderOut(); }

  // One target: machine count is linear in the rate, so one rescale is exact. Byproducts of other targets bend it, so bisect.
  const rootOf = (roots, i) => roots[S.targets.slice(0, i).filter(t => t.rate > 0).length];
  function setBlocks(i, n) {
    const t = S.targets[i], was = t.rate;
    if (!(was > 0 && n > 0)) return;
    const at = rate => { t.rate = rate; return rootOf(solve().roots, i).machines || 0; };
    const hit = m => Math.abs(m - n) < 1e-7 * n;
    const m0 = at(was);
    if (m0 > 0 && hit(at(was * n / m0))) return;
    let lo = 0, hi = was;
    for (let k = 0; k < 40 && at(hi) < n; k++) { lo = hi; hi *= 2; }
    for (let k = 0; k < 60; k++) { const mid = (lo + hi) / 2; if (at(mid) < n) lo = mid; else hi = mid; }
    if (!hit(at(hi))) t.rate = was;
  }
  const stepRate = (v, dir) => {
    const s = v >= 100 ? 10 : v >= 10 ? 1 : v >= 1 ? 0.5 : 0.1;
    return Math.max(0, +(Math.round(v / s) * s + dir * s).toFixed(4));
  };

  // ---- events ----
  root.addEventListener('click', ev => {
    const b = ev.target.closest('button'); if (!b) return;
    if (b.classList.contains('tpick')) { +b.dataset.ti === popFor && !$('c-pop').hidden ? closePicker() : openPicker(+b.dataset.ti, b); return; }
    if (b.classList.contains('pop-item')) { pickTarget(b.dataset.k); return; }
    if (b.dataset.step) { const t = S.targets[+b.dataset.ti]; t.rate = stepRate(t.rate * S.mul, +b.dataset.step) / S.mul; render(); return; }
    if (b.dataset.bstep) { S.bn = Math.min(64, Math.max(0, S.bn + +b.dataset.bstep)); render(); return; }
    if (b.classList.contains('t-del')) { S.targets.splice(+b.dataset.ti, 1); render(); return; }
    if (b.id === 'c-add') { S.targets.push({ key: S.targets.at(-1).key, rate: 1 }); render(); openPicker(S.targets.length - 1, root.querySelectorAll('.tpick')[S.targets.length - 1]); return; }
    if (b.dataset.mul) { S.mul = +b.dataset.mul; render(); return; }
    if (b.dataset.q != null) { S.q = +b.dataset.q; render(); return; }
    if (b.id === 'c-bp-btn') { makeBlueprint(); return; }
    if (b.dataset.view) { S.view = b.dataset.view; render(); return; }
    if (b.dataset.bti != null) { setBlocks(+b.dataset.bti, +b.dataset.bn); render(); }
  });
  document.addEventListener('click', ev => { if (!$('c-pop').hidden && !ev.target.closest('#c-pop, .tpick, #c-add')) closePicker(); });
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && !$('c-pop').hidden) closePicker(); });
  $('c-pop-q').addEventListener('input', ev => fillPicker(ev.target.value));
  $('c-pop-q').addEventListener('keydown', ev => { if (ev.key === 'Enter') { const f = $('c-pop-list').querySelector('.pop-item'); if (f) pickTarget(f.dataset.k); } });
  // typing a rate re-renders only the output so the input keeps focus
  root.addEventListener('input', ev => {
    const t = ev.target;
    if (t.classList.contains('t-rate')) { S.targets[+t.dataset.ti].rate = Math.max(0, +t.value || 0) / S.mul; saveHash(); renderOut(); }
    else if (t.id === 'c-bn') { S.bn = Math.min(64, Math.max(0, Math.round(+t.value || 0))); saveHash(); renderOut(); }
  });
  root.addEventListener('change', ev => {
    const t = ev.target;
    if (t.id === 'c-belt') { S.belt = t.value === '' ? null : +t.value; saveHash(); if ($('c-bp').innerHTML) makeBlueprint(); return; }
    if (t.id === 'c-stack') { S.stack = +t.value === stacker.max ? null : +t.value; saveHash(); if ($('c-bp').innerHTML) makeBlueprint(); return; }
    if (t.id === 'c-mod') S.module = t.value;
    else if (t.id === 'c-bm') S.bm = t.value;
    else if (t.dataset.cat) S.machines[t.dataset.cat] = t.value;
    else if (t.dataset.recipe) S.recipes[t.dataset.recipe] = t.value;
    else if (t.dataset.rm) S.recipeMachine[t.dataset.rm] = t.value;
    else if (t.dataset.raw) S.raw[t.dataset.raw] = t.checked;
    else return;
    render();
  });
  render();
})();
