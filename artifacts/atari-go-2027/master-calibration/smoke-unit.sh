#!/usr/bin/env bash
set -euo pipefail

# Run from the repository root while holding the arena lock.
instance=calibration-proof
unit="crjm-atari-go-n6@$instance.service"
config="$HOME/.config/crjm-atari-go/$instance.env"
hash=ae6b816ed59ff4658d2b9b7d1c0b931c052e15472dbec4bd96365e7eada91d23
model=${N6_MODEL_FILE:-"$PWD/training/runs/n6-crjm-2027/distill16-seed-52701/$hash.pt"}
image=sha256:b9d06f94a01ed6d560c5d827a8f884778797b767cc0f873163a0646a8ce45d4c
port=18109
mkdir -p "$(dirname "$config")"
test ! -e "$config"
set -o noclobber
cat > "$config" <<CONFIG
IMAGE_ID=$image
MODEL_SHA256=$hash
MODEL_FILE=$model
GPU_UUID=GPU-671215e4-a555-6bde-d885-f99d33fbc88e
LOOPBACK_PORT=$port
AZ_SIMS=2000
AZ_LEAF_TACTICS=0
CPUSET_CPUS=8
CONFIG
set +o noclobber
trap 'systemctl --user stop "$unit" || true; rm -f "$config"' EXIT

systemctl --user link --runtime "$PWD/training/crjm-atari-go-n6@.service"
systemctl --user daemon-reload
systemctl --user start "$unit"
systemctl --user show "$unit" -p ActiveState -p SubState -p Result
health=$(curl --fail --silent --max-time 2 "http://127.0.0.1:$port/health")
jq -e --arg hash "$hash" '.modelHash == $hash and .targetSims == 2000 and .leafTactics == false' <<< "$health"
printf '%s\n' "$health"
docker inspect "crjm-atari-go-release-$instance" --format '{{.Image}} CPU={{.HostConfig.CpusetCpus}} readOnly={{.HostConfig.ReadonlyRootfs}}'
curl --fail --silent --max-time 2.5 -H 'Content-Type: application/json' \
  --data "$(jq -nc '{board:[range(81)|0],toPlay:1,rulesVersion:"crjm-2027",timeBudgetMs:2000}')" \
  "http://127.0.0.1:$port/move"
printf '\n'
