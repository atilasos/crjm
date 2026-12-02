#!/usr/bin/env bash
set -euo pipefail

output=${1:?Pass the directory containing baseline.json and mobile.json}
stage=${2:-all}
dir=artifacts/y-arena/dev-n5-a3
run() {
  local name=$1 opponent=$2 mode=$3 pairs=$4
  shift 4
  if [[ -s "$output/$name.json" ]]; then
    return
  fi
  local cpu=()
  [[ -z "${Y_ARENA_CPU:-}" ]] || cpu=(taskset -c "$Y_ARENA_CPU")
  flock -x /tmp/crjm-y-benchmark.lock "${cpu[@]}" bun "$dir/measure.ts" \
    --opponent "$opponent" --mode "$mode" --pairs "$pairs" --seed "y-n5-dev-a3-confirm-$name-v1" \
    --out "$output/$name.json" --exclude "$output/baseline.json" "$@"
}
run reference-normal reference normal 50
if [[ "$stage" == reference-normal ]]; then
  exit
fi
run n4-normal n4 normal 50 --exclude "$output/reference-normal.json"
limits=$(jq -er '[.completedWorkP10.opening, .completedWorkP10.midgame, .completedWorkP10.endgame] | join(",")' "$output/mobile.json")
run reference-reduced reference reduced 50 --candidate-work "$limits" \
  --exclude "$output/reference-normal.json" --exclude "$output/n4-normal.json"
run n4-reduced n4 reduced 50 --candidate-work "$limits" \
  --exclude "$output/reference-normal.json" --exclude "$output/n4-normal.json" --exclude "$output/reference-reduced.json"
run n4-empty n4 empty 25 --exclude "$output/reference-normal.json" --exclude "$output/n4-normal.json" \
  --exclude "$output/reference-reduced.json" --exclude "$output/n4-reduced.json"
