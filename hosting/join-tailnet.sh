#!/usr/bin/env bash
# Join the per-site userspace Tailscale nodes and publish each wiki on its own subdomain with Funnel:
#   factorio.<tailnet>.ts.net, mindustry.<tailnet>.ts.net -> nginx on 127.0.0.1:8740 (hosting/nginx.conf),
#   which routes by Host to 8749 (this repo) and 8747 (BlaiseBaptist/mindustry-wiki).
# Usage: hosting/join-tailnet.sh /path/to/authkey-file   (reusable, non-ephemeral, untagged key)
set -euo pipefail
key="${1:?usage: $0 AUTHKEY_FILE}"
for name in factorio mindustry; do
  ts=(/opt/homebrew/bin/tailscale --socket "$HOME/.local/state/ts-$name/tailscaled.sock")
  "${ts[@]}" up --hostname="$name" --auth-key="file:$key" --accept-dns=false
  "${ts[@]}" funnel --bg http://127.0.0.1:8740
  "${ts[@]}" funnel status
done
