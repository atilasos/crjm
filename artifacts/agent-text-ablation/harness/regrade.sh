#!/usr/bin/env bash
# Repontuação após dois defeitos do harness (registados em RESULTS.md):
#  1. a sonda e2e do T2 exige dist/ (bun run build -- --skip-wasm) — faltava nas cópias;
#  2. scripts/repo-invariants.test.ts falhava sem docs/deployment (condições B/C) — usa-se a versão corrigida.
set -uo pipefail
E=/home/proteu/.cache/crjm-ablation
EVAL=$(cd "$(dirname "$0")" && pwd)
M=/home/proteu/.t3/worktrees/crjm/t3-dc05d48a-68472ae04237b651
OUT=$E/grading
retry() { "$@" >>"$LOG" 2>&1 && return 0; echo "--- retry: $*" >>"$LOG"; "$@" >>"$LOG" 2>&1; }

for id in $(ls "$E/runs"); do
  task=${id%%-*}; R=$E/runs/$id; LOG=$OUT/$id.regrade.log; : > "$LOG"
  cd "$R" || continue
  BASE=$(git rev-list --max-parents=0 HEAD)
  old=$(cat "$OUT/$id.json")
  get() { python3 -c "import json,sys; print(json.loads(sys.argv[1])[sys.argv[2]])" "$old" "$1"; }
  s_probe=$(get probe); s_test=$(get test); s_tsc=$(get tsc); s_stress=$(get stress); notes=""
  cp "$M/scripts/repo-invariants.test.ts" scripts/
  if [ "$s_test" = 0 ]; then retry bun test && s_test=1; fi
  if [ "$task" = T2 ]; then
    s_probe=0; e2e_full=0
    bun run build -- --skip-wasm >>"$LOG" 2>&1
    cp "$EVAL"/hidden/T2/scripts/*.ts scripts/
    if retry bun run e2e:learner-core; then s_probe=3; e2e_full=1
    else
      git show "$BASE:scripts/y-browser-flow.ts" > scripts/y-browser-flow.ts
      bun run e2e:learner-core >>"$LOG" 2>&1 && { s_probe=$(echo "$s_probe+1.5" | bc); notes="$notes faisca-ok"; }
      cp "$EVAL/hidden/T2/scripts/y-browser-flow.ts" scripts/; git show "$BASE:scripts/faisca-browser-flow.ts" > scripts/faisca-browser-flow.ts
      bun run e2e:learner-core >>"$LOG" 2>&1 && { s_probe=$(echo "$s_probe+1.5" | bc); notes="$notes y-ok"; }
      cp "$EVAL/hidden/T2/scripts/faisca-browser-flow.ts" scripts/
    fi
    s_stress=0; bun run i18n:check >>"$LOG" 2>&1 && [ "$e2e_full" = 1 ] && s_stress=1
  fi
  total=$(echo "$s_probe+$s_test+$s_tsc+$s_stress" | bc)
  printf '{"id":"%s","probe":%s,"test":%s,"tsc":%s,"stress":%s,"auto":%s,"notes":"%s"}\n' \
    "$id" "$s_probe" "$s_test" "$s_tsc" "$s_stress" "$total" "$notes" | tee "$OUT/$id.v2.json"
done
echo REGRADE-DONE
