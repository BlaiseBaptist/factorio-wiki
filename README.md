# Factorio Wiki

A self-hosted, ad-free Factorio reference (base game + Space Age) generated from the game's own data. It is a sister of the
[Mindustry wiki](https://mindustry.tail2b35ba.ts.net) and shares its look, header, search and sortable tables. The **Wikis** link
in the header (and **Other wikis** in the footer) opens `/wikis/`, which lists every sister wiki.

Pages: home, items, fluids, recipes (plus recycling and crafting categories), technology list and technology tree, buildings by kind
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
| `SITE_URL` | `https://factorio.tail2b35ba.ts.net` | canonical/meta URLs, sitemap |
| `BASE_PATH` | `''` | path prefix every root-relative link is written under (`''` for the root) |
| `FACTORIO_VERSION` | latest stable headless | pin a version |

## Hosting

`python3 serve.py [port] [root]` serves `build/site` (default port **8749**, root `build/site`, binds 127.0.0.1; `BIND_HOST` overrides).
GET/HEAD only, no directory listings or dotfiles, custom 404, conservative security headers (CSP allows only same-origin assets).
Any non-default port or host turns on the purple dev theme (`--prod` / `--dev` force it). Run it under launchd as
`com.blaise.factorio-wiki.serve`; `deploy.sh` fast-forwards `main`, runs `build.sh`, kickstarts that job and checks `127.0.0.1:8749`.
Public traffic reaches it through its own Tailscale node (see below).

## Tests

`npm test` (node's built-in runner, no dependencies): locale parsing, data model and relations (on a small fixture), calculator maths.

## Known gaps

Ammo damage only counts direct/projectile damage (shotgun, artillery and area effects show as 0 or partial); no resource-patch or
map-generation details; calculator ignores fuel use of burner machines, mining productivity research, and byproduct reuse;
Space Age labelling comes from the locale file that defines a name (first mod wins).

## Hosting: one Tailscale node per wiki

| wiki | URL | local server | Funnel target |
| --- | --- | --- | --- |
| Factorio (this repo) | <https://factorio.tail2b35ba.ts.net> | 127.0.0.1:8749 | nginx on 127.0.0.1:8740 |
| Mindustry | <https://mindustry.tail2b35ba.ts.net> | 127.0.0.1:8747 | nginx on 127.0.0.1:8740 |
| shapez.io | <https://shapez.tail2b35ba.ts.net> | 127.0.0.1:8750 | nginx on 127.0.0.1:8740 |
| Space Engineers | <https://space-engineers.tail2b35ba.ts.net> | 127.0.0.1:8751 | serve.py directly |
| Space Engineers 2 | <https://space-engineers-2.tail2b35ba.ts.net> | 127.0.0.1:8752 | serve.py directly |
| shapez 2 | <https://shapez2.tail2b35ba.ts.net> | 127.0.0.1:8753 | serve.py directly |
| Elden Ring Nightreign | <https://nightreign.tail2b35ba.ts.net> | 127.0.0.1:8754 | serve.py directly |

Tailscale can't make subdomains under one machine's name, so every wiki is its own
userspace `tailscaled` node on blaises-mini (`com.blaise.tailscaled-<name>.plist` in
each wiki's `hosting/`, state in `~/.local/state/ts-<name>`). blaises-mini itself runs
no public Funnel.

The newer wikis' nodes Funnel straight to their own `serve.py`. The first three still
Funnel to one nginx proxy on `127.0.0.1:8740` ([hosting/nginx.conf](hosting/nginx.conf)),
which picks the backend by `Host` (or `X-Forwarded-Host`) and sends anything that isn't
Factorio or shapez to Mindustry. Request headers pass through untouched, so the
Mindustry blueprint admin check still sees `Tailscale-User-Login`. Reload nginx after
editing with `launchctl kickstart -k gui/$(id -u)/com.blaise.wiki-nginx`.

To add a wiki: serve it on its own port, copy a `com.blaise.tailscaled-*.plist` under
the new name into `~/Library/LaunchAgents` and bootstrap it, then run
`hosting/join-tailnet.sh NAME PORT` and open the login URL it prints. Add it to
`gen/wikis.mjs` in mindustry-wiki and sync (below).


## Shared files

These files are byte-identical in every wiki repo: `gen/base.css`, the design system (header, nav, the Wikis link, search, tables, chips, cards, buttons, forms, footer, 404); `gen/wikis.mjs`, the list of wikis behind `/wikis/`; and the tests guarding them (`tests/base-css.test.mjs`, `tests/wikis.test.mjs`). base.css uses only CSS variables for color; each site's `gen/style.css` defines its own palette in `:root` plus site-specific rules. The canonical copies live in mindustry-wiki: edit them there and run its `scripts/sync-shared.sh`, which copies them into every sister checkout. `tests/base-css.test.mjs` guards against hard-coded colors in base.css and a palette missing any contract variable.
