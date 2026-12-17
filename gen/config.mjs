// Deployment defaults live here and only here; override with env vars at gen time.
export const SISTER_URL = (process.env.SISTER_URL || 'https://mindustry.tail2b35ba.ts.net').replace(/\/+$/, '');
export const SITE_URL = (process.env.SITE_URL || 'https://factorio.tail2b35ba.ts.net').replace(/\/+$/, '');
export const SISTER_NAME = 'Mindustry Wiki';
