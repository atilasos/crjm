# Atari Go match arena

Run from the repository root with Node 24 and `flock`. The match runner uses the generated WASM and glue in two separate Node worker threads, one per engine. N1–N5 use the UI budgets of 100, 250, 500, 1000 and 2000 ms. The historical effective levels are 1, 2, 3, 4 and 4. The candidate uses 1–5 and opts into `set_rules_version(1)`. The referee applies `crjm-2027` to both sides, including the historical ones. Normal matches send the same deterministic seed to either side for a given pair and ply. Server requests omit `seed`.

## Freeze the inputs

The committed opening pools live under `artifacts/atari-go-2027/arena`. On the training machine the held-out and reserve files are archived at `~/.local/share/crjm/atari-go-2027/arena-sealed`. Supply that directory with `--sealed` for promotion and replay. Preserve mode 0600 for the files and mode 0700 for the directory. Set `historicalAssets` to the archived baseline directory containing `local/wasm/pkg` and `public-worker.js`. Keep these pools closed during tuning and the pilot. `verify-openings` can verify their integrity without printing any positions.

Place the exact candidate package and versioned worker from `dist/ai/atari-go/<revision>` at an immutable path. Fill in [config.example.json](config.example.json) and save it alongside the run. Use the same config path for the pilot and promotion. For each inference service include its immutable launch manifest with image digest, checkpoint mount and effective inference settings. The historical server must listen on 18100 with the original checkpoint. The candidate listens on 18101 and identifies its checkpoint and rules version in health and move metadata. The generation of the original service only exposes model path and device in health, so its immutable mount is the source for the historical model hash.

Choose the historical route per level before the pilot. Use `"route": "pedagogical"` with `"motif"` for route B. Omitting a route uses superiority, except at N6 when `preserveHistoricalNetwork` is true. That exception requires the original checkpoint and adds the benchmark against the published N5 fallback. For a local N6, use `"candidateN6": "local"` and set `candidateLocalN6Level` to the effective profile used by the production worker.

Declare the Linux cgroup CPU quota in `slowProfile.maxPercent` and record the CPU setup, affinity and launch command in `slowProfile.record`. Set `maxPercent` to 20 for the commands below. If measured throughput is above one quarter of normal, adjust the quota and rerun the pilot and both worker probes under the new frozen config.

## Run the pilot and set sample sizes

The examples use a user systemd instance for CPU quotas. If a scope cannot enable the CPU controller, launch through a cgroup v2 scope with the same quota. Set `cpu` to the selected logical CPU. Keep the two servers and unrelated work off that CPU during timed runs.

```bash
arena=scripts/atari-go-matches/arena.sh
study=/absolute/path/to/atari-study
config="$study/config.json"
cpu=4
sealed="$HOME/.local/share/crjm/atari-go-2027/arena-sealed"

"$arena" verify-openings --sealed "$sealed"
node --test scripts/atari-go-matches/arena.test.mjs
"$arena" run --phase smoke --match c1-h1 --config "$config" --out "$study/smoke"
"$arena" run --phase smoke --match c6-h6 --config "$config" --out "$study/smoke"
"$arena" worker-probe --phase smoke --profile normal --config "$config" --out "$study/worker-smoke.json"

taskset -c "$cpu" "$arena" run --phase pilot --match all \
  --config "$config" --out "$study/pilot"
systemd-run --user --scope -p CPUQuota=20% -- taskset -c "$cpu" \
  "$arena" run --phase pilot --profile slow --match slow --config "$config" --out "$study/pilot"

taskset -c "$cpu" "$arena" worker-probe --profile normal \
  --config "$config" --out "$study/worker-normal.json"
systemd-run --user --scope -p CPUQuota=20% -- taskset -c "$cpu" \
  "$arena" worker-probe --profile slow --config "$config" --out "$study/worker-slow.json"

"$arena" size --config "$config" --pilot "$study/pilot" --out "$study/plan.json"
```

With a pedagogical route, add `--tactical-pilot "$study/tactics-pilot.json"` to `size`. Freeze this plan and record its SHA-256 before opening the held-out files. The size command reads the public commitment and pilot data. It does not open the held-out sequences. Budget the sum of the predicted times in the plan and the tactical and browser measurements.

Each pilot match uses 24 paired validation families. Slow pilot matches use the next 24. A game writes one durable JSONL record. Repeat the same command after an interruption to replay the journal and continue at the first missing game. A game with an illegal move, timeout, or inference identity failure remains invalid. Use a single named confrontation such as `adjacent-6` to schedule one batch. The CLI acquires a machine lock for the match and worker probe commands.

