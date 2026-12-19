# Factorio Wiki

A self-hosted, ad-free Factorio reference (base game + Space Age) generated from the game's own `data.raw`. It is a sister of the
[Mindustry wiki](https://mindustry.tail2b35ba.ts.net) and shares its look, header, search and sortable tables. The header **Wikis**
link (footer: **Other wikis**) opens `/wikis/`, which lists every sister wiki.

Pages: items, fluids, recipes (plus recycling), technologies and tech tree, buildings by kind (sortable comparison tables), modules,
ammunition, planets, space connections, asteroids, quality tiers and a production calculator (machines, modules, beacons, quality).
Space Age content carries a purple **Space Age** badge. Search is client-side.

## Pipeline

`build.sh` (one build at a time, guarded by `build/.lock`):

1. Resolve the version from `https://factorio.com/api/latest-releases` (`stable.headless`), or `$FACTORIO_VERSION`.
2. Download the Linux headless build into `vendor/factorio` when `vendor/VERSION` changes.
3. Write `mod-list.json` enabling base, elevated-rails, quality, recycler and space-age.
4. Dump `data.raw` with `docker --context colima run --platform linux/amd64 ... factorio --dump-data` (starts colima if needed) to
   `vendor/factorio/script-output/data-raw-dump.json`. We re-dump only when the version changes or the dump is missing.
5. Run `OUT=build/next node gen/gen.mjs`, then swap `build/next` into `build/site`.

The headless build has no graphics, so icons are fetched best-effort from the official wiki by English name (size-capped, six
parallel workers), cached in `vendor/icons` and copied to `build/site/icons`. Missing icons fall back to a text placeholder, and the
build never fails on icons (`NO_ICONS=1` skips fetching). Tech icons reuse the first unlocked recipe's icon.

Sources: `gen/gen.mjs` (pages), `gen/model.mjs` (items, recipes, techs, entities), `gen/stats.mjs` (entity stats, ammo, modules),
`gen/locale.mjs` (cfg and strings), `gen/calc.js` (calculator maths, shared by browser and tests), `gen/calcdata.mjs`,
`gen/icons.mjs`, `gen/rebase.mjs` (`BASE_PATH` rewriting), front end in `gen/app.js`, `gen/calc-ui.js`, `gen/style.css`, and `serve.py`.

## Configuration

Defaults live in `gen/config.mjs`.

| var | default | use |
| --- | --- | --- |
| `SITE_URL` | `https://factorio.tail2b35ba.ts.net` | canonical/meta URLs, sitemap (gen time) |
| `BASE_PATH` | `''` | prefix for every root-relative link (gen time) |
| `FACTORIO_VERSION` | latest stable headless | pin a version (`build.sh`) |
| `NO_ICONS` | unset | `1` skips icon fetching (gen time) |
| `BIND_HOST` | `127.0.0.1` | `serve.py` bind address |

## Build, test, serve, deploy

- `./build.sh`: full rebuild. `npm run build` runs only `gen/gen.mjs` against an existing dump.
- `npm test`: node's built-in runner, no dependencies. Covers locale parsing, the data model (small fixture), calculator maths,
  `BASE_PATH` rebasing, `serve.py` dev mode and the shared `base.css` / `wikis` tests.
- `python3 serve.py [port] [root]` serves `build/site` (defaults: port **8749**, root `build/site`, host from `BIND_HOST`). GET/HEAD
  only, no directory listings or dotfiles, custom 404, conservative security headers (CSP allows only same-origin assets). Any
  non-default port or host turns on the purple dev theme (`--dev` / `--prod` force it, as do `WIKI_DEV` / `DEV`).
- `./deploy.sh` fast-forwards `main` to `origin/main`, runs `build.sh`, kickstarts `com.blaise.factorio-wiki.serve` and checks
  `127.0.0.1:8749`.
- launchd jobs in `hosting/`: `com.blaise.factorio-wiki.serve` (server) and `com.blaise.factorio-wiki.build` (nightly rebuild, 05:47).

## Known gaps

- Ammo damage counts only direct/projectile damage (shotgun, artillery and area effects show as 0 or partial).
- No resource-patch or map-generation details.
- The calculator ignores burner-machine fuel use, mining productivity research and byproduct reuse.
- Space Age labelling comes from the locale file that defines a name (first mod wins).

## Hosting: one Tailscale node per wiki

Tailscale can't make subdomains under one machine's name, so every wiki is its own userspace `tailscaled` node on blaises-mini
(`hosting/com.blaise.tailscaled-<name>.plist`, state in `~/.local/state/ts-<name>`). blaises-mini itself has no public Funnel.

| wiki | URL | local server | Funnel target |
| --- | --- | --- | --- |
| Factorio (this repo) | <https://factorio.tail2b35ba.ts.net> | 127.0.0.1:8749 | nginx on 127.0.0.1:8740 |
| Mindustry | <https://mindustry.tail2b35ba.ts.net> | 127.0.0.1:8747 | nginx on 127.0.0.1:8740 |
| shapez.io | <https://shapez.tail2b35ba.ts.net> | 127.0.0.1:8750 | nginx on 127.0.0.1:8740 |
| Space Engineers | <https://space-engineers.tail2b35ba.ts.net> | 127.0.0.1:8751 | serve.py directly |
| Space Engineers 2 | <https://space-engineers-2.tail2b35ba.ts.net> | 127.0.0.1:8752 | serve.py directly |
| shapez 2 | <https://shapez2.tail2b35ba.ts.net> | 127.0.0.1:8753 | serve.py directly |
| Elden Ring Nightreign | <https://nightreign.tail2b35ba.ts.net> | 127.0.0.1:8754 | serve.py directly |

- The first three Funnel to one nginx proxy on `127.0.0.1:8740` ([hosting/nginx.conf](hosting/nginx.conf), launchd
  `com.blaise.wiki-nginx`). It picks the backend by `Host` (or `X-Forwarded-Host`): `factorio.*` and `shapez.*` go to their own
  servers, anything else to Mindustry. Headers pass through untouched, so Mindustry's blueprint admin check still sees
  `Tailscale-User-Login`. After editing, reload with `launchctl kickstart -k gui/$(id -u)/com.blaise.wiki-nginx`.
- To add a wiki: serve it on its own port, copy a `com.blaise.tailscaled-*.plist` under the new name into
  `~/Library/LaunchAgents` and bootstrap it, then run `hosting/join-tailnet.sh NAME PORT` and open the login URL it prints (PORT
  defaults to 8740, the nginx proxy). Add the wiki to `gen/wikis.mjs` in mindustry-wiki and sync (below).

## Shared files

Byte-identical in every wiki repo: `gen/base.css` (design system: header, nav, Wikis link, search, tables, chips, cards, forms,
footer, 404), `gen/wikis.mjs` (the list behind `/wikis/`) and their tests (`tests/base-css.test.mjs`, `tests/wikis.test.mjs`).
`base.css` uses only CSS variables for color; each site's `gen/style.css` defines its palette in `:root`. The base-css test rejects
hard-coded colors and palettes missing a contract variable. The canonical copies live in mindustry-wiki: edit them there and run
its `scripts/sync-shared.sh`, which copies them into every sister checkout.
