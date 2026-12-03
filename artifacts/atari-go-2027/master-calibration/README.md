# N6 development calibration

The timed tests use the published development openings, CRJM 2027 move legality through the independent arena referee, and a 2,000 ms budget for each move. The HTTP client enforces 2,500 ms. The hosts on ports 18100 and 18101 supply the frozen historical N6 and the original 400-simulation candidate. All experimental profiles use the original candidate checkpoint.

The first candidate adds tactical reading to PUCT leaves. It backs up a proved three-ply capture as a win. At a leaf under atari it examines the replies that save every endangered group. It backs up a loss when none can avoid immediate capture, and masks futile replies before normalizing the neural prior. Neural policy and value still cover unresolved leaves. The root reader retains its seven-ply horizon and existing time and node limits.

The paired games reuse an opening with colors swapped and send the usual unseeded requests to the N6 services. Openings 32–37 are used for the 1600-simulation tactical profile. Openings 0–7 let the 2000-simulation profile be compared with the original 400-simulation candidate against the same opponents. The HTTP probe uses openings 64–75, five empty-board requests, and the existing seven-ply motif after an empty-board warm-up. All indexes are zero-based. The independent CPU sample uses locally generated trajectories with seed 640927. It measures how often the chosen move allows a proven counterattack within seven plies, among positions where the root reader returns no win and cannot already reject every refuted move. That deliberately difficult set measures tactical misses. Its frequency does not estimate prevalence in games.

The 1600-simulation tactical profile won 7/12 against frozen historical N6, 8/12 against the original 400-simulation candidate, and 10/12 against new N5. The 95% paired bootstrap intervals were 50–75%, 50–83%, and 67–100%, respectively. Its largest measured match round trip was 1,751 ms. The two N6 contrasts are small and include a tied score in their intervals.

The selected 2000-simulation profile won 11/16 against historical N6 and 11/16 against the earlier new N5 build. The original 400-simulation candidate had scored 9/16 and 12/16 on exactly those openings. The selected profile's 95% paired interval was 56.25–87.5% in both contrasts. The paired improvement against historical N6 was 12.5 percentage points, with an interval of 0–31.25 points. This calibration measured the original historical service with unrestricted affinity. The pilot pins historical N6 to CPU 6 and uses the newly selected local N5 build.

| Search ceiling and leaf reading | CPU affinity | Warm HTTP p95 | Empty-board simulations |
| --- | --- | ---: | ---: |
| 400, plain | Unrestricted | 318 ms | 400 |
| 400, tactical | 12 | 886 ms | 400 |
| 1600, plain | 12 | 1726 ms | 233–833 |
| 1600, tactical | 12 | 1706 ms | 801–874 |
| 2000, plain | 8 | 1710 ms | 1530–2000 |

All profiles found move 16 on the existing seven-ply motif. The paired 2000-simulation games had a maximum candidate round trip of 1744 ms. The 325 candidate moves in those games had no HTTP failure or illegal move.

[Source checksums](source.sha256) · [original and experimental containers](containers.json) · [2000-simulation container](2000-container.json) · [arena configuration](arena-config.json) · [tactical-profile games](1600-tactics.jsonl) · [2000-simulation games](2000-plain.jsonl) · [original profile outcomes](original-400-outcomes.jsonl) · [warm HTTP probe](http-probe.jsonl) · [fixed-position choices](fixed-positions.jsonl) · [N6 tests](tests.log)

The private 18101 service runs under `crjm-atari-go-n6@pilot.service`. The running process was verified on CPU 8. The 18 post-switch warm requests had a p95 of 1554 ms and all five empty-board requests completed 2000 simulations. The seven-ply motif returned move 16 in 2.23 ms. The historical process was verified on CPU 6. Its read-only checkpoint bind now comes from the content-addressed durable file, with mode 0444 on the host. Docker delayed releasing the old historical container name during the first rebind attempt. The rebind script now waits for removal and can recover a missing original container.

[Live pilot identities](pilot-services.json) · [18101 systemd environment](pilot-18101.env) · [deployed HTTP probe](selected-http-probe.jsonl) · [isolated systemd smoke](systemd-smoke.log) · [historical rebind proof](historical-rebind.log)

## Reproduce the development checks

Use the repository root and the image and checkpoint specified in `launch.sh`. The two frozen services must be live. In the archived arena configuration, adjust absolute paths if you moved the checkout or published N5 bundle. Check the source and development opening hashes with `sha256sum --check`.

```bash
cal=artifacts/atari-go-2027/master-calibration
sha256sum --check "$cal/source.sha256"
bash "$cal/launch.sh" 18103 1600 1 12
bash "$cal/launch.sh" 18104 1600 0 12
bash "$cal/launch.sh" 18105 400 1 12
bash "$cal/launch.sh" 18107 2000 0 8
for port in 18103 18104 18105 18107; do
  curl --fail --retry 30 --retry-delay 1 --retry-connrefused "http://127.0.0.1:$port/health"
done
flock /tmp/crjm-atari-go-arena-1000.lock taskset -c 14 \
  node "$cal/probe.mjs" 18101 18104 18105 18103 18107 > /tmp/n6-http-probe.jsonl
flock /tmp/crjm-atari-go-arena-1000.lock taskset -c 14 \
  node "$cal/play.mjs" "$cal/arena-config.json" http://127.0.0.1:18103 \
  1600 1 32 6 /tmp/n6-1600-tactics.jsonl h6 c5 baseline
flock /tmp/crjm-atari-go-arena-1000.lock taskset -c 14 \
  node "$cal/play.mjs" "$cal/arena-config.json" http://127.0.0.1:18107 \
  2000 0 0 8 /tmp/n6-2000-plain.jsonl h6 c5
```

Run the fixed-simulation experiment on a CPU outside the timed arena affinity.

```bash
hash=ae6b816ed59ff4658d2b9b7d1c0b931c052e15472dbec4bd96365e7eada91d23
model="$PWD/training/runs/n6-crjm-2027/distill16-seed-52701/$hash.pt"
docker run --rm --cpuset-cpus 13 --read-only \
  -e AZ_DEVICE=cpu -e MODEL_PATH=/weights.pt -e MODEL_SHA256="$hash" \
  -v "$model:/weights.pt:ro" -v "$PWD/$cal/fixed_positions.py:/fixed_positions.py:ro" \
  -e PYTHONPATH=/workspace/training crjm-atari-go-n6:calibration-b9d06f94 \
  python /fixed_positions.py > /tmp/n6-fixed-positions.jsonl
```

Use a fresh destination for each game journal. `summarize.py` reads the archived logs and reports nearest-rank p95 latency and percentile bootstrap intervals over opening pairs.

```bash
python3 "$cal/summarize.py"
python3 "$cal/summarize.py" "$cal/2000-plain.jsonl"
```

## Roll back the private services

The original candidate image retains the local tag `crjm-atari-go-n6:original-482e1344`. Its checkpoint is the same read-only file used by the selected profile. Roll back 18101 with the shared lock. The script stops the private systemd instance and recreates the initial container.

```bash
flock /tmp/crjm-atari-go-arena-1000.lock bash "$cal/switch-candidate.sh" rollback
```

Use the historical script's `rollback` mode only if you need to restore the previous 18100 bind and unrestricted affinity. The script checks the previous checkpoint hash before stopping the historical container.

```bash
flock /tmp/crjm-atari-go-arena-1000.lock bash "$cal/rebind-historical.sh" rollback
```
