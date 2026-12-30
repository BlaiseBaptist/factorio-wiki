# Factorio Wiki

A self-hosted, ad-free Factorio reference (base game + Space Age) generated from the game's own `data.raw`. It is a sister of the
[Mindustry wiki](https://mindustry.tail2b35ba.ts.net) and shares its look, header, search and sortable tables. The header **Wikis**
link (footer: **Other wikis**) opens `/wikis/`, which lists every sister wiki.

Pages: items, fluids, recipes (plus recycling), technologies and tech tree, buildings by kind (sortable comparison tables), modules,
ammunition, planets, space connections, asteroids, quality tiers and a production calculator (machines, modules, beacons, quality)
that can lay a whole chain out as one blueprint string.
Space Age content carries a purple **Space Age** badge. Search is client-side.

## Pipeline

`build.sh` (one build at a time, guarded by `build/.lock`):

1. Resolve the version from `https://factorio.com/api/latest-releases` (`stable.headless`), or `$FACTORIO_VERSION`.
2. Download the Linux headless build into `vendor/factorio` when `vendor/VERSION` changes.
3. Write `mod-list.json` enabling base, elevated-rails, quality, recycler and space-age.
4. Dump `data.raw` with `docker run --platform linux/amd64 ... factorio --dump-data` (through colima on a Mac) to
   `vendor/factorio/script-output/data-raw-dump.json`. We re-dump only when the version changes or the dump is missing.
5. Run `OUT=build/next node gen/gen.mjs`, then swap `build/next` into `build/site`.

The headless build has no graphics, so icons are fetched best-effort from the official wiki by English name (size-capped, six
parallel workers), cached in `vendor/icons` and copied to `build/site/icons`. Missing icons fall back to a text placeholder, and the
build never fails on icons (`NO_ICONS=1` skips fetching). Tech icons reuse the first unlocked recipe's icon.

Sources: `gen/gen.mjs` (pages), `gen/model.mjs` (items, recipes, techs, entities), `gen/stats.mjs` (entity stats, ammo, modules),
`gen/locale.mjs` (cfg and strings), `gen/calc.js` (calculator maths, shared by browser and tests), `gen/calcdata.mjs`,
`gen/icons.mjs`, `gen/rebase.mjs` (`BASE_PATH` rewriting), front end in `gen/app.js`, `gen/calc-ui.js`, `gen/style.css`, and the server, `packages/wiki-serve`.

## Blueprints

**Make a blueprint** in the calculator turns the chain into one blueprint that makes the whole requested rate. `gen/blueprint.js` builds
the request, and `packages/blueprint` (Rust, compiled to WebAssembly) lays it out in a worker; the steps are described in its `src/lib.rs`.
The search is a heuristic, so layouts work but are not the smallest possible. Every layout is checked before it is shown, and the
page says why when there is none.

- **Stacking**: belts are planned with up to four items in one place (`stack` in the page's URL lowers it). Stack inserters are used where
  a product would not fit on one lane otherwise, and where one replaces several other inserters; their hand size is set to the stack
  height. Inlets marked as stacked need a belt that arrives stacked. If no stacked layout works, unstacked belts are tried.
- `build.sh` needs `rustup target add wasm32-unknown-unknown`.
- `node tests/blueprint-sim/run.mjs [item@rate ...]` places blueprints in the real game (docker, after `build.sh`) and measures what
  comes out. Set `WARM` (ticks) higher for chains with a lot of fluid or long belts to fill
  (stacked utility science needs 700000), and
  `STACK` (1 to 4) for how high research lets belts stack.
- Not supported: beacons, quality modules, rocket silos and more than 1500 machines. Mining is not included: ore comes in on belts.
  Byproducts leave through outlets of their own instead of being reused, so a blueprint can take in more than the chain shows.

## Configuration

Defaults live in `gen/config.mjs`.

| var | default | use |
| --- | --- | --- |
| `SITE_URL` | `https://factorio.tail2b35ba.ts.net` | canonical/meta URLs, sitemap (gen time) |
| `BASE_PATH` | `''` | prefix for every root-relative link (gen time) |
| `FACTORIO_VERSION` | latest stable headless | pin a version (`build.sh`) |
| `NO_ICONS` | unset | `1` skips icon fetching (gen time) |
| `BIND_HOST` | `127.0.0.1` | server bind address |

## Build, test, serve, deploy

- `./build.sh`: full rebuild. `npm run build` runs only `gen/gen.mjs` against an existing dump.
- `npm test`: node's built-in runner, plus cargo for the server and the blueprint generator. Covers locale parsing, the data model (small fixture), calculator maths,
  `BASE_PATH` rebasing and the shared `base.css` / `wikis` / server tests. The Bend proofs run separately (below).
- `packages/wiki-serve/target/release/wiki-serve [port] [root] [host]` (Rust, `packages/wiki-serve`, built by `build.sh`) serves `build/site` (defaults: port **8749**, root `build/site`, host from `BIND_HOST`). GET/HEAD
  only, no directory listings or dotfiles, custom 404, conservative security headers (CSP allows only same-origin assets). Any
  non-default port or host turns on the dev theme in `hosting/dev-theme.css` (`--dev` / `--prod` force it, as do `WIKI_DEV` / `DEV`).
  The default port is in `hosting/serve.conf`.
- `./deploy.sh` fast-forwards `main` to `origin/main`, runs `build.sh`, installs the systemd units from `hosting/`, restarts `factorio-wiki.service` and checks
  `127.0.0.1:8749`.
- systemd user units on war, from `hosting/`: `factorio-wiki.service` (server) and `factorio-wiki-build.timer` (nightly rebuild, 05:47).

## Blueprint laws (offline)

[LAWS.bend](LAWS.bend) states what an ideal blueprint generator must do; [PROOF.bend](PROOF.bend) proves it. Given any feasible
seed, an exact feasibility decision procedure and proved cost ceilings, the generator returns the blueprint with the least area,
then the fewest items, among all legal blueprints that serve the request. The rule here is **one blueprint, placed once**: unlike
the Mindustry wiki's laws, which these follow, there is no copy count, so a layout that needs tiling does not serve the request.

[Objective.bend](Objective.bend) holds the score and lists the Factorio rules a model must implement, and
[Ceiling.bend](Ceiling.bend) derives the ceilings from a per-tile price.

`npm run test:proofs` rechecks everything with the BendTT kernel (Bend 2.0.41 and Lean 4.34.0 on PATH, or `BEND` set to the Bend
binary). The tests use synthetic rules: no Factorio placement and production model, exact decision procedure or seed search exists
yet, and the site does not use these files.

## Known gaps

- Ammo damage counts only direct/projectile damage (shotgun, artillery and area effects show as 0 or partial).
- No resource-patch or map-generation details.
- The calculator ignores burner-machine fuel use and mining productivity research.
- Space Age labelling comes from the locale file that defines a name (first mod wins).

## Hosting: one Tailscale node per wiki

Tailscale can't make subdomains under one machine's name, so every wiki is its own userspace `tailscaled` node on war
(`wiki-tailscaled@NAME.service`, a template in mindustry-wiki's `hosting/`, with state in `~/.local/state/ts-NAME`). That state
can't be copied between macOS and Linux: Tailscale rejects it, so register a new node instead.

Each node's Funnel points straight at that wiki's server:

| wiki | URL | local server |
| --- | --- | --- |
| Factorio (this repo) | <https://factorio.tail2b35ba.ts.net> | 127.0.0.1:8749 |
| Mindustry | <https://mindustry.tail2b35ba.ts.net> | 127.0.0.1:8747 |
| shapez.io | <https://shapez.tail2b35ba.ts.net> | 127.0.0.1:8750 |
| Space Engineers | <https://space-engineers.tail2b35ba.ts.net> | 127.0.0.1:8755 |
| Space Engineers 2 | <https://space-engineers-2.tail2b35ba.ts.net> | 127.0.0.1:8752 |
| shapez 2 | <https://shapez2.tail2b35ba.ts.net> | 127.0.0.1:8753 |
| Elden Ring Nightreign | <https://nightreign.tail2b35ba.ts.net> | 127.0.0.1:8754 |

To add a wiki: serve it on its own port, run `hosting/join-tailnet.sh NAME PORT` on war
and open the login URL it prints. Add the wiki to `gen/wikis.mjs`
in mindustry-wiki and sync (below).

## Shared files

Byte-identical in every wiki repo: `gen/base.css` (design system: header, nav, Wikis link, search, tables, chips, cards, forms,
footer, 404), `gen/wikis.mjs` (the list behind `/wikis/`) and their tests (`tests/base-css.test.mjs`, `tests/wikis.test.mjs`), and the static server `packages/wiki-serve` with
`tests/wiki-serve.test.mjs` and `tests/helpers/wiki-serve.mjs`. `hosting/serve.conf` (port) and `hosting/dev-theme.css` are this
site's own.
`base.css` uses only CSS variables for color; each site's `gen/style.css` defines its palette in `:root`. The base-css test rejects
hard-coded colors and palettes missing a contract variable. The canonical copies live in mindustry-wiki: edit them there and run
its `scripts/sync-shared.sh`, which copies them into every sister checkout.
