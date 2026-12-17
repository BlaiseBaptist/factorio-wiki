# Factorio Wiki

A self-hosted, ad-free Factorio reference (base game + Space Age) generated from the game's own data. It is the sister of the
[Mindustry wiki](https://blaises-mini.tail2b35ba.ts.net:10000/) and shares its look, header, search and sortable tables.

Pages: home, items, fluids, recipes (plus recycling and crafting categories), research list and tech tree, buildings by kind
(assemblers, furnaces, drills, labs, belts, inserters, power, poles, turrets, beacons, rockets and space platform parts, pipes, storage,
trains, vehicles, circuits, defence, resources, enemies) with sortable comparison tables, modules, ammunition, planets/space locations,
space connections, asteroids, quality tiers, and a production calculator (machines per recipe category, modules, beacons, quality).
Space Age content (including quality, elevated rails and the recycler) carries a purple **Space Age** badge. Search is client-side.

## Pipeline

```
build.sh
  1. resolve version      https://factorio.com/api/latest-releases -> stable.headless   (or $FACTORIO_VERSION)
  2. download/extract     vendor/factorio (Linux headless), only when vendor/VERSION changes
  3. write mod-list.json  base, elevated-rails, quality, recycler, space-age
  4. dump data.raw        docker --context colima run --platform linux/amd64 ... factorio --dump-data
                          -> vendor/factorio/script-output/data-raw-dump.json (re-run only when the version changes)
  5. OUT=build/next node gen/gen.mjs, then swap build/next -> build/site atomically
```

The headless build ships no graphics. Icons are fetched best-effort from the official wiki by English name (index of wiki files,
size-capped, polite parallelism), cached in `vendor/icons` and copied into `build/site/icons`; anything missing falls back to a neat
coloured text placeholder, and the build never fails on icons (`NO_ICONS=1` skips fetching). Tech icons reuse the first unlocked
recipe's product icon.

Source layout: `gen/locale.mjs` (cfg parsing, localised strings), `gen/model.mjs` (items, recipes, techs, entities and relations),
`gen/stats.mjs` (per-entity stats, ammo, modules), `gen/calc.js` (calculator maths, shared by browser and tests), `gen/calcdata.mjs`
(compact calculator data), `gen/gen.mjs` (pages), `gen/app.js` / `gen/calc-ui.js` / `gen/style.css` (front end), `serve.py`.

## Configuration

Defaults live in `gen/config.mjs`; override with env vars at gen time:

| var | default | use |
| --- | --- | --- |
| `SISTER_URL` | `https://blaises-mini.tail2b35ba.ts.net:10000/` | header/footer/home link to the Mindustry wiki |
| `SITE_URL` | `https://blaises-mini.tail2b35ba.ts.net:10000/factorio/` | canonical/meta URLs, sitemap |
| `BASE_PATH` | `/factorio` | path prefix every root-relative link is written under (`''` for the root) |
| `FACTORIO_VERSION` | latest stable headless | pin a version |

## Hosting

`python3 serve.py [port] [root]` serves `build/site` (default port **8749**, root `build/site`, binds 127.0.0.1; `BIND_HOST` overrides).
GET/HEAD only, no directory listings or dotfiles, custom 404, conservative security headers (CSP allows only same-origin assets).
Any non-default port or host turns on the purple dev theme (`--prod` / `--dev` force it). Run it under launchd as
`com.blaise.factorio-wiki.serve`; `deploy.sh` fast-forwards `main`, runs `build.sh`, kickstarts that job and checks `127.0.0.1:8749`.
Public traffic reaches it through the shared nginx proxy at `/factorio/` (see below).

## Tests

`npm test` (node's built-in runner, no dependencies): locale parsing, data model and relations (on a small fixture), calculator maths.

## Known gaps

Ammo damage only counts direct/projectile damage (shotgun, artillery and area effects show as 0 or partial); no resource-patch or
map-generation details; calculator ignores fuel use of burner machines, mining productivity research, and byproduct reuse;
Space Age labelling comes from the locale file that defines a name (first mod wins).

## Hosting behind one endpoint

All the wikis share one Tailscale Funnel endpoint on blaises-mini,
<https://blaises-mini.tail2b35ba.ts.net:10000>, which points at a single nginx
front proxy on `127.0.0.1:8740` ([hosting/nginx.conf](hosting/nginx.conf)). nginx
splits by path:

- `/factorio/…` goes to this site on 8749 (prefix stripped). The generator writes
  every root-relative link under `BASE_PATH` (default `/factorio`, see
  [gen/config.mjs](gen/config.mjs) and [gen/rebase.mjs](gen/rebase.mjs)).
- Everything else goes to the Mindustry wiki on 8747, which stays at the root so
  its existing links keep working.

Request headers pass through untouched, so the Mindustry blueprint admin check
still sees `Tailscale-User-Login`. To add another wiki, serve it on its own port,
generate it under its own prefix and add a `location` block like `/factorio/`.

Setup: `brew install nginx`, copy `hosting/*.plist` into `~/Library/LaunchAgents`
and bootstrap them, then `sudo tailscale funnel --bg --https=10000 http://127.0.0.1:8740`.
Reload nginx after editing the config with
`launchctl kickstart -k gui/$(id -u)/com.blaise.wiki-nginx`.
