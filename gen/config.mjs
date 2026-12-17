// Deployment defaults live here and only here; override with env vars at gen time.
// Each wiki has its own tailnet name; hosting/nginx.conf routes them by Host.
const trim = s => s.replace(/\/+$/, '');
// Path prefix this site is served under ('' for the root); gen/rebase.mjs applies it.
export const BASE_PATH = trim(process.env.BASE_PATH ?? '');
export const SITE_URL = trim(process.env.SITE_URL || 'https://factorio.tail2b35ba.ts.net' + BASE_PATH);
// Sister wikis on the same machine; SISTER_URL / SHAPEZ_URL override their addresses.
export const SISTERS = [
  { name: 'Mindustry Wiki', url: trim(process.env.SISTER_URL || 'https://mindustry.tail2b35ba.ts.net') + '/', blurb: 'Blocks, units, sectors and calculators for Mindustry.' },
  { name: 'shapez.io Wiki', url: trim(process.env.SHAPEZ_URL || 'https://shapez.tail2b35ba.ts.net') + '/', blurb: 'Buildings, levels, upgrades and a shape lab for shapez.io.' },
];
