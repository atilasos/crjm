# Atari Go tactical evaluation

Run from the repository root with Node 24, Python 3.10 or later, and `flock`. Use `evaluate.sh` to share the match arena's machine lock. Set `ATARI_TACTICS_LOCK_WAIT` to a number of seconds if the run should wait for the lock. The default is zero.

## Check the bridge on development data

The fixed smoke histories cover immediate capture, immediate defense and quiet safety. They exercise the historical and candidate WASM plus the exact candidate worker with WASM fetch disabled.

```bash
fixtures=artifacts/atari-go-2027/tactical-evaluation
runner=scripts/atari-go-tactical-evaluation/evaluate.sh
study=/absolute/path/to/atari-study
cpu=14
node --test scripts/atari-go-tactical-evaluation/*.test.mjs

PYTHONDONTWRITEBYTECODE=1 python3 scripts/atari-go-tactical-evaluation/smoke-fixture.py "$study/fixtures"
taskset -c "$cpu" "$runner" run --phase smoke --profile normal --levels 1,2,3 \
  --config "$fixtures/smoke-config.json" --commitment "$study/fixtures/manifest.json" \
  --corpus "$study/fixtures/items.jsonl" --out "$study/smoke"
```

For a smoke with simulated decisions, run `simulate-smoke.mjs` with `normal`, `slow` and `merge`, in that order, and pass the same output directory each time. Launch `slow` through the quota scope shown below. This checks certificate verification, pairing, replay, journal resume and the match importer.

Set `--split validation` for a bounded smoke on validation certificates. Smoke accepts up to four families per motif, verifies the selected certificates and outputs `phase: smoke`. The match gate requires pilot or promotion evidence. Run `node scripts/atari-go-tactical-evaluation/simulate-smoke.mjs pilot "$study/pilot-smoke"` to check the published pilot against development family provenance and exercise the N1–N5 import with simulated moves.

## Run the pilot

Use the arena config and the certificate corpus commitment published before the run. Supply its recorded hash as `commitment_sha`. Set `commitment` to the published `pilot/manifest.json`, `validation` to `pilot/items.jsonl`, and `development_dir` to the published `dev` directory. Keep `certs.jsonl.gz` alongside `items.jsonl`.

```bash
args=(run --phase pilot --config "$study/config.json" --commitment "$commitment"
  --commitment-sha256 "$commitment_sha" --corpus "$validation" --prior "$development_dir"
  --out "$study/tactical-pilot")

taskset -c "$cpu" "$runner" "${args[@]}" --profile normal
systemd-run --user --scope -p CPUQuota=20% -- taskset -c "$cpu" \
  "$runner" "${args[@]}" --profile slow

"$runner" merge --normal "$study/tactical-pilot/normal.json" \
  --slow "$study/tactical-pilot/slow.json" --out "$study/tactics-pilot.json"
```

Use the quota declared in your arena config. Keep the same CPU affinity on both runs. The runner checks the actual cgroup v2 quota for the slow run. The arena's worker probe measures the throughput reduction separately. A remote historical comparison on slow local N6 runs against the same historical server through the throttled client.

Pass `tactics-pilot.json` as `--tactical-pilot` when sizing the required pedagogical routes. The runner picks the first eligible item per family in each motif in corpus order. Each pilot group uses 24 families. Each N1–N3 fallback group uses the same items as its corresponding candidate group and records `credited: false`.

## Run the frozen promotion

Keep the held-out and reserve corpora private, including the resulting traces. Record the sizing plan SHA-256 before opening the selected partition. Set `plan_sha` to that recorded value. An arena `heldout` plan uses the certificate corpus `test` partition. A reserve plan uses the corpus `reserve` partition. Set `sealed_items` to that partition's private `items.jsonl` and `sealed_commitment` to its public commitment JSON. Set `sealed_sha` to the recorded public commitment hash. Keep the matching `certs.jsonl.gz` and `salt.txt` alongside `items.jsonl`.

Use the same config as the pilot. Set `pilot_dir` to the published `pilot` directory. Pass the development and pilot directories as `--prior` arguments so the runner can reject families from earlier splits. When promoting from reserve, also pass the already opened test directory. If you use a custom opening commitment, add `--opening-commitment` for plan validation.

```bash
args=(run --phase promotion --config "$study/config.json" --commitment "$sealed_commitment"
  --commitment-sha256 "$sealed_sha" --corpus "$sealed_items"
  --prior "$development_dir" --prior "$pilot_dir"
  --plan "$study/plan.json" --plan-sha256 "$plan_sha" --out "$study/tactical-promotion")

taskset -c "$cpu" "$runner" "${args[@]}" --profile normal
systemd-run --user --scope -p CPUQuota=20% -- taskset -c "$cpu" \
  "$runner" "${args[@]}" --profile slow

"$runner" merge --normal "$study/tactical-promotion/normal.json" \
  --slow "$study/tactical-promotion/slow.json" --out "$study/tactics-promotion.json"
```

Pass `tactics-promotion.json` to the match arena as `--tactics`. The normal-profile primary motif uses the count fixed by sizing, with a minimum of 24. Other groups use 24, including inherited motifs. Before opening a sealed partition, the runner checks that its public counts can supply the planned groups. It checks both file hashes, salted item and seed commitments, and disjoint family keys. It then verifies every certificate in the selected partition with `verify_certs.py`.

Each profile writes a durable JSONL trace and a summary. Rerun the same command after an interruption to replay the journal and continue from the first unrecorded engine decision. An illegal move, timeout or engine error stays in the trace and invalidates the run. A valid but incorrect move counts as a miss. Merging checks the raw trace hashes, replays recorded moves, recomputes the scores and verifies that the profiles use the same frozen inputs.
