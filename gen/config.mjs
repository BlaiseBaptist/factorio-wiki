// Deployment defaults live here and only here; override with env vars at gen time.
// All wikis share one Funnel endpoint; nginx (hosting/nginx.conf) splits them by path prefix.
const HOST = 'https://blaises-mini.tail2b35ba.ts.net:10000';
const trim = s => s.replace(/\/+$/, '');
// Path prefix this site is served under ('' for the root).
export const BASE_PATH = trim(process.env.BASE_PATH ?? '/factorio');
export const SITE_URL = trim(process.env.SITE_URL || HOST + BASE_PATH);
export const SISTER_URL = trim(process.env.SISTER_URL || HOST) + '/';
export const SISTER_NAME = 'Mindustry Wiki';
