#!/usr/bin/env bash
set -euo pipefail

report_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
cd -- "$report_dir/../../.."

for report in n5-n4-normal n5-n4-reduced n5-n4-empty tactics tactics-reduced; do
  printf '%s\n' "$report"
  bun scripts/y-arena.ts replay --input "$report_dir/$report.json" --freeze "$report_dir/freeze.json"
done
bun scripts/y-arena.ts prove --input "$report_dir/tactical-receipt.json"
bun "$report_dir/replay-evidence.mjs"
