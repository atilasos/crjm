#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 3 ]]; then
  echo "Usage: $0 HUB_SESSION EXPECTED_REVISION OUTPUT.json" >&2
  exit 2
fi
cd "$(dirname "$0")/../.."
# Keep this path in sync with scripts/benchmark-gate.ts.
exec flock "/tmp/crjm-benchmark-$(id -u).lock" node scripts/atari-go-browser/probe.mjs "$@"
