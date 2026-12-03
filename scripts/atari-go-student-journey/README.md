# Atari Go student journey

Build the candidate assets into `dist/ai/atari-go` before running this check. Start a dedicated Agent Browser Hub session using the `research` profile, or use `temporary` if `research` is locked. Pass its session name and the exact candidate revision to the runner, then close the session in the Hub.

```bash
candidate="$(jq -er .revision dist/ai/atari-go/release.json)"
node scripts/atari-go-student-journey/run.mjs session-name "$candidate" \
  artifacts/atari-go-2027/student-journey.json
```

The runner needs Bun, Node, Playwright and `abh`. It connects to the named Hub Chromium over loopback and uses a separate context and anonymous profile for each scenario. It starts the production portal entry on a random loopback port and deletes its temporary SQLite database when it exits. The receipt contains no session cookies or user IDs.

Each game plays to its first capture or draw by clicking the rendered board. The independent arena referee checks the moves, rendered stones and result. The runner compares the visible engine status and recorded effective levels with a fresh dashboard loaded from SQLite after the game page reloads. Desktop uses actual N1–N5 WASM. The mobile profile is Chromium emulating an iPhone 13 and also plays N1. Both profiles check N6's local H3 hint, healthy N6 credit, N6 falling back to WASM N5 after an HTTP 503 and N6 falling back to assisted TypeScript when the WASM request is blocked. All N6 responses use a deterministic local stub through the portal's normal proxy. The stub uses a synthetic model hash. A real N6 service run is required separately for release acceptance.

Both layouts check all 81 intersections, the official axes and the links shown at N1–N6. Each link opens the expected exercise with its heading focused and in view. The runner answers it through the page, then reads the guided completion from the dashboard. N1 and N2 point to the same N2 preparation exercise, so the learner should receive that completion only once.

## Run the N6 release check

Start the verified, warmed candidate inference server on its dedicated loopback port and leave it running. Use the exact read-only `releases/candidate` directory produced by staging and the expected device and checkpoint SHA-256 from the N6 gate. Do this before switching the public portal.

```bash
candidate=/absolute/path/to/releases/candidate
revision="$(jq -er .revision "$candidate/dist/ai/atari-go/release.json")"
node scripts/atari-go-student-journey/run.mjs session-name "$revision" \
  artifacts/atari-go-2027/student-journey-real-n6.json \
  --candidate "$candidate" --real-n6 http://127.0.0.1:18101 \
  --model-sha256 "$approved_model_sha256" --device cuda
```

The runner takes the shared Atari Go timing lock before it starts a private portal from the prepared directory. Set `CRJM_ATARI_GO_TIMING_LOCK_WAIT_SECONDS` to queue for that many seconds, or leave it unset to fail immediately when the lock is held. The runner uses a fresh SQLite database and the prepared tournament bundle setting, when present. It checks the served asset hashes and records the actual portal bundle hash. The running portal and tournament are untouched.

The runner checks the model hash, rules, device and device name on the browser health and move responses. A warmup must complete neural search. Each viewport plays a full game as each colour and probes 12 distinct committed validation openings through the portal with Chromium. The p95 from the start of the browser request to the complete response must be at most 2,300 ms in each viewport. The receipt includes response statuses and timings, full-game credits and the opening families used.

A second private portal points at a local fixture for the rate-limit and outage checks. It must return HTTP 429 with `Retry-After: 60` on the 31st request in one browser session while a new student still receives HTTP 200. Desktop and mobile both play a separate forced-down game that must persist N5 credit. Neither check sends requests to the candidate inference server. Close the dedicated Hub session after the run.

For the reviewed portal with per-reply identity validation, add `--reviewed`. Each viewport also plays N1 to completion and verifies its H3 tutor uses WASM N3 without making an N6 request. The N4 exercise checks the feedback and recorded progress for both valid counterataris. Three further games per viewport use an isolated fixture to make the first inference fail through HTTP 503, a wrong checkpoint, or a wrong device. In each game the subsequent replies recover to N6, while the visible credit cap and the persisted completion stay at N5. A scripted opponent also sets up mutual atari for each colour so the WASM tutor can demonstrate the winning capture.

For a rehearsal, replace `--real-n6 ... --model-sha256 ... --device ...` with `--fixture`, and write to a separate receipt. The rehearsal starts its own loopback inference fixture. It records `releaseAcceptance: false` even when every assertion passes.

## Measure concurrent N6 requests from a class

In a separate timing window, open a dedicated Agent Browser Hub session. Use the same frozen portal and verified N6 checkpoint as the pupil journey. Leave the private inference service available at `127.0.0.1:18101`.

```bash
node scripts/atari-go-student-journey/classroom-load.mjs \
  "$hub_session" "$candidate" "$revision" "$approved_model_sha256" "$receipt" --empty-board
```

The runner holds the shared timing lock and starts a private portal with a temporary learner database. It warms N6 once, then alternates bursts of 10 and 20 independent anonymous browser contexts, three of each size. With `--empty-board`, each learner selects white so N6 searches from the empty board. Without the flag, each learner opens at A9. The A9 route can finish tactically before the GPU admission limit is exercised.

The receipt records arrivals during the first successful response, HTTP 200 and 429 counts, upstream admission errors, browser response times and time to the rendered fallback. The browsers share one host and the inference service. Their fallback times include local contention from the other browser contexts. Close the Hub session after the run.
