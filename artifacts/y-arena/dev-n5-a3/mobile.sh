#!/usr/bin/env bash
set -euo pipefail

output=${1:?Pass an output path}
session=${2:-crjm-y-mobile-a3}
level=${3:-5}
dir=artifacts/y-arena/dev-n5-a3
server_url=$(mktemp)
bun "$dir/serve-worker.ts" > "$server_url" &
server_pid=$!
trap 'kill "$server_pid" 2>/dev/null || true; rm -f "$server_url"' EXIT
for ((trial=0; trial < 100; trial++)); do
  [[ -s "$server_url" ]] && break
  sleep .05
done
read -r Y_MOBILE_SCOPE HUB_CDP_URL < <(python3 scripts/y-mobile-scope.py "$session")
read -r Y_MOBILE_URL < "$server_url"
Y_MOBILE_LEVEL="$level" Y_MOBILE_REPORT="$output" Y_MOBILE_WORKER=/y.worker.js \
  Y_MOBILE_WORKER_SHA=$(bun scripts/y-arena.ts fingerprints | jq -r .workerSha256) \
  bash -c 'Y_MOBILE_SCOPE="$1" HUB_CDP_URL="$2" Y_MOBILE_URL="$3" \
    Y_WORKER_PATH="$Y_MOBILE_WORKER?v=$Y_MOBILE_WORKER_SHA" \
    env -u Y_MOBILE_LOT -u Y_MOBILE_PRIVATE_DIR -u Y_MOBILE_FREEZE -u Y_MOBILE_TACTICS \
    bun scripts/run-browser-gate.ts scripts/y-mobile-budget.ts' bash "$Y_MOBILE_SCOPE" "$HUB_CDP_URL" "$Y_MOBILE_URL"
