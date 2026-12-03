#!/usr/bin/env bash
# Partidas de verificação (ver experiments.ts): seis processos, um por núcleo de desempenho,
# e repetição final das partidas com decisões interrompidas pelo relógio.
set -euo pipefail
cd "$(dirname "$0")/../../.."
dir=artifacts/y-arena/n5-selfplay
raw=$dir/raw
exec 9>/tmp/crjm-y-benchmark.lock
flock 9
rm -f "$raw"/x-*.jsonl
# A lista de tarefas depende do mapa de aberturas: recalcula-se o resumo com o lote principal completo.
taskset -c 12-15 bun $dir/analyze.ts > /dev/null
taskset -c 12-15 bun $dir/experiments.ts > $dir/tarefas-x.txt
{ echo "## $(date -Is) verificação: $(wc -l < $dir/tarefas-x.txt) tarefas"; git rev-parse HEAD; sha256sum src/games/y/ai/*.ts; } >> "$dir/provenance.txt"
# Cada linha: rótulo jogos semente fatia fatias ações… → selfplay.ts prefix jogos semente fatia fatias saída rótulo ações…
# Um ficheiro por tarefa, porque o selfplay.ts esvazia o ficheiro de saída ao arrancar.
xargs -P 6 --process-slot-var=SLOT -L 1 bash -c 'label=$0; games=$1; seed=$2; shard=$3; shards=$4; shift 4; exec taskset -c $((2 * SLOT)) bun '"$dir"'/selfplay.ts prefix $games $seed $shard $shards '"$raw"'/x-$label-$shard.jsonl $label "$@"' < $dir/tarefas-x.txt
$dir/redo.sh 'x-*'
echo "## $(date -Is) fim da verificação" >> "$dir/provenance.txt"
