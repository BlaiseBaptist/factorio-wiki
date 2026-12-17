#!/usr/bin/env bash
# Join the per-site userspace Tailscale nodes and publish each wiki on its own subdomain with Funnel:
#   factorio.<tailnet>.ts.net  -> 127.0.0.1:8749 (this repo)
#   mindustry.<tailnet>.ts.net -> 127.0.0.1:8747 (BlaiseBaptist/mindustry-wiki)
# Usage: hosting/join-tailnet.sh /path/to/authkey-file   (reusable, non-ephemeral, untagged key)
set -euo pipefail
key="${1:?usage: $0 AUTHKEY_FILE}"
for site in factorio:8749 mindustry:8747; do
  name="${site%%:*}" port="${site##*:}"
  ts=(/opt/homebrew/bin/tailscale --socket "$HOME/.local/state/ts-$name/tailscaled.sock")
  "${ts[@]}" up --hostname="$name" --auth-key="file:$key" --accept-dns=false
  "${ts[@]}" funnel --bg "http://127.0.0.1:$port"
  "${ts[@]}" funnel status
done
