#!/usr/bin/env bash
set -euo pipefail

output_dir="${1:?Pass an empty output directory}"
mkdir -p "$output_dir"
run() {
  local mode="$1" pairs="$2"
  shift 2
  bun scripts/y-arena.ts --higher 5 --lower 4 --mode "$mode" --pairs "$pairs" \
    --seed "y-n5-dev-a2-${mode}-v1" --out "$output_dir/$mode.json" "$@"
  bun scripts/y-arena.ts replay --input "$output_dir/$mode.json"
  zstd -q --keep "$output_dir/$mode.json" -o "$output_dir/$mode.json.zst"
}
run empty 25
run reduced 50 --config artifacts/y-arena/n5-a1/reduced-config.json
run normal 50
