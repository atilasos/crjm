#!/usr/bin/env bash
set -euo pipefail

source_dir=$1
destination=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
snapshot=$(mktemp -d)
trap 'rm -rf -- "$snapshot"' EXIT
mapfile -t input < <(
  find "$source_dir" -maxdepth 1 -name 'v[1-6]-*.jsonl' ! -name '*motif*' -print | sort
)
for journal in "${input[@]}"; do
  cp -- "$journal" "$snapshot/"
done
(
  cd -- "$snapshot"
  tar --mtime='@0' --owner=0 --group=0 -cf - ./*.jsonl
) \
  | gzip -n > "$destination/matches.tar.gz"
python3 "$destination/summarize.py" "$snapshot"/*.jsonl > "$destination/results.json"
node "$destination/verify-journals.mjs" "$snapshot"/*.jsonl > "$destination/replay.log"

for profile in fixed slow-work timed; do
  path="$source_dir/v5-dev-motifs-$profile.jsonl"
  if [[ -s "$path" ]]; then
    gzip -n -c "$path" > "$destination/motifs-$profile.jsonl.gz"
  fi
done
