#!/usr/bin/env bash
# Log a wiki's userspace Tailscale node in and point its Funnel at the wiki's server.
# Usage: hosting/join-tailnet.sh NAME PORT   (e.g. space-engineers 8755)
# Run on war; needs wiki-tailscaled@.service (mindustry-wiki hosting/) installed. Prints a login URL to open
# the first time; the node then answers at https://NAME.<tailnet>.ts.net.
set -euo pipefail
name="${1:?usage: $0 NAME PORT}"
port="${2:?usage: $0 NAME PORT}"
mkdir -p -m 700 "$HOME/.local/state/ts-$name"
systemctl --user enable --now "wiki-tailscaled@$name"
for _ in $(seq 20); do [[ -S "$HOME/.local/state/ts-$name/tailscaled.sock" ]] && break; sleep 0.5; done
ts=(tailscale --socket "$HOME/.local/state/ts-$name/tailscaled.sock")
"${ts[@]}" up --hostname="$name" --accept-dns=false
"${ts[@]}" funnel --bg "http://127.0.0.1:$port"
"${ts[@]}" funnel status
