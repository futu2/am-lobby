#!/usr/bin/env bash
# AM游戏大厅 launcher for Linux (non-Nix).
set -euo pipefail

cd "$(dirname "$(readlink -f "$0")")"

if [[ ! -x ./am-lobby ]]; then
    echo "am-lobby not found or not executable. Extract the whole archive, then:" >&2
    echo "  chmod +x am-lobby" >&2
    exit 1
fi

# Optional: fix the port instead of picking a random free one.
# export LOBBY_CLIENT_PORT=18734

exec ./am-lobby "$@"
