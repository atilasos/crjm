#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 4 ]]; then
  echo "Usage: $0 HUB_SESSION REVISION PLAN.json RECEIPT.json" >&2
  exit 2
fi
cd "$(dirname "$0")/../.."
# Keep this path in sync with scripts/benchmark-gate.ts.
exec flock --close "/tmp/crjm-benchmark-$(id -u).lock" bash -s -- "$@" <<'LOCKED'
set -euo pipefail
session=$1
revision=$2
plan=$3
receipt=$4
cleanup_receipt=${receipt%.json}-cleanup.json
[[ ! -e "$receipt" && ! -e "$cleanup_receipt" ]]

if [[ -n ${ATARI_BROWSER_LOCK_ACQUIRED_FILE:-} ]]; then
  touch "$ATARI_BROWSER_LOCK_ACQUIRED_FILE"
fi
if [[ -n ${ATARI_BROWSER_HUB_READY_FILE:-} ]]; then
  for _ in {1..60}; do
    if [[ -e "$ATARI_BROWSER_HUB_READY_FILE" ]]; then break; fi
    sleep 1
  done
  [[ -e "$ATARI_BROWSER_HUB_READY_FILE" ]]
fi

chrt --idle 0 taskset --cpu-list 4 bash -c 'while :; do :; done' &
idle_pid=$!
unit=crjm-atari-idle-${idle_pid}.scope
cpu_idle=0
cleanup() {
  local result=$?
  kill "$idle_pid" 2>/dev/null || true
  wait "$idle_pid" 2>/dev/null || true
  systemctl --user stop "$unit" 2>/dev/null || true
  for _ in {1..20}; do
    if [[ -z ${idle_group:-} || ! -e /sys/fs/cgroup$idle_group ]]; then break; fi
    sleep 0.1
  done
  if [[ -e /proc/$idle_pid || -n ${idle_group:-} && -e /sys/fs/cgroup$idle_group ]]; then
    echo "The reference PID or its scope is still present" >&2
    exit 1
  fi
  printf '{"pid":%s,"policy":"SCHED_IDLE","cpu":4,"cpuIdle":%s,"removed":true,"scopeRemoved":true}\n' \
    "$idle_pid" "$cpu_idle" > "$cleanup_receipt"
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
for _ in {1..20}; do
  if chrt --pid "$idle_pid" | rg -q SCHED_IDLE && taskset --pid --cpu-list "$idle_pid" | rg -q ': 4$'; then
    break
  fi
  sleep 0.05
done
busctl --user call org.freedesktop.systemd1 /org/freedesktop/systemd1 \
  org.freedesktop.systemd1.Manager StartTransientUnit 'ssa(sv)a(sa(sv))' "$unit" fail \
  2 PIDs au 1 "$idle_pid" Slice s app.slice 0
systemctl --user set-property --runtime "$unit" CPUWeight=idle
idle_group=$(systemctl --user show -P ControlGroup "$unit")
[[ "$idle_group" == */"$unit" && $(cat "/sys/fs/cgroup$idle_group/cpu.idle") == 1 ]]
cpu_idle=1
export ATARI_BROWSER_IDLE_REFERENCE_PID="$idle_pid"
export ATARI_BROWSER_FORMAL_CONFIRMATION_PLAN="$plan"
export ATARI_BROWSER_CALIBRATION_LEVEL=3
taskset -c 12 node scripts/atari-go-browser/probe.mjs "$session" "$revision" "$receipt"
LOCKED
