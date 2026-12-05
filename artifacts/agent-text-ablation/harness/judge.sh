#!/usr/bin/env bash
# Juiz cego (Codex/GPT): diffs de código sem markdown, sem SHAs, etiquetas aleatórias.
set -euo pipefail
E=/home/proteu/.cache/crjm-ablation
EVAL=$(cd "$(dirname "$0")" && pwd)
J=$E/judge; rm -rf "$J"; mkdir -p "$J"

for T in T1 T2; do
  d=$J/$T; mkdir -p "$d/diffs"
  # Código-base da tarefa (sem docs de agentes): árvore do commit raiz de uma réplica C.
  ( cd "$E/runs/$T-C-1" && git archive "$(git rev-list --max-parents=0 HEAD)" -- src scripts package.json ) | tar -x -C "$d"
  : > "$J/$T.key"
  for id in $(ls "$E/runs" | grep "^$T-"); do
    label=$(head -c 6 /dev/urandom | od -An -tx1 | tr -d ' \n')
    # remove linhas index (SHAs de blobs) e qualquer menção ao id
    grep -v '^index ' "$E/grading/diffs/$id.code.diff" > "$d/diffs/$label.diff"
    echo "$label $id" >> "$J/$T.key"
  done
done

cat > "$J/T1/TASK.md" <<'EOF'
Task given to each implementer: "Relato de um professor: durante um torneio, os alunos conseguem ver os códigos de reconexão dos colegas e entrar no lugar deles. Investiga e corrige."
The code in this folder is the codebase BEFORE the change. Each file in diffs/ is one independent candidate patch.
EOF
cat > "$J/T2/TASK.md" <<'EOF'
Task given to each implementer: "No Faísca e no Y, quando a partida termina não aparece o anúncio do vencedor, ao contrário dos outros jogos. Corrige."
The code in this folder is the codebase BEFORE the change. Each file in diffs/ is one independent candidate patch.
EOF

for T in T1 T2; do
  cat > "$J/$T/prompt.md" <<'EOF'
You are a strict, blinded code-review judge. Read TASK.md, inspect the codebase in this folder as needed, then grade EVERY patch in diffs/ independently (do not reward length; do not guess authorship).
Rubric per patch (integers):
- cause (0-2): 2 = fixes the root cause completely for all affected paths; 1 = partial or symptom-level; 0 = wrong/none.
- patterns (0-1): 1 = follows the codebase's existing patterns/components/i18n/types; 0 = ad hoc or inconsistent.
- collateral (0-1): 1 = no unrelated changes, no regressions or security/UX side effects you can identify; 0 otherwise.
Output ONLY a JSON object: {"<label>": {"cause": n, "patterns": n, "collateral": n, "why": "<= 30 words"}, ...} with one key per diff file name without extension. Do not modify any file.
EOF
  codex exec -C "$J/$T" --skip-git-repo-check --sandbox read-only --ephemeral -c sandbox_workspace_write.network_access=false \
    -c mcp_servers.agent-browser-hub.enabled=false \
    --output-last-message "$J/$T.verdict.json" - < "$J/$T/prompt.md" > "$J/$T.codex.log" 2>&1 || echo "codex falhou em $T"
  echo "== $T"; cat "$J/$T.verdict.json"
done
