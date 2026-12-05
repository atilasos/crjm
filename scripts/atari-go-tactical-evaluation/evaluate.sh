#!/usr/bin/env bash
set -euo pipefail

directory=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
if [[ ${1:-} == run ]]; then
  status=0
  # Keep this path in sync with scripts/benchmark-gate.ts.
  flock --timeout "${ATARI_TACTICS_LOCK_WAIT:-0}" --conflict-exit-code 73 "/tmp/crjm-benchmark-$(id -u).lock" \
    node "$directory/evaluate.mjs" "$@" || status=$?
  if [[ $status == 73 ]]; then
    printf '%s\n' 'Another CRJM benchmark holds the machine lock.' >&2
  fi
  exit "$status"
fi
exec node "$directory/evaluate.mjs" "$@"
