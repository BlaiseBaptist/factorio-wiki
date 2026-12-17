#!/usr/bin/env bash
# Log a wiki's userspace Tailscale node in and point its Funnel at the shared nginx proxy (127.0.0.1:8740),
# which routes by Host (hosting/nginx.conf). Usage: hosting/join-tailnet.sh NAME   (e.g. factorio)
# Needs ~/Library/LaunchAgents/com.blaise.tailscaled-NAME.plist bootstrapped. Prints a login URL to open
# the first time; the node then answers at https://NAME.<tailnet>.ts.net.
set -euo pipefail
name="${1:?usage: $0 NAME}"
ts=(/opt/homebrew/bin/tailscale --socket "$HOME/.local/state/ts-$name/tailscaled.sock")
"${ts[@]}" up --hostname="$name" --accept-dns=false
"${ts[@]}" funnel --bg http://127.0.0.1:8740
"${ts[@]}" funnel status
