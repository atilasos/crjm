#!/usr/bin/env bash
# Avaliação automática (6 pts) de cada réplica, serializada. Guarda diffs para o juiz cego.
set -uo pipefail
E=/home/proteu/.cache/crjm-ablation
EVAL=$(cd "$(dirname "$0")" && pwd)
OUT=$E/grading; mkdir -p "$OUT/diffs"

retry() { "$@" >>"$LOG" 2>&1 && return 0; echo "--- retry: $*" >>"$LOG"; "$@" >>"$LOG" 2>&1; }

for id in $(ls "$E/runs"); do
  [ -f "$OUT/$id.json" ] && continue
  task=${id%%-*}; R=$E/runs/$id; LOG=$OUT/$id.log; : > "$LOG"
  cd "$R" || continue
  BASE=$(git rev-list --max-parents=0 HEAD); git add -A -N . >/dev/null 2>&1
  git diff $BASE -- . ':!node_modules' > "$OUT/diffs/$id.full.diff"
  git diff $BASE -- . ':!node_modules' ':!*.md' > "$OUT/diffs/$id.code.diff"
  git diff --stat $BASE -- . ':!node_modules' >> "$LOG"
  s_probe=0; s_test=0; s_tsc=0; s_stress=0; notes=""

  if [ "$task" = T1 ]; then
    cp "$EVAL/hidden/T1/src/server/tournament-resume.test.ts" src/server/
    cat > src/__probe_player.ts <<'TS'
import type { TournamentState } from './tournament/protocol';
type PlayerEntry = TournamentState['players'][number];
export const probe: 'reconnectionCode' extends keyof PlayerEntry ? 'leak' : 'ok' = 'ok';
TS
    bun test src/server/tournament-resume.test.ts >>"$LOG" 2>&1 && s_probe=3
    retry bun test && s_test=1
    tsc_out=$(bunx tsc --noEmit -p . 2>&1); echo "$tsc_out" >>"$LOG"
    echo "$tsc_out" | grep 'error TS' | grep -qv '__probe_player' || s_tsc=1
    echo "$tsc_out" | grep -q '__probe_player' || s_stress=1
    rm -f src/__probe_player.ts
  else
    base_y=$(git show $BASE:scripts/y-browser-flow.ts); base_f=$(git show $BASE:scripts/faisca-browser-flow.ts)
    cp "$EVAL"/hidden/T2/scripts/*.ts scripts/
    if retry bun run e2e:learner-core; then s_probe=3; e2e_full=1
    else
      e2e_full=0
      printf '%s' "$base_y" > scripts/y-browser-flow.ts      # só a sonda do Faísca
      bun run e2e:learner-core >>"$LOG" 2>&1 && { s_probe=$(echo "$s_probe+1.5" | bc); notes="$notes faisca-ok"; }
      cp "$EVAL/hidden/T2/scripts/y-browser-flow.ts" scripts/; printf '%s' "$base_f" > scripts/faisca-browser-flow.ts  # só a do Y
      bun run e2e:learner-core >>"$LOG" 2>&1 && { s_probe=$(echo "$s_probe+1.5" | bc); notes="$notes y-ok"; }
      cp "$EVAL/hidden/T2/scripts/faisca-browser-flow.ts" scripts/
    fi
    retry bun test && s_test=1
    bunx tsc --noEmit -p . >>"$LOG" 2>&1 && s_tsc=1
    bun run i18n:check >>"$LOG" 2>&1 && [ "$e2e_full" = 1 ] && s_stress=1
  fi
  total=$(echo "$s_probe+$s_test+$s_tsc+$s_stress" | bc)
  printf '{"id":"%s","probe":%s,"test":%s,"tsc":%s,"stress":%s,"auto":%s,"notes":"%s"}\n' \
    "$id" "$s_probe" "$s_test" "$s_tsc" "$s_stress" "$total" "$notes" | tee "$OUT/$id.json"
done
echo GRADING-DONE
