// search, sortable tables, table filters, tech-tree highlight
(() => {
  let index = null;
  const load = () => index ? Promise.resolve(index) : fetch('/search.json').then(r => r.json()).then(j => (index = j));
  const q = document.getElementById('q'), box = document.getElementById('results'), big = document.getElementById('bigq');
  let sel = 0, hits = [];
  const norm = s => s.toLowerCase().replace(/[\s_-]+/g, '');
  const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function score(e, t) {
    const n = norm(e.n), i = norm(e.i);
    let s = n === t || i === t ? 100 : n.startsWith(t) ? 80 : i.startsWith(t) ? 70 : n.includes(t) ? 50 : i.includes(t) ? 40 : 0;
    if (!s) { let k = 0; for (const c of n) if (c === t[k]) k++; if (k === t.length) s = 15; }
    return s ? s - e.h * 12 - n.length * 0.1 : 0;
  }
  function render() {
    box.innerHTML = hits.map((e, k) => `<a href="${e.u}" class="${k === sel ? 'sel' : ''} ${e.h ? 'hid' : ''}">${e.ic ? `<img class="ic" src="${e.ic}" alt="">` : '<span style="width:22px"></span>'}<span>${esc(e.n)}</span><span class="t">${esc(e.t)}</span></a>`).join('');
    box.classList.toggle('open', hits.length > 0);
  }
  async function search(v) {
    const t = norm(v);
    if (!t) { hits = []; return render(); }
    const idx = await load();
    hits = idx.map(e => [score(e, t), e]).filter(x => x[0] > 0).sort((a, b) => b[0] - a[0]).slice(0, 14).map(x => x[1]);
    sel = 0; render();
  }
  function keys(ev) {
    if (ev.key === 'ArrowDown') { sel = Math.min(sel + 1, hits.length - 1); render(); ev.preventDefault(); }
    else if (ev.key === 'ArrowUp') { sel = Math.max(sel - 1, 0); render(); ev.preventDefault(); }
    else if (ev.key === 'Enter' && hits[sel]) location.href = hits[sel].u;
    else if (ev.key === 'Escape') { hits = []; render(); ev.target.blur(); }
  }
  q.addEventListener('input', () => search(q.value));
  q.addEventListener('keydown', keys);
  q.addEventListener('focus', load);
  if (big) { big.addEventListener('input', () => { q.value = big.value; search(big.value); }); big.addEventListener('keydown', keys); }
  document.addEventListener('click', ev => { if (!ev.target.closest('.search') && ev.target !== big) box.classList.remove('open'); });
  document.addEventListener('keydown', ev => { if (ev.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { ev.preventDefault(); q.focus(); } });

  for (const table of document.querySelectorAll('table.sortable')) {
    table.querySelectorAll('th').forEach((th, col) => th.addEventListener('click', () => {
      const num = th.hasAttribute('data-num');
      const dir = th.classList.contains('asc') ? -1 : 1;
      table.querySelectorAll('th').forEach(h => h.classList.remove('asc', 'desc'));
      th.classList.add(dir === 1 ? 'asc' : 'desc');
      const body = table.tBodies[0], rows = [...body.rows];
      const val = r => { const c = r.cells[col]; if (num) { const v = c.dataset.v; return v === '' || v == null ? -Infinity : +v; } return c.textContent.trim().toLowerCase(); };
      rows.sort((a, b) => { const x = val(a), y = val(b); return (x > y ? 1 : x < y ? -1 : 0) * dir; });
      rows.forEach(r => body.appendChild(r));
    }));
  }

  // table filter: text box + Base/Space Age buttons (+ ?pack= for the research table)
  for (const bar of document.querySelectorAll('.filter[data-filter]')) {
    const table = document.querySelector(bar.dataset.filter); if (!table) continue;
    const input = bar.querySelector('input'); let dlc = 'all';
    const pack = new URLSearchParams(location.search).get('pack');
    const apply = () => {
      const t = input ? input.value.toLowerCase().trim() : '';
      for (const r of table.tBodies[0].rows) {
        const ok = (!t || r.textContent.toLowerCase().includes(t)) && (dlc === 'all' || r.dataset.dlc === dlc) && (!pack || (r.dataset.packs || '').split(' ').includes(pack));
        r.hidden = !ok;
      }
    };
    input?.addEventListener('input', apply);
    bar.querySelectorAll('button[data-dlc]').forEach(b => b.addEventListener('click', () => { dlc = b.dataset.dlc; bar.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); apply(); }));
    apply();
  }

  // tech tree: hover highlights prerequisites
  const tree = document.querySelector('.tree');
  if (tree) {
    const nodes = [...tree.querySelectorAll('.tn')], paths = [...tree.querySelectorAll('path')];
    const clear = () => { nodes.forEach(n => n.classList.remove('hl', 'dim')); paths.forEach(p => p.classList.remove('hl')); };
    tree.addEventListener('mouseover', ev => {
      const n = ev.target.closest('.tn'); if (!n) return clear();
      const set = new Set(n.dataset.pre ? n.dataset.pre.split(' ') : []); set.add(n.dataset.id);
      nodes.forEach(x => { const on = set.has(x.dataset.id); x.classList.toggle('hl', on); x.classList.toggle('dim', !on); });
      paths.forEach(p => p.classList.toggle('hl', set.has(p.dataset.a) && set.has(p.dataset.b)));
    });
    tree.addEventListener('mouseleave', clear);
  }
})();
