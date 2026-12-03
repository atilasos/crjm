# Run the Atari Go Chromium gate

Use Linux with a user systemd instance and cgroup v2 CPU controls. Install the repository dependencies and make `abh`, Bun, Node, `busctl`, `taskset`, and `jq` available on PATH.

1. Build the candidate under `dist/ai/atari-go`. Retain `release.json` and its revision directory together.
2. Start a dedicated Agent Browser Hub session named `crjm-atari-go-browser-latency` with the `research` profile. Use the `temporary` profile if `research` is locked.
3. Run this command from the repository root. Pass the revision directly to reproduce a particular release. The command waits for `/tmp/crjm-atari-go-arena-1000.lock`.

   ```bash
   candidate="$(jq -er .revision dist/ai/atari-go/release.json)"
   scripts/atari-go-browser/run.sh crjm-atari-go-browser-latency "$candidate" artifacts/atari-go-2027/browser/results.json
   ```

4. Close the Hub session after the command exits.

The command exits with status 1 when a check fails. The JSON report includes the asset identities, legal moves, timing samples, quota readings, and fallback outcomes. See the [browser results and criteria](../../artifacts/atari-go-2027/browser/README.md).

Set `ATARI_BROWSER_ASSETS` to an alternate directory that contains `release.json` and its revision directory. Set `ATARI_BROWSER_CALIBRATION_LEVEL` to a level whose fixed jobs finish within the calibration ceiling. The latency check still runs all five local levels. V5 used the following command.

```bash
ATARI_BROWSER_ASSETS=/tmp/crjm-atari-dec/staging-v5/ai/atari-go \
ATARI_BROWSER_CALIBRATION_LEVEL=3 \
scripts/atari-go-browser/run.sh crjm-atari-go-browser-latency \
  6b3d0512fb663cdd5be601bf06231664d0115084be5e2ce44449908e35ec25d9 \
  artifacts/atari-go-2027/browser/results-v5.json
```

## Recalibrate the physical slow profile

Use a fresh dedicated Hub session when the existing quota gives a different slowdown on the same finished searches. Use the same asset revision for both commands. Coordinate with the arena before taking the shared lock.

```bash
export ATARI_BROWSER_ASSETS=/absolute/path/to/approved/dist/ai/atari-go
export ATARI_BROWSER_CALIBRATION_LEVEL=3
revision="$(jq -er .revision "$ATARI_BROWSER_ASSETS/release.json")"
ATARI_BROWSER_ENGINEERING_CALIBRATION=1 scripts/atari-go-browser/run.sh \
  "$calibration_session" "$revision" "$calibration_receipt"
ATARI_BROWSER_CALIBRATION_RECEIPT="$calibration_receipt" scripts/atari-go-browser/run.sh \
  "$confirmation_session" "$revision" "$results_receipt"
```

The engineering command uses only the first eight public development families. Before every measurement it warms a fresh worker with three blocks of 64 unthrottled searches. The CPU cost of the last two warm blocks must agree within a factor of 1.2. It settles the worker with another 48 searches at the target quota. The unthrottled timed work must cover at least two seconds. Each comparison requires identical moves, search depths and node counts. It records kernel CPU accounting, CPU frequency samples, renderer threads and V8 compilation trace events. It may adjust the quota above 40% and requires two passing measurements at the same quota.

To refine an existing bracket on the same scheduler configuration, set `ATARI_BROWSER_BRACKET_RECEIPT` to the earlier engineering receipt. When the host drops frequency under the quota, a dedicated `SCHED_IDLE` load outside the renderer cgroup can keep CPU 4 active between the renderer's time slices. Set `ATARI_BROWSER_IDLE_REFERENCE_PID` to its PID for both commands. The runner checks its scheduler policy, affinity, and cgroup and records its CPU time. Start and stop that load within the shared timing lock.

Close the calibration session and open a fresh session for independent confirmation. The second command reads the chosen quota from the receipt, warms the worker again, and tests the next eight public development families twice at that quota. It stops before the 400 validation requests if calibration does not repeat. After confirmation it runs all latency checks and the four fallback checks in both profiles.

## Confirm the declared 24% profile

The formal plan fixes CPU 4, a 24% quota per 20 ms period, two fixed-work comparisons, and all 400 validation decisions. The helper uses a sibling scope with `CPUWeight=idle` and runs at `SCHED_IDLE` on CPU 4. The command records whether the fixed work confirmed 4–4.5×. An out-of-band result still runs the predefined validation decisions and both sets of fallback checks as stress evidence.

```bash
export ATARI_BROWSER_SOURCE_ROOT=/absolute/path/to/frozen/candidate
export ATARI_BROWSER_ASSETS="$ATARI_BROWSER_SOURCE_ROOT/dist/ai/atari-go"
revision="$(jq -er .revision "$ATARI_BROWSER_ASSETS/release.json")"
scripts/atari-go-browser/confirm-24-percent.sh "$hub_session" "$revision" \
  artifacts/atari-go-2027/promotion-v7/chromium-formal-24-percent-plan.json "$receipt"
```

The wrapper holds the shared timing lock until it has reaped the helper and removed its scope. It writes a cleanup receipt beside the results. Use a fresh dedicated Hub session and close it after the command exits.
