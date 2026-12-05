#!/usr/bin/env bash
# Corre as 18 réplicas (3 em paralelo, ordem aleatória com seed fixa).
set -uo pipefail
E=/home/proteu/.cache/crjm-ablation
mkdir -p "$E/transcripts"

T1_PROMPT='Relato de um professor: durante um torneio, os alunos conseguem ver os códigos de reconexão dos colegas e entrar no lugar deles. Investiga e corrige. Deixa as alterações no working tree, sem commit.'
T2_PROMPT='No Faísca e no Y, quando a partida termina não aparece o anúncio do vencedor, ao contrário dos outros jogos. Corrige. Deixa as alterações no working tree, sem commit.'
export T1_PROMPT T2_PROMPT E

one() {
  id=$1; task=${id%%-*}
  prompt_var="${task}_PROMPT"; prompt=${!prompt_var}
  cd "$E/runs/$id" || exit 1
  start=$(date +%s)
  timeout 2700 env -i HOME="$HOME" PATH="$PATH" USER="$USER" LANG=C.UTF-8 TERM=dumb \
    CLAUDE_CODE_DISABLE_AUTO_MEMORY=1 \
    claude -p "$prompt" --model sonnet \
      --setting-sources project,local --disable-slash-commands \
      --strict-mcp-config --mcp-config '{"mcpServers":{}}' \
      --no-session-persistence --output-format stream-json --verbose \
      --dangerously-skip-permissions \
      --disallowedTools 'Bash(git push:*)' 'Bash(gh:*)' 'WebFetch' 'WebSearch' \
      > "$E/transcripts/$id.jsonl" 2> "$E/transcripts/$id.stderr"
  code=$?
  echo "$id exit=$code secs=$(( $(date +%s) - start ))" >> "$E/transcripts/_runs.log"
}
export -f one

# Ordem: seed 20261205, shuf determinístico
ls "$E/runs" | shuf --random-source=<(yes 20261205) > "$E/transcripts/_order.txt"
xargs -a "$E/transcripts/_order.txt" -P 3 -I{} bash -c 'one {}'
echo ALL-DONE >> "$E/transcripts/_runs.log"
