#!/usr/bin/env bash
# Repete, com a mesma semente, as partidas em que alguma decisão foi interrompida pelo
# relógio, até não restar nenhuma. No máximo seis processos, um por núcleo de desempenho:
# mais do que isso põe dois processos no mesmo núcleo e volta a provocar cortes.
# Uso: redo.sh [padrão de ficheiros em raw/, por omissão *]   (sai com erro se sobrarem cortes)
set -euo pipefail
cd "$(dirname "$0")/../../.."
dir=artifacts/y-arena/n5-selfplay
cuts() { grep -lE '"clockCuts":[1-9]|"clockCut":true' $dir/raw/${1:-*}.jsonl || true; }
for pass in 1 2 3 4 5 6; do
  files=$(cuts "${1:-*}")
  [[ -z "$files" ]] && exit 0
  echo "$files" | xargs -P 6 --process-slot-var=SLOT -L 1 bash -c 'exec taskset -c $((2 * SLOT)) bun '"$dir"'/selfplay.ts redo "$0"'
done
files=$(cuts "${1:-*}")
if [[ -n "$files" ]]; then echo "Ainda há cortes de relógio em: $files" >&2; exit 1; fi
