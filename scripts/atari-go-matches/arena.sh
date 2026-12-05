#!/usr/bin/env bash
set -euo pipefail

directory=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
case "${1:-}" in
  run|worker-probe|size)
    status=0
    flock --nonblock --conflict-exit-code 73 "/tmp/crjm-atari-go-arena-$(id -u).lock" \
      node "$directory/arena.mjs" "$@" || status=$?
    if [[ $status == 73 ]]; then
      printf '%s\n' 'Another Atari Go arena or worker probe holds the machine lock.' >&2
    fi
    exit "$status"
    ;;
  *)
    exec node "$directory/arena.mjs" "$@"
    ;;
esac
