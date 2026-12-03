#!/usr/bin/env bash
set -euo pipefail

port=${1:?loopback port}
sims=${2:?simulation ceiling}
leaf=${3:?leaf tactics 0 or 1}
cpus=${4:?CPU affinity}
hash=ae6b816ed59ff4658d2b9b7d1c0b931c052e15472dbec4bd96365e7eada91d23
model=${N6_MODEL_FILE:-"$PWD/training/runs/n6-crjm-2027/distill16-seed-52701/$hash.pt"}
image=sha256:b9d06f94a01ed6d560c5d827a8f884778797b767cc0f873163a0646a8ce45d4c
gpu=GPU-671215e4-a555-6bde-d885-f99d33fbc88e
docker run -d --rm --pull=never --read-only --name "crjm-atari-go-cal-$port" \
  --gpus "device=$gpu" --cpuset-cpus "$cpus" --publish "127.0.0.1:$port:8100" \
  --mount "type=bind,source=$model,target=/models/weights.pt,readonly" \
  --env MODEL_PATH=/models/weights.pt --env MODEL_SHA256="$hash" \
  --env AZ_SIMS="$sims" --env AZ_LEAF_TACTICS="$leaf" "$image"
