#!/usr/bin/env bash
set -euo pipefail

directory=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
if [[ ${1:-} == run ]]; then
  status=0
  flock --timeout "${ATARI_TACTICS_LOCK_WAIT:-0}" --conflict-exit-code 73 "/tmp/crjm-atari-go-arena-$(id -u).lock" \
    node "$directory/evaluate.mjs" "$@" || status=$?
  if [[ $status == 73 ]]; then
    printf '%s\n' 'Another Atari Go arena, worker probe or tactical evaluation holds the machine lock.' >&2
  fi
  exit "$status"
fi
exec node "$directory/evaluate.mjs" "$@"
