#!/usr/bin/env bash
set -euo pipefail

report_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
cd -- "$report_dir/../../.."
level=${1:?Indique o nível}
private_dir=${2:-}
read -r scope cdp < <(python3 scripts/y-mobile-scope.py crjm-y-mobile-n5a3)
unset Y_MOBILE_LOT Y_MOBILE_PRIVATE_DIR Y_MOBILE_FREEZE Y_MOBILE_TACTICS
report="$report_dir/mobile-n$level.json"
if [[ -n "$private_dir" ]]; then
  export Y_MOBILE_LOT=n5-a3-tactics Y_MOBILE_PRIVATE_DIR="$private_dir" Y_MOBILE_FREEZE="$report_dir/freeze.json"
  report="$report_dir/mobile-tactics.json"
fi
Y_MOBILE_SCOPE="$scope" HUB_CDP_URL="$cdp" Y_MOBILE_URL=http://127.0.0.1:3196/ \
  Y_WORKER_PATH='/ai/y/y.worker.js?v=n5-final-20261202' Y_MOBILE_LEVEL="$level" Y_MOBILE_REPORT="$report" \
  bun scripts/run-browser-gate.ts scripts/y-mobile-budget.ts
