// Calculator UI: wires FCalc (gen/calc.js) to the page.
(async () => {
  const root = document.getElementById('calc'); if (!root) return;
  const data = await (await fetch('/calc-data.json')).json();
  const C = window.FCalc;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmt = (n, d = 4) => Math.abs(n) >= 1e6 ? Math.round(n).toLocaleString('en-US') : String(+Number(n).toPrecision(d));
  const icon = k => { const i = data.items[k]; return i && i.ic ? `<img class="ic" src="${i.ic}" alt="">` : `<span class="ic ph" style="--h:${[...k].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7)}">${esc((i ? i.n : k).slice(0, 2).toUpperCase())}</span>`; };
  // Site root, which includes the path prefix when the site lives under one (see gen/rebase.mjs).
  const BASE = (document.querySelector('a.brand')?.getAttribute('href') || '/').replace(/\/$/, '');
  const link = k => { const [t, n] = k.split(':'); return `${BASE}/${t}/${n}/`; };
  const mIcon = id => { const m = data.machines[id] || data.drills[id]; return m && m.ic ? `<img class="ic" src="${m.ic}" alt="">` : ''; };
  const S = { item: 'item:electronic-circuit', rate: 60, unit: 'min', module: '', bn: 0, bm: '', q: 0, machines: {}, recipes: {}, raw: {}, recipeMachine: {} };
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get('item')) { let k = h.get('item'); if (!k.includes(':')) k = 'item:' + k; if (data.items[k]) S.item = k; }
  if (h.get('rate') && +h.get('rate') > 0) S.rate = +h.get('rate');
  if (h.get('unit') === 's') S.unit = 's';
  if (h.get('recipe') && data.recipes[h.get('recipe')]) { const r = data.recipes[h.get('recipe')]; if (r.out.some(o => o[0] === S.item)) S.recipes[S.item] = h.get('recipe'); }
  for (const [k, p] of [['module', 'mod'], ['bm', 'bm']]) if (h.get(p) && data.modules[h.get(p)]) S[k] = h.get(p);
  if (+h.get('bn') > 0) S.bn = +h.get('bn');
  if (+h.get('q') > 0) S.q = +h.get('q');
  const saveHash = () => { const p = new URLSearchParams({ item: S.item, rate: S.rate, unit: S.unit }); if (S.module) p.set('mod', S.module); if (S.bn) p.set('bn', S.bn); if (S.bm) p.set('bm', S.bm); if (S.q) p.set('q', S.q); history.replaceState(null, '', '#' + p); };
  const modOpts = (sel) => `<option value="">none</option>` + Object.entries(data.modules).sort((a, b) => a[1].cat.localeCompare(b[1].cat) || a[1].tier - b[1].tier).map(([id, m]) => `<option value="${id}"${sel === id ? ' selected' : ''}>${esc(m.n)}</option>`).join('');
  const cats = data.categories.filter(c => Object.values(data.recipes).some(r => r.cats.includes(c)));

  root.innerHTML = `<div class="setup">
<div class="crow"><div class="pick"><input type="search" id="citem" autocomplete="off" aria-label="Item"><div class="picklist" id="clist" hidden></div></div>
<label>Rate <input type="number" id="crate" min="0" step="any"></label><label><select id="cunit"><option value="min">per minute</option><option value="s">per second</option></select></label></div>
<div class="crow"><label>Modules in machines <select id="cmod"></select></label><label>Beacons <input type="number" id="cbn" min="0" max="64" step="1"></label><label>Beacon modules <select id="cbm"></select></label>
<label>Machine quality <select id="cq">${data.quality.map(q => `<option value="${q.level}">${esc(q.n)}</option>`).join('')}</select></label></div>
<details><summary>Machine per crafting category</summary><div class="catgrid" id="ccats"></div></details></div>
<div id="cout"></div>`;
  const $ = id => root.querySelector('#' + id);
  $('cmod').innerHTML = modOpts(S.module); $('cbm').innerHTML = modOpts(S.bm);
  $('cbn').value = S.bn; $('cq').value = S.q; $('crate').value = S.rate; $('cunit').value = S.unit;
  $('ccats').innerHTML = cats.map(c => { const ms = Object.entries(data.machines).filter(([, m]) => m.cats.includes(c)); return `<label>${esc(c)} <select data-cat="${c}">${ms.map(([id, m]) => `<option value="${id}"${(data.defaults.machine[c] || ms[0][0]) === id ? ' selected' : ''}>${esc(m.n)}</option>`).join('')}</select></label>`; }).join('');
  const names = Object.entries(data.items).map(([k, v]) => [k, v.n]).sort((a, b) => a[1].localeCompare(b[1]));
  const prodItems = new Set(Object.values(data.recipes).flatMap(r => r.out.map(o => o[0])));
  const itemInput = $('citem'); itemInput.value = data.items[S.item].n;
  const list = $('clist');
  itemInput.addEventListener('focus', () => itemInput.select());
  itemInput.addEventListener('input', () => {
    const t = itemInput.value.toLowerCase();
    const m = names.filter(([k, n]) => prodItems.has(k) && n.toLowerCase().includes(t)).slice(0, 40);
    list.innerHTML = m.map(([k, n]) => `<button type="button" data-k="${k}">${icon(k)}<span>${esc(n)}</span></button>`).join(''); list.hidden = !m.length;
  });
  list.addEventListener('click', ev => { const b = ev.target.closest('button'); if (!b) return; S.item = b.dataset.k; S.recipes = {}; S.raw = {}; itemInput.value = data.items[S.item].n; list.hidden = true; run(); });
  document.addEventListener('click', ev => { if (!ev.target.closest('.pick')) list.hidden = true; });
  $('crate').addEventListener('input', () => { S.rate = Math.max(0, +$('crate').value || 0); run(); });
  $('cunit').addEventListener('change', () => { S.unit = $('cunit').value; run(); });
  $('cmod').addEventListener('change', () => { S.module = $('cmod').value; run(); });
  $('cbm').addEventListener('change', () => { S.bm = $('cbm').value; run(); });
  $('cbn').addEventListener('input', () => { S.bn = Math.max(0, +$('cbn').value || 0); run(); });
  $('cq').addEventListener('change', () => { S.q = +$('cq').value; run(); });
  $('ccats').addEventListener('change', ev => { S.machines[ev.target.dataset.cat] = ev.target.value; run(); });
  const out = $('cout');
  out.addEventListener('change', ev => {
    const t = ev.target;
    if (t.dataset.recipe) { S.recipes[t.dataset.recipe] = t.value; run(); }
    else if (t.dataset.rm) { S.recipeMachine[t.dataset.rm] = t.value; run(); }
  });
  out.addEventListener('click', ev => { const b = ev.target.closest('[data-raw]'); if (!b) return; const k = b.dataset.raw; const cur = S.raw[k]; S.raw[k] = cur === undefined ? !C.isRawDefault(data, k) : !cur; run(); });
  const rateText = r => S.unit === 'min' ? `${fmt(r * 60)}/min` : `${fmt(r)}/s`;

  function nodeHtml(n) {
    const nm = `<a href="${link(n.key)}">${icon(n.key)} ${esc(n.name)}</a>`;
    const tog = `<button class="tglraw" data-raw="${n.key}" title="${n.raw ? 'Expand into a recipe' : 'Treat as an input'}">${n.raw ? 'expand' : 'make input'}</button>`;
    if (n.raw) return `<li><span class="nrate">${rateText(n.rate)}</span>${nm}<span class="nraw">${n.loop ? 'loop – input' : 'input'}</span>${C.recipesFor(data, n.key).length ? tog : ''}</li>`;
    const r = data.recipes[n.recipe];
    const alt = n.alternatives.length > 1 ? ` <select data-recipe="${n.key}">${n.alternatives.map(id => `<option value="${id}"${id === n.recipe ? ' selected' : ''}>${esc(data.recipes[id].n)}</option>`).join('')}</select>` : '';
    const ms = C.machinesFor(data, n.recipe);
    const mach = n.machine ? `<span class="nmach">${mIcon(n.machine)} <b>${fmt(n.machines)}</b>× ${ms.length > 1 ? `<select data-rm="${n.recipe}">${ms.map(id => `<option value="${id}"${id === n.machine ? ' selected' : ''}>${esc(data.machines[id].n)}</option>`).join('')}</select>` : esc(data.machines[n.machine].n)}${n.prod ? ` · +${fmt(n.prod * 100)}% prod` : ''}</span>` : '<span class="nmach no">no machine can craft this</span>';
    return `<li><span class="nrate">${rateText(n.rate)}</span>${nm}${alt}${mach}${tog}<ul class="ctree">${n.children.map(nodeHtml).join('')}</ul></li>`;
  }
  function run() {
    saveHash();
    const rate = S.unit === 'min' ? S.rate / 60 : S.rate;
    const opts = { targets: [{ key: S.item, rate }], recipes: S.recipes, raw: S.raw, machines: S.machines, recipeMachine: S.recipeMachine, module: S.module || null, quality: S.q, beacons: S.bn && S.bm ? { count: S.bn, module: S.bm } : null };
    const res = C.solve(data, opts);
    const mt = Object.entries(res.machineTotals).sort((a, b) => b[1] - a[1]);
    out.innerHTML = `<div class="calc-sum"><div class="sumcard"><h3>Machines</h3><table class="data"><thead><tr><th>Machine</th><th>Count</th></tr></thead><tbody>${mt.map(([id, c]) => `<tr><td>${mIcon(id)} ${esc(data.machines[id].n)}</td><td>${c}</td></tr>`).join('') || '<tr><td colspan="2" class="muted">—</td></tr>'}</tbody></table>
<p>Electric power: <b>${fmt(res.power / 1e6)} MW</b></p></div>
<div class="sumcard"><h3>Raw inputs</h3><table class="data"><thead><tr><th>Input</th><th>Rate</th><th>Supply</th></tr></thead><tbody>${res.raw.map(x => `<tr><td><a href="${link(x.key)}">${icon(x.key)} ${esc(data.items[x.key].n)}</a></td><td>${rateText(x.rate)}</td><td>${x.drill ? `${x.drillsCeil}× ${esc((data.drills[x.drill] || {}).n || x.drill)}` : ''}</td></tr>`).join('')}</tbody></table>
${res.byproducts.length ? `<h4>Surplus byproducts</h4><p>${res.byproducts.map(b => `${icon(b.key)} ${esc(data.items[b.key].n)} ${rateText(b.rate)}`).join(' · ')}</p>` : ''}</div></div>
<h2>Production tree</h2><ul class="ctree">${res.roots.map(nodeHtml).join('')}</ul>
<h2>Per recipe</h2><table class="data"><thead><tr><th>Recipe</th><th>Machine</th><th>Exact</th><th>Needed</th><th>Crafts/s</th></tr></thead><tbody>${res.recipes.map(x => `<tr><td>${esc(data.recipes[x.recipe].n)}</td><td>${x.machine ? esc(data.machines[x.machine].n) : '—'}</td><td>${fmt(x.exact)}</td><td>${x.count}</td><td>${fmt(x.crafts)}</td></tr>`).join('')}</tbody></table>`;
  }
  run();
})();
