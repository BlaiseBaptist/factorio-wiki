// Best-effort icon fetching from the official wiki (the headless server ships no graphics). Never throws.
import fs from 'node:fs';
import path from 'node:path';

const API = 'https://wiki.factorio.com/api.php';
const UA = 'factorio-wiki-builder/1.0 (self-hosted reference wiki; polite, cached)';
const DAY = 864e5;

async function getJson(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}

/** { lowercased file name -> [real name, bytes] } for every wiki image; cached a week. */
export async function loadWikiIndex(cacheDir, log = () => {}) {
  const file = path.join(cacheDir, '_index.json');
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); if (Date.now() - j.fetched < 7 * DAY && j.files) return j.files; } catch {}
  try {
    const files = {};
    let cont = '';
    for (let page = 0; page < 200; page++) {
      const j = await getJson(`${API}?action=query&list=allimages&ailimit=500&aiprop=size&format=json${cont}`);
      for (const im of j.query.allimages) if (/\.png$/i.test(im.name)) files[im.name.toLowerCase()] = [im.name, im.size];
      if (!j.continue?.aicontinue) break;
      cont = `&aicontinue=${encodeURIComponent(j.continue.aicontinue)}`;
    }
    if (Object.keys(files).length > 500) { fs.mkdirSync(cacheDir, { recursive: true }); fs.writeFileSync(file, JSON.stringify({ fetched: Date.now(), files })); return files; }
  } catch (e) { log(`icon index unavailable (${e.message}); trying direct downloads`); }
  return null;
}

const wikiName = t => t.replace(/\s+/g, '_').replace(/^./, c => c.toUpperCase()) + '.png';

/**
 * wants: [{ key, names: [English titles to try], max: byte cap }]. Downloads into cacheDir/<key>.png.
 * Returns Set of keys that have a cached PNG afterwards.
 */
export async function fetchIcons(wants, cacheDir, log = () => {}) {
  fs.mkdirSync(cacheDir, { recursive: true });
  const missFile = path.join(cacheDir, '_missing.json');
  let miss = {};
  try { miss = JSON.parse(fs.readFileSync(missFile, 'utf8')); } catch {}
  const have = new Set();
  const todo = [];
  for (const w of wants) {
    const f = path.join(cacheDir, `${w.key}.png`);
    if (fs.existsSync(f) && fs.statSync(f).size > 0) { have.add(w.key); continue; }
    if (miss[w.key] && Date.now() - miss[w.key] < 14 * DAY) continue;
    todo.push(w);
  }
  if (!todo.length) return have;
  const index = await loadWikiIndex(cacheDir, log);
  let ok = 0, bad = 0, i = 0;
  const worker = async () => {
    while (i < todo.length) {
      const w = todo[i++];
      let done = false, definitive = !!index;
      for (const title of w.names) {
        const cand = wikiName(title);
        let real = cand;
        if (index) { const hit = index[cand.toLowerCase()]; if (!hit) continue; if (hit[1] > (w.max ?? 150000)) continue; real = hit[0]; }
        try {
          const r = await fetch(`https://wiki.factorio.com/images/${encodeURIComponent(real)}`, { headers: { 'User-Agent': UA }, redirect: 'manual' });
          if (!r.ok) continue;
          const buf = Buffer.from(await r.arrayBuffer());
          if (buf.length < 100 || buf.length > (w.max ?? 150000) || buf.readUInt32BE(0) !== 0x89504e47) continue;
          fs.writeFileSync(path.join(cacheDir, `${w.key}.png`), buf);
          have.add(w.key); ok++; done = true; break;
        } catch { definitive = false; }
        await new Promise(r => setTimeout(r, 60));
      }
      if (!done) { bad++; if (definitive) miss[w.key] = Date.now(); }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  try { fs.writeFileSync(missFile, JSON.stringify(miss)); } catch {}
  log(`icons: ${ok} downloaded, ${bad} unavailable, ${have.size - ok} cached`);
  return have;
}
