#!/usr/bin/env bash
set -euo pipefail

# Run from the repository root while holding the arena lock.
# The restore path recreates the exact original loopback container.
operation=${1:-select}
unit=crjm-atari-go-n6@pilot.service
container=crjm-atari-go-release-pilot
original=crjm-atari-go-n6-candidate
template=crjm-atari-go-n6@.service
unit_path="$HOME/.config/systemd/user/$template"
config="$HOME/.config/crjm-atari-go/pilot.env"
hash=ae6b816ed59ff4658d2b9b7d1c0b931c052e15472dbec4bd96365e7eada91d23
model=${N6_MODEL_FILE:-"$PWD/training/runs/n6-crjm-2027/distill16-seed-52701/$hash.pt"}
image=sha256:b9d06f94a01ed6d560c5d827a8f884778797b767cc0f873163a0646a8ce45d4c
prior=sha256:482e1344a9e810ddf1d7a76422977fa8bbcf3b87c53d61463e7d46cb2956a099
gpu=GPU-671215e4-a555-6bde-d885-f99d33fbc88e
port=18101
sims=2000
leaf=0
cpus=8
health="http://127.0.0.1:$port/health"

printf '%s  %s\n' "$hash" "$model" | sha256sum --check
restore() {
  systemctl --user stop "$unit"
  wait_for_removal "$container"
  docker run -d --rm --restart=no --pull=never --name "$original" --gpus "device=$gpu" \
    --publish "127.0.0.1:$port:8100" \
    --mount "type=bind,source=$model,target=/models/$hash.pt,readonly" \
    --env "MODEL_PATH=/models/$hash.pt" --env "MODEL_SHA256=$hash" "$prior"
  curl --fail --silent --retry 30 --retry-delay 1 --retry-connrefused --max-time 2 "$health" |
    jq -e --arg hash "$hash" 'select(.status=="ok" and .modelHash==$hash and .device=="cuda")'
}
verify_selected() {
  curl --fail --silent --max-time 2 "$health" |
    jq -e --arg hash "$hash" --argjson sims "$sims" --argjson leaf "$leaf" \
      'select(.status=="ok" and .modelHash==$hash and .targetSims==$sims and .leafTactics==($leaf==1))' ||
    return 1
  docker inspect "$container" --format '{{.Image}} CPU={{.HostConfig.CpusetCpus}} readOnly={{.HostConfig.ReadonlyRootfs}}'
  local runtime_affinity
  runtime_affinity=$(docker exec "$container" awk '/^Cpus_allowed_list:/ {print $2; exit}' /proc/1/status)
  printf 'Cpus_allowed_list: %s\n' "$runtime_affinity"
  test "$runtime_affinity" = "$cpus"
}
wait_for_removal() {
  local name=$1 probe
  for probe in $(seq 1 30); do
    if ! docker container inspect "$name" >/dev/null 2>&1; then return; fi
    sleep 1
  done
  return 1
}

case "$operation" in
  rollback) restore; exit ;;
  select) ;;
  *) exit 2 ;;
esac
docker inspect "$original" | jq -e --arg image "$prior" --arg model "$model" '.[0] | .Image == $image and
  .HostConfig.PortBindings["8100/tcp"] == [{"HostIp":"127.0.0.1","HostPort":"18101"}] and
  any(.Mounts[]; .Source==$model and .RW==false)' >/dev/null

mkdir -p "$(dirname "$unit_path")" "$(dirname "$config")"
if [[ -e "$unit_path" ]]; then cmp "$unit_path" "training/$template"; else install -m 0644 "training/$template" "$unit_path"; fi
selected_config=$(cat <<CONFIG
IMAGE_ID=$image
MODEL_SHA256=$hash
MODEL_FILE=$model
GPU_UUID=$gpu
LOOPBACK_PORT=$port
AZ_SIMS=$sims
AZ_LEAF_TACTICS=$leaf
CPUSET_CPUS=$cpus
CONFIG
)
if [[ -e "$config" ]]; then
  cmp "$config" <(printf '%s\n' "$selected_config")
else
  (set -o noclobber; printf '%s\n' "$selected_config" > "$config")
fi
systemctl --user daemon-reload
docker stop "$original"
wait_for_removal "$original"
if ! systemctl --user start "$unit" || ! verify_selected; then
  restore
  exit 1
fi
