#!/usr/bin/env bash
set -euo pipefail

# Run from the repository root while holding the arena lock.
hash=a27901ef01499da222ebe4ef5b4b4323bb5711088e8bcb6a63ac6dc3ce17d651
durable="/home/proteu/.local/share/crjm/atari-go-2027/baseline-7ec367c7/$hash.pt"
prior=/home/proteu/crjm/training/runs/az-v1/best.pt
name=crjm-atari-go-n6-historical
image=sha256:1687cc4594b6874e51bbbab4dcbec01f926af5a911d383d1530fd5e9279ef35e
gpu=GPU-671215e4-a555-6bde-d885-f99d33fbc88e
switch_to=${1:-durable}
case "$switch_to" in
  durable) target=$durable; cpus=6 ;;
  rollback) target=$prior; cpus= ;;
  *) exit 2 ;;
esac
current=
current_cpus=
source="$PWD/training/runs/n6-crjm-2027/frozen/training/atari_go"
if docker container inspect "$name" >/dev/null 2>&1; then
  docker inspect "$name" | jq -e --arg image "$image" '.[0] | .Image == $image and
    .HostConfig.PortBindings["8100/tcp"] == [{"HostIp":"127.0.0.1","HostPort":"18100"}] and
    (.Mounts | length == 2 and all(.RW == false))' >/dev/null
  current=$(docker inspect "$name" --format '{{json .Mounts}}' | jq -er '.[] | select(.Destination=="/models/historical.pt").Source')
  current_cpus=$(docker inspect "$name" --format '{{.HostConfig.CpusetCpus}}')
  source=$(docker inspect "$name" --format '{{json .Mounts}}' | jq -er '.[] | select(.Destination=="/workspace/training/atari_go").Source')
  [[ "$current" == "$prior" || "$current" == "$durable" ]]
fi
test -r "$source/serve.py"
printf '%s  %s\n' "$hash" "$target" | sha256sum --check
if [[ "$target" == "$durable" ]]; then chmod a-w "$target"; fi

launch() {
  docker run -d --rm --restart=no --pull=never --name "$name" --gpus "device=$gpu" --cpuset-cpus="$2" \
    --publish 127.0.0.1:18100:8100 -v "$source:/workspace/training/atari_go:ro" \
    -v "$1:/models/historical.pt:ro" -e MODEL_PATH=/models/historical.pt \
    "$image" python -m atari_go.serve
}
ready() {
  local probe
  for probe in $(seq 1 30); do
    if curl --fail --silent --max-time 1 http://127.0.0.1:18100/health |
      jq -e '.status == "ok" and .model == "/models/historical.pt" and .device == "cuda"' >/dev/null; then
      docker exec "$name" sha256sum /models/historical.pt |
        awk -v expected="$hash" '$1 == expected { found=1 } END { exit !found }'
      return
    fi
    sleep 1
  done
  return 1
}
wait_for_removal() {
  local probe
  for probe in $(seq 1 30); do
    if ! docker container inspect "$name" >/dev/null 2>&1; then return; fi
    sleep 1
  done
  return 1
}

if [[ "$current" != "$target" || "$current_cpus" != "$cpus" ]]; then
  if [[ -n "$current" ]]; then
    docker stop "$name"
    wait_for_removal
  fi
  if ! launch "$target" "$cpus" || ! ready; then
    docker stop "$name" 2>/dev/null || true
    wait_for_removal
    launch "${current:-$prior}" "$current_cpus"
    ready
    exit 1
  fi
else
  ready
fi
docker inspect "$name" --format '{{json .Mounts}}'
docker inspect "$name" --format '{{.Image}} CPU={{.HostConfig.CpusetCpus}}'
docker exec "$name" awk '/^Cpus_allowed_list:/ {print; exit}' /proc/1/status
curl --fail --silent --max-time 2 http://127.0.0.1:18100/health
printf '\n'
