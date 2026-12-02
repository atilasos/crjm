#!/usr/bin/env bash
set -euo pipefail

output=${1:?Pass the directory containing mobile.json}
dir=artifacts/y-arena/dev-n5-a3
base=$(mktemp -d)
trap 'rm -rf "$base"' EXIT
git archive f38689e9 src scripts/y-arena-data.ts | tar -x -C "$base"
mkdir -p "$base/$dir"
cp "$dir/preservation.ts" "$base/$dir/"
output=$(realpath "$output")
limits=$(jq -er '[.completedWorkP10.opening,.completedWorkP10.midgame,.completedWorkP10.endgame] | join(",")' "$output/mobile.json")
(
  flock -x 9
  (cd "$base"; bun "$dir/preservation.ts" > "$output/preservation-a2.json")
  bun "$dir/preservation.ts" > "$output/preservation.json"
  cmp "$output/preservation-a2.json" "$output/preservation.json"
  bun "$dir/tactics.ts" "$limits" > "$output/tactics.json"
  bun run build > "$output/build.log" 2>&1
  bunx tsc --noEmit > "$output/tsc.log" 2>&1
  bun test > "$output/tests.log" 2>&1
  bun run i18n:check > "$output/i18n.log" 2>&1
) 9>/tmp/crjm-y-benchmark.lock
