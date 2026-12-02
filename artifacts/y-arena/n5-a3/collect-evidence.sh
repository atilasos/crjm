#!/usr/bin/env bash
set -euo pipefail

report_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
cd -- "$report_dir/../../.."
private_dir=${1:?Indique o diretório privado do avaliador}
freeze_commit=${2:?Indique o commit com o congelamento pré-reserva}
python3 "$report_dir/record-claims.py" "$private_dir" "$freeze_commit" > "$report_dir/claim-times.json"

for name in archive reference; do
  cp -- "$private_dir/n5-a3-$name.json" "$report_dir/$name-receipt.json"
  cp -- "$private_dir/n5-a3-$name-run.json.gz" "$report_dir/$name-run.json.gz"
done
cp -- "$private_dir/n5-a3-tactics.json" "$report_dir/tactical-receipt.json"

sources="$report_dir/boardspace-sources"
mkdir -p "$sources"
cp -- artifacts/y-arena/n5-a2/boardspace-sources/{YConstants.java,COPYING} "$sources/"
{
  jq -r '.archive.originals[].file' artifacts/y-arena/commitments/n5-external-ready.json
  jq -r '.data[].provenance.game' "$report_dir/archive-receipt.json"
} | sort -u | while IFS= read -r name; do
  [[ $name =~ ^YY-[[:alnum:]_.-]+[.]sgf$ ]]
  cp -- "$private_dir/boardspace-sources/$name" "$sources/"
done
