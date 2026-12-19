// Deployment defaults live here and only here; override with env vars at gen time.
const trim = s => s.replace(/\/+$/, '');
// Path prefix this site is served under ('' for the root); gen/rebase.mjs applies it.
export const BASE_PATH = trim(process.env.BASE_PATH ?? '');
export const SITE_URL = trim(process.env.SITE_URL || 'https://factorio.tail2b35ba.ts.net' + BASE_PATH);
