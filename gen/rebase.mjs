// Serve the generated site under a path prefix: rewrite root-relative URLs ("/item/x/", '/search.json')
// that point at the site's own top-level entries, in every text file of the output tree.
import fs from 'node:fs';
import path from 'node:path';

const TEXT = /\.(html|js|json|css|xml|txt|svg)$/;
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function rebaseText(text, base, names) {
  if (!base) return text;
  const top = names.map(escRe).join('|');
  return text
    .replace(new RegExp(`(["'\`(=])/(?=(?:${top})(?:[/"'\`?#)]|$))`, 'g'), `$1${base}/`)
    .replace(/((?:href|src|action)=["'])\/(?=["'#?])/g, `$1${base}/`)
    .replace(/^(Allow|Disallow): \/(?!\S)/gm, `$1: ${base}/`);
}

export function rebaseTree(root, base) {
  if (!base) return 0;
  const names = fs.readdirSync(root).filter(n => !n.startsWith('.'));
  let n = 0;
  const walk = dir => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (TEXT.test(e.name)) {
        const src = fs.readFileSync(p, 'utf8'), out = rebaseText(src, base, names);
        if (out !== src) { fs.writeFileSync(p, out); n++; }
      }
    }
  };
  walk(root);
  return n;
}
