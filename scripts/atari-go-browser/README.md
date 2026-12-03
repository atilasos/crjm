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
