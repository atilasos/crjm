# Atari Go portal release

## Rehearsal

Use a dedicated Agent Browser Hub session with the `research` profile. From a candidate checkout with a completed build in `dist`, run:

```bash
PYTHONDONTWRITEBYTECODE=1 python3 scripts/atari-go-release/rehearse.py \
  --browser-session <hub-session> \
  --report artifacts/atari-go-2027/release-rehearsal.json
```

The rehearsal starts scratch portal and tournament user units on separate ports, copies the installed old checkout and assets into temporary storage, and uses a disposable SQLite database and inference fixtures. It tests a browser tab opened on the old bundle and one opened after the switch. Close the dedicated Hub session after the run. `--browser-session` can be omitted for an HTTP-only run. Pass `--candidate-dist` to use an isolated build output directory.

## Production release

Run this after the candidate has passed the release gates. Keep both checkouts clean and supply the expected SHAs. The script builds a fresh export of the exact candidate commit with `VITE_TOURNAMENT_SERVER_URL=wss://crjmai-torneio.infantinho.xyz` and a frozen Bun lockfile. Put the Bun executable used to freeze the worker on PATH (1.3.14 for the December V5 candidate). Staging checks the content hash of the rebuilt worker, glue and WASM before activation. On the first use, the portal must still use the same old checkout as `crjm-tournament`. Existing systemd unit files and drop-ins remain in place. The script records the original portal drop-in paths and requires its own `90-atari-go-release.conf` path to be unused.

Create a private JSON file with the following keys. The loopback ports and database path are examples. Use the existing absolute learner database path and the actual origin of the running portal. Use the model hash for remote inference or set `candidate_local` to `true` for a local N6.

```json
{
  "root": "/home/proteu/crjm-atari-go-release",
  "portal_unit": "crjm-main.service",
  "tournament_unit": "crjm-tournament.service",
  "portal_url": "http://127.0.0.1:3100",
  "tournament_checkout": "/home/proteu/crjm",
  "tournament_sha": "<running tournament SHA>",
  "candidate_checkout": "/home/proteu/crjm-candidate",
  "candidate_sha": "<approved candidate SHA>",
  "candidate_worker_revision": "<worker and WASM revision from the approved arena>",
  "environment_file": "/home/proteu/crjm/.env.main",
  "learner_db": "/home/proteu/crjm/.data/learner-core-v1.sqlite",
  "old_ai_url": "http://127.0.0.1:8100",
  "candidate_ai_url": "http://127.0.0.1:18102",
  "candidate_inference_settings": {"targetSims": 2000, "leafTactics": false, "device": "cuda"},
  "candidate_model_hash": "<approved model SHA-256>"
}
```

```bash
python3 scripts/atari-go-release/release.py stage /absolute/path/to/release.json
python3 scripts/atari-go-release/release.py activate /absolute/path/to/release.json
python3 scripts/atari-go-release/release.py rollback /absolute/path/to/release.json
```

`stage` prepares read-only copies of both releases. `activate` verifies the running tournament and portal, checks three consecutive remote health responses when applicable, backs up the learner SQLite database with `sqlite3_backup`, and installs a portal-only drop-in referencing `current` for both `WorkingDirectory` and the Atari Go environment file. A single symlink rename selects the code, assets, and inference URL for the next portal process. The script restarts the portal and checks its portal health, bundle, proxy identity, and asset hashes. Keep the private backup available for incident recovery.

`rollback` changes the same symlink back and restarts the portal. The old bundle, older legacy URLs and the candidate's versioned worker/WASM remain available. Keeping the portal drop-in after rollback is necessary for open candidate tabs. The original checkout, original systemd configuration, learner database, and tournament process remain available throughout. The public browser checks and the elected N6 performance check are separate release steps.
