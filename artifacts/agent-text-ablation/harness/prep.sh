#!/usr/bin/env bash
# Prepara bases das tarefas, condições A/B/C e repositórios isolados por réplica.
set -euo pipefail
REPO=/home/proteu/.t3/worktrees/crjm/t3-dc05d48a-68472ae04237b651
P=c0e69257
EVAL=$(cd "$(dirname "$0")" && pwd)
OUT=/home/proteu/.cache/crjm-ablation
STAGE=$OUT/_stage
rm -rf "$OUT"; mkdir -p "$OUT" "$EVAL/hidden"

export_tree() { rm -rf "$1"; mkdir -p "$1"; git -C "$REPO" archive "$P" | tar -x -C "$1"; }

# ---------- sondas escondidas (versões finais em P) ----------
mkdir -p "$EVAL/hidden/T1/src/server" "$EVAL/hidden/T2/scripts"
git -C "$REPO" show "$P:src/server/tournament-resume.test.ts" > "$EVAL/hidden/T1/src/server/tournament-resume.test.ts"
for f in winner-browser-check.ts faisca-browser-flow.ts y-browser-flow.ts classroom-ui-smoke.ts; do
  git -C "$REPO" show "$P:scripts/$f" > "$EVAL/hidden/T2/scripts/$f"
done

# ---------- T1: reverter c2156ae1 + 41df37eb ----------
export_tree "$STAGE/T1"
( cd "$STAGE/T1" && git -C "$REPO" show 41df37eb | git apply -R && git -C "$REPO" show c2156ae1 | git apply -R )

# ---------- T2: reverter o anúncio de vencedor de 368d8011 ----------
export_tree "$STAGE/T2"
( cd "$STAGE/T2"
  for f in src/games/faisca/FaiscaGame.tsx scripts/faisca-browser-flow.ts scripts/y-browser-flow.ts; do
    git -C "$REPO" show 368d8011 -- "$f" | git apply -R
  done
  python3 - <<'PY'
import re
p='src/games/y/YGame.tsx'; s=open(p).read()
s=s.replace("import { WinnerAnnouncement } from '../../components/WinnerAnnouncement';\n","")
s=s.replace("  const [mostrarVencedor, setMostrarVencedor] = useState(false);\n","")
s=re.sub(r"\n[ \t]*setMostrarVencedor\((true|false)\);","",s)
s=re.sub(r"\n    \{mostrarVencedor && <WinnerAnnouncement[\s\S]*?/>\}","",s)
assert 'Vencedor' not in s and 'WinnerAnnouncement' not in s, 'YGame revert incompleto'
open(p,'w').write(s)
p='scripts/classroom-ui-smoke.ts'; s=open(p).read()
s=s.replace("import { checkWinnerAnnouncement } from './winner-browser-check';\n","")
s=re.sub(r"\n[ \t]*await checkWinnerAnnouncement\([^\n]*\);","",s)
assert 'checkWinnerAnnouncement' not in s
open(p,'w').write(s)
PY
  rm scripts/winner-browser-check.ts
  ! grep -rn "WinnerAnnouncement\|checkWinnerAnnouncement" src/games/faisca src/games/y scripts )

# ---------- conjuntos de texto ----------
D_FILES=(CONTEXT.md NOTES.md docs/agents/domain.md docs/agents/reviews docs/agents/PEDAGOGY-GAMIFICATION.md
  docs/agents/PEDAGOGY-MODEL.md docs/agents/CHAMPIONSHIP-TRAINING-PATHS.md docs/PERCURSOS-CAMPEONATO.md
  docs/PLANO-Y-IA.md docs/design docs/research workflows)
P_FILES=(docs/agents/issue-tracker.md docs/agents/triage-labels.md docs/agents/AI-TRAINING-STATUS-2026-07-18.md
  docs/agents/EVALUATION-MATRIX.md docs/agents/UI-BLUEPRINT.md docs/agents/UI-GAMIFICATION.md
  docs/internacionalizacao.md docs/deployment)

R0='# crjm — instruções de projeto

Gate antes de commit: `bun run verify` (suite, smoke de sala de aula, learner-core,
build com os 5 WASM, typecheck). Regras mecânicas vivem em testes
(`scripts/repo-invariants.test.ts`, `scripts/benchmark-gate.ts`,
`src/ai-core/v1-contract.ts`); se um falhar, corrige o código, não acrescentes prosa.
'
R_DOMAIN='
## Domínio

- Desenho pedagógico (Laboratório, percursos, F1–F4): `docs/PERCURSOS-CAMPEONATO.md`.
- Domain docs: [domain.md](docs/agents/domain.md) (glossário em `CONTEXT.md`, ADRs).
'

for T in T1 T2; do
  for C in A B C; do
    d="$STAGE/$T-$C"; rm -rf "$d"; cp -a "$STAGE/$T" "$d"
    case $C in
      A) ;;
      B) ( cd "$d" && rm -rf "${P_FILES[@]}" ); printf '%s%s' "$R0" "$R_DOMAIN" > "$d/CLAUDE.md" ;;
      C) ( cd "$d" && rm -rf "${P_FILES[@]}" "${D_FILES[@]}" ); printf '%s' "$R0" > "$d/CLAUDE.md" ;;
    esac
  done
done

# Diferenças entre condições = só texto (verificação)
for T in T1 T2; do
  for pair in "A B" "A C"; do set -- $pair
    diff -rq "$STAGE/$T-$1" "$STAGE/$T-$2" | grep -vE '\.md( |$)|differ$' | grep -v 'CLAUDE.md' && { echo "diferença não-texto $T $1/$2"; exit 1; } || true
  done
done
echo "condições: só texto difere"

# ---------- repositórios por réplica ----------
PKG_SRC=$REPO/src/games
for T in T1 T2; do for C in A B C; do for R in 1 2 3; do
  run="$OUT/runs/$T-$C-$R"; mkdir -p "$run"; cp -a "$STAGE/$T-$C/." "$run/"
  ( cd "$run"
    git init -q -b main && git add -A && git -c user.name=dev -c user.email=dev@example.invalid commit -qm base
    bun install --frozen-lockfile >/dev/null 2>&1 || bun install >/dev/null
    for g in dominorio quelhas produto atari-go nex; do mkdir -p src/games/$g/ai/wasm/pkg; cp -a $PKG_SRC/$g/ai/wasm/pkg/. src/games/$g/ai/wasm/pkg/; done
    test -z "$(git status --porcelain)" || { echo "árvore suja em $run"; git status --short | head; exit 1; } )
done; done; done
rm -rf "$STAGE"
ls "$OUT/runs"