The `size` command fixes whether the N1 accessibility exception applies using the historical beginner-bot result. It searches from 64 opening pairs per normal contrast, 32 per slow contrast and 24 families for a primary tactical motif. The paired outcomes supply the empirical joint cells. For planning, a half-observation spread across the possible cells supplies support where the pilot has no examples, and exponential tilting shifts the empirical distribution to the design effects while retaining the paired cells. The design effects are 65% strength for superiority and slow ordering, 50% strength for non-inferiority, 40% for beginner accessibility and a 25-point gain for the paired alternative routes. Route B simulates the conjunction using independent opening and tactical families.

Sizing simulates the same point and lower-bootstrap-bound rules as the final report. The finite bootstrap draws use the resampled sum's distribution on its integer support. The report itself draws 10,000 bootstrap resamples with fixed seeds. The sizing simulation runs 600 trials per proposed size and uses the one-sided 95% Wilson lower bound. Each required contrast must exceed or equal `1 - 0.20/K` for `K` required contrasts. The union bound supplies the joint power target without assuming independence between contrasts. Set the sample sizes before opening the holdout. If the pools or calendar cannot support a powered run, stop and replan.

The worker probes run the exact shipped worker JS with a Node adapter for browser messaging and local WASM fetch. Each measures 40 matching positions per local level, plus 20 fixed N1 seeds for diversity in the normal profile. For an engine that finishes search early, the probe compares repeated identical moves and node counts and measures the time to finish the same work. If those searches reach the probe ceiling, the alternate throughput calculation compares at least eight paired time-limited searches. The slow profile must demonstrate at least a fourfold reduction. Independent browser measurements still apply to the release.

## Run the frozen promotion

```bash
taskset -c "$cpu" "$arena" run --phase promotion --match all \
  --config "$config" --sealed "$sealed" --plan "$study/plan.json" --out "$study/promotion"
systemd-run --user --scope -p CPUQuota=20% -- taskset -c "$cpu" \
  "$arena" run --phase promotion --profile slow --match slow \
  --config "$config" --sealed "$sealed" --plan "$study/plan.json" --out "$study/promotion"

"$arena" replay --sealed "$sealed" --journal "$study/promotion/adjacent-6.jsonl"
"$arena" report --config "$config" --sealed "$sealed" --plan "$study/plan.json" --out "$study/promotion" \
  --worker-normal "$study/worker-normal.json" --worker-slow "$study/worker-slow.json" \
  --tactics "$study/tactics-promotion.json" > "$study/arena-report.json"
```

If an adjacent score exceeds 85%, attach a validation record through `--transitions`. Use a JSON object with `configSha256` and `validated`, where each key such as `adjacent-6` names the corresponding reviewed transition and its exercise evidence.

Each pair starts from the same opening with black and white roles swapped. The empty board is a supplemental pair in each normal confrontation. It appears separately in the report and contributes no weight to the strength estimate. Slow matches use a disjoint range after the largest normal match. Raw journals contain pre-move positions, effective profiles, seeds, timings, full moves, outcome and engine hashes. `replay` verifies them using the opening commitment and independent referee and returns nonzero for partial or invalid data. `report` returns nonzero unless every arena gate passes and the worker and tactic evidence is present. The resulting eligibility flag covers the arena and is an input to the remaining publication gates. The command performs no publication.

If the final result is inconclusive, preserve the journal. A new candidate with a documented improvement in development may use the reserve once. Run its new pilot and size plan with `--partition reserve --previous-plan "$study/plan.json" --improvement /path/to/development-evidence.md`. Store the new plan and journals separately.

## Import independent tactical evidence

The tactic runner or verifier supplies the accepted families, checked moves, and per-engine decisions. In the normalized JSON, put `schema: 1`, `phase` equal to `pilot` or `promotion`, the exact `configSha256`, and `groups`. Each group has integer `level`, `profile` equal to `normal` or `slow`, a `motif` ID, and an ordered `items` array. Each item has `family`, `candidate` equal to 0 or 1, and `historical` equal to 0 or 1 for any paired primary motif. Retain the underlying certificates and histories. The arena expects valid observations and rejects an item marked `invalid`.

Motif IDs in progression order are `immediate-capture`, `immediate-defense`, `quiet-safety`, `atari-chain`, `double-threat`, `ladder`, and `atari-choice`. Route B may predeclare an additional motif ID where the approved plan permits it. Use a consistent ordering across engines within each family, and include every inherited motif. Report the first preregistered number of eligible independent families. Keep the certified corpus hash and raw decisions alongside the normalized record.
