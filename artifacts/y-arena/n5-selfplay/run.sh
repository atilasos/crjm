#!/usr/bin/env bash
# Autopartidas N5 contra N5 com o motor publicado e o teto de 800 ms.
# Um processo por núcleo de desempenho (CPUs 0,2,…,10); as decisões de troca, curtas,
# correm nos núcleos de eficiência (12–15). Qualquer partida com uma decisão
# interrompida pelo relógio é repetida no fim com a mesma semente, até não restar
# nenhuma: sem cortes, cada decisão depende só do limite de trabalho e da semente.
# Etapas: swap natural forced redo (por omissão, todas).
set -euo pipefail
cd "$(dirname "$0")/../../.."
dir=artifacts/y-arena/n5-selfplay
raw=$dir/raw
steps=${*:-swap natural forced redo}
mkdir -p "$raw"
exec 9>/tmp/crjm-y-benchmark.lock
flock 9
{ echo "## $(date -Is) etapas: $steps"; bun --version; git rev-parse HEAD; sha256sum src/games/y/ai/*.ts src/games/y/board.ts src/games/y/logic.ts; } >> "$dir/provenance.txt"
if [[ " $steps " == *" swap "* ]]; then
  for s in 0 1 2 3; do taskset -c $((12 + s)) bun $dir/selfplay.ts swap 30 20261204 $s 4 "$raw/swap-$s.jsonl" & done
fi
if [[ " $steps " == *" natural "* ]]; then
  for s in 0 1 2 3 4 5; do taskset -c $((2 * s)) bun $dir/selfplay.ts natural 240 20261202 $s 6 "$raw/natural-$s.jsonl" & done
fi
wait
if [[ " $steps " == *" forced "* ]]; then
  for s in 0 1 2 3 4 5; do taskset -c $((2 * s)) bun $dir/selfplay.ts forced 24 20261203 $s 6 "$raw/forced-$s.jsonl" & done
  wait
fi
if [[ " $steps " == *" redo "* ]]; then
  $dir/redo.sh
fi
echo "## $(date -Is) fim" >> "$dir/provenance.txt"
