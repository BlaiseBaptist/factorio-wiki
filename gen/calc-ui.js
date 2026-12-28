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
  const S = { targets: [], mul: 60, module: '', bn: 0, bm: '', q: 0, machines: {}, recipes: {}, raw: {}, recipeMachine: {}, view: 'list' };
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
  }
  const urlNum = v => String(+(+v).toFixed(4));
  const saveHash = () => {
    const p = new URLSearchParams();
    for (const t of S.targets) { p.append('item', t.key.startsWith('item:') ? t.key.slice(5) : t.key); p.append('rate', urlNum(t.rate * S.mul)); }
    if (S.mul === 1) p.set('unit', 's');
    if (S.targets.length === 1 && S.recipes[S.targets[0].key]) p.set('recipe', S.recipes[S.targets[0].key]);
    if (S.module) p.set('mod', S.module); if (S.bn) p.set('bn', S.bn); if (S.bm) p.set('bm', S.bm); if (S.q) p.set('q', S.q);
    if (S.view === 'tree') p.set('view', 'tree');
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
  const solve = () => C.solve(data, {
    targets: S.targets.map(t => ({ key: t.key, rate: t.rate })), recipes: S.recipes, raw: S.raw, machines: S.machines, recipeMachine: S.recipeMachine,
    module: S.module || null, quality: S.q, beacons: S.bn && S.bm ? { count: S.bn, module: S.bm } : null,
  });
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
<div class="chain-head"><h2>Production chain</h2><div class="seg" id="c-view-seg"><button type="button" data-view="list" class="${S.view === 'tree' ? '' : 'on'}">☰ List</button><button type="button" data-view="tree" class="${S.view === 'tree' ? 'on' : ''}">⑂ Tree</button></div></div>
${S.view === 'tree' ? flowHtml(res.roots) : `<ul class="ctree">${S.targets.map((t, i) => t.rate > 0 ? nodeHtml(rootOf(res.roots, i), 0, i) : '').join('')}</ul>`}
<p class="muted small">The chain uses its own byproducts first; only what is left over is listed as a byproduct. Fractional numbers in brackets show the exact need; build the rounded-up count.</p>`;
    return res;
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
