#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 3 ]]; then
  echo "Usage: $0 HUB_SESSION EXPECTED_REVISION OUTPUT.json" >&2
  exit 2
fi
cd "$(dirname "$0")/../.."
exec flock /tmp/crjm-atari-go-arena-1000.lock node scripts/atari-go-browser/probe.mjs "$@"
