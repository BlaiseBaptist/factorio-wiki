#!/usr/bin/env bash
# Rebuild the wiki: resolve the latest stable headless Factorio (or $FACTORIO_VERSION), dump data.raw in docker, generate the static site.
set -euo pipefail
cd "$(dirname "$0")"
export PATH="/opt/homebrew/opt/rustup/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
# One build at a time: concurrent runs share build/next and would clobber each other.
mkdir -p build
if ! mkdir build/.lock 2>/dev/null; then
  pid="$(cat build/.lock/pid 2>/dev/null || true)"
  if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then echo "another build (pid $pid) is running" >&2; exit 1; fi
  rm -rf build/.lock && mkdir build/.lock
fi
echo $$ > build/.lock/pid
trap 'rm -rf build/.lock' EXIT
VER="${FACTORIO_VERSION:-$(curl -fsSL https://factorio.com/api/latest-releases | python3 -c 'import json,sys;print(json.load(sys.stdin)["stable"]["headless"])')}"
mkdir -p vendor
if [[ "$(cat vendor/VERSION 2>/dev/null)" != "$VER" || ! -x vendor/factorio/bin/x64/factorio ]]; then
  echo "fetching Factorio headless $VER"
  curl -fsSL -o vendor/factorio.tar.xz.tmp "https://factorio.com/get-download/$VER/headless/linux64"
  rm -rf vendor/factorio.new && mkdir vendor/factorio.new
  tar -xJf vendor/factorio.tar.xz.tmp -C vendor/factorio.new --strip-components=1
  rm -f vendor/factorio.tar.xz.tmp
  rm -rf vendor/factorio && mv vendor/factorio.new vendor/factorio
  echo "$VER" > vendor/VERSION
  rm -f vendor/dump.version
fi
# Space Age + all DLC mods enabled for the dump
mkdir -p vendor/factorio/mods
cat > vendor/factorio/mods/mod-list.json <<'JSON'
{"mods":[{"name":"base","enabled":true},{"name":"elevated-rails","enabled":true},{"name":"quality","enabled":true},{"name":"recycler","enabled":true},{"name":"space-age","enabled":true}]}
JSON
DUMP=vendor/factorio/script-output/data-raw-dump.json
if [[ "$(cat vendor/dump.version 2>/dev/null)" != "$VER" || ! -s "$DUMP" ]]; then
  DOCKER=(docker)
  [[ "$(uname)" == Darwin ]] && DOCKER=(docker --context colima)
  # On Linux the container's root would own the dump, and the next update couldn't replace it.
  AS=(); [[ "$(uname)" == Linux ]] && AS=(--user "$(id -u):$(id -g)")
  if [[ "$(uname)" == Darwin ]] && ! "${DOCKER[@]}" info >/dev/null 2>&1; then
    echo "starting colima"; colima start >/dev/null 2>&1 || true
  fi
  echo "dumping data.raw (linux/amd64 container)"
  rm -f "$DUMP"
  "${DOCKER[@]}" run --rm ${AS[@]+"${AS[@]}"} --platform linux/amd64 -v "$PWD/vendor/factorio:/factorio" debian:stable-slim /factorio/bin/x64/factorio --dump-data
  [[ -s "$DUMP" ]] || { echo "dump failed" >&2; exit 1; }
  echo "$VER" > vendor/dump.version
fi
rm -rf build/next && mkdir -p build/next
# The static server (packages/wiki-serve, shared by every wiki); deploy.sh restarts it.
cargo build -q --release --manifest-path packages/wiki-serve/Cargo.toml
# The calculator's blueprint generator, for the browser (rustup target add wasm32-unknown-unknown).
cargo build -q --release --target wasm32-unknown-unknown --manifest-path packages/blueprint/Cargo.toml
OUT=build/next node gen/gen.mjs
# atomic-ish swap so the live site never serves a half-built tree
rm -rf build/old; [[ -d build/site ]] && mv build/site build/old; mv build/next build/site; rm -rf build/old
echo "built $VER at $(date)"
