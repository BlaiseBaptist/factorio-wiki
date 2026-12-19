#!/usr/bin/env bash
# Log a wiki's userspace Tailscale node in and point its Funnel at the wiki's server.
# Usage: hosting/join-tailnet.sh NAME [PORT]   (e.g. space-engineers 8751)
# PORT defaults to 8740, the nginx proxy the first three wikis share (hosting/nginx.conf);
# newer wikis pass their own serve.py port. Needs ~/Library/LaunchAgents/com.blaise.tailscaled-NAME.plist
# bootstrapped. Prints a login URL to open the first time; the node then answers at https://NAME.<tailnet>.ts.net.
set -euo pipefail
name="${1:?usage: $0 NAME [PORT]}"
port="${2:-8740}"
ts=(/opt/homebrew/bin/tailscale --socket "$HOME/.local/state/ts-$name/tailscaled.sock")
"${ts[@]}" up --hostname="$name" --accept-dns=false
"${ts[@]}" funnel --bg "http://127.0.0.1:$port"
"${ts[@]}" funnel status
