#!/usr/bin/env bash
set -euo pipefail

historical=crjm-atari-go-n6-historical
candidate=crjm-atari-go-release-pilot
historical_hash=$(docker exec "$historical" sha256sum /models/historical.pt | cut -d' ' -f1)
jq -n \
  --argjson historical "$(docker inspect "$historical")" \
  --argjson candidate "$(docker inspect "$candidate")" \
  --argjson historicalHealth "$(curl -fsS http://127.0.0.1:18100/health)" \
  --argjson candidateHealth "$(curl -fsS http://127.0.0.1:18101/health)" \
  --arg historicalHash "$historical_hash" \
  'def identity: .[0] | {
     containerId:.Id, name:.Name, image:.Image, cpusetCpus:.HostConfig.CpusetCpus,
     bindings:.HostConfig.PortBindings, gpu:.HostConfig.DeviceRequests,
     readonlyRoot:.HostConfig.ReadonlyRootfs, mounts:.Mounts, cmd:.Config.Cmd,
     env:[.Config.Env[] | select(test("^(AZ_|MODEL_|PORT=|HOST=|OMP_|MKL_)"))]};
   {historical:($historical | identity) + {
      health:$historicalHealth, checkpointSha256:$historicalHash, targetSims:400, leafTactics:false},
    candidate:($candidate | identity) + {
      health:$candidateHealth, checkpointSha256:$candidateHealth.modelHash,
      targetSims:$candidateHealth.targetSims, leafTactics:$candidateHealth.leafTactics}}'
