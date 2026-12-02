#!/usr/bin/env bash
set -euo pipefail

report_dir=artifacts/y-arena/n5-a2
private_dir=${1:?Indique o diretório privado do avaliador}
freeze=$report_dir/freeze.json
test "$(git rev-parse --short HEAD)" = f38689e9
jq -ne --slurpfile n4 "$report_dir/mobile-n4.json" --slurpfile n5 "$report_dir/mobile-n5.json" '
  if ($n4[0].passed and $n5[0].passed) then
    {"4":{workLimits:$n4[0].completedWorkP10},"5":{workLimits:$n5[0].completedWorkP10}}
  else error("Mobile calibration failed") end
' > "$report_dir/reduced-config.json"
test -z "$(find "$private_dir" -maxdepth 1 -name 'n5-a2-*-started.sha256' -print -quit)"
bun scripts/y-arena.ts freeze --attempt n5-a2 --private-dir "$private_dir" \
  --mobile-evidence "$report_dir/mobile-n4.json" --mobile-evidence "$report_dir/mobile-n5.json" \
  --reduced-config "$report_dir/reduced-config.json" --out "$freeze" > "$report_dir/freeze.log"
cmp <(sha256sum "$freeze" | cut -d' ' -f1) "$private_dir/n5-a2-frozen.sha256"
jq -e --slurpfile fp "$report_dir/fingerprints.json" 'pick(.engineSha256,.workerSha256,.arenaSha256) == $fp[0]' "$freeze"
for level in 4 5; do
  cmp <(jq -r --arg level "$level" '.mobileByLevel[$level].sha256' "$freeze") \
    <(sha256sum "$report_dir/mobile-n$level.json" | cut -d' ' -f1)
done
bun -e 'import {engineHash,verifyExternalFreeze} from "./scripts/y-arena-runtime"; console.log((await verifyExternalFreeze(process.argv[1],"n5-a2",process.argv[2],await engineHash())).freezeSha256)' "$private_dir" "$freeze"
files=("$freeze" "$report_dir/mobile-n4.json" "$report_dir/mobile-n5.json" "$report_dir/reduced-config.json")
git add -- "${files[@]}"
git commit --only -m "Selar candidatura N5-A2 antes da avaliação reservada" -- "${files[@]}"
git show --format='%H %cI' --name-status HEAD
sha256sum "$freeze"
