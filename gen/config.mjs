// Deployment defaults live here and only here; override with env vars at gen time.
// Each wiki has its own tailnet name; hosting/nginx.conf routes them by Host.
const trim = s => s.replace(/\/+$/, '');
// Path prefix this site is served under ('' for the root); gen/rebase.mjs applies it.
export const BASE_PATH = trim(process.env.BASE_PATH ?? '');
export const SITE_URL = trim(process.env.SITE_URL || 'https://factorio.tail2b35ba.ts.net' + BASE_PATH);
export const SISTER_URL = trim(process.env.SISTER_URL || 'https://mindustry.tail2b35ba.ts.net') + '/';
export const SISTER_NAME = 'Mindustry Wiki';
