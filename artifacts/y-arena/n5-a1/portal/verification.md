# Y N5 preproduction portal verification

Run on 2026-12-02 against frozen candidate `26abe1895f7de4400de71363566d6919ff4959cd`. The isolated copy included the candidate archive, `artifacts/y-arena/dev-n5` and a local copy of `node_modules`. The five Y source hashes matched the candidate manifest. The classroom smoke reused existing generated WASM packages. The final build compiled all five engines from source.

Each gate acquired and released `/tmp/crjm-y-benchmark.lock`. Chromium used the temporary Agent Browser Hub session `crjm-y-n5-portal-26abe189`.

| Gate | Result |
| --- | --- |
| `bun test` | 709 passed, 0 failed across 89 files. |
| `bun run i18n:check` | 11 passed. All 1,910 messages have parity across pt-PT, en and ne. |
| `bun run classroom:smoke` | 40 Chromium checks passed. The local HTTP smoke found all eight worker assets. |
| `bun run i18n:ui` | Passed at 1440, 1024 and 390 px, including both themes and locale persistence. |
| `bun run e2e:learner-core` | Passed with two completed N5 games and the restored learner profile. |
| `VITE_TOURNAMENT_SERVER_URL=wss://crjmai-torneio.infantinho.xyz bun run build` | Exit 0. Compiled all five WASM engines. |
| `./node_modules/.bin/tsc --noEmit --pretty false` | Exit 0 with zero diagnostics after the final build. |
| Static build over HTTP | Passed the worker and WASM byte checks, the N5 opening and the tournament hostname check. |

Both N5 games completed with worker version `n5-final-20261202`. The learner lost as `jogador1` and as `jogador2`. The gate checked legal moves, the announced winner and the result attributed to the learner. The two N5 games left the seeded N2, N3 and N4 records identical and both N2 challenges complete. After subsequent matches and a new browser context, the saved record was:

| Y level | Seeded wins / games | Restored wins / games |
| --- | ---: | ---: |
| N2 | 3 / 4 | 4 / 6 |
| N3 | 2 / 3 | 2 / 5 |
| N4 | 1 / 2 | 1 / 4 |
| N5 | 0 / 0 | 0 / 2 |

Both N2 challenges remained complete in the restored profile.

Chromium loaded the versioned worker from the final static build and saw it place Blue at I1. The tournament form showed `wss://crjmai-torneio.infantinho.xyz` under `crjmai.infantinho.xyz` and an empty value on loopback. For the canonical hostname check, the browser received the same local build at the canonical URL.

All six assets returned HTTP 200. Their response bodies matched the local files byte for byte, and the versioned Y worker matched the frozen SHA-256. All five WASMs had content type `application/wasm` and passed `WebAssembly.compile` on their HTTP response bytes.

| Asset under `dist` | Bytes | SHA-256 |
| --- | ---: | --- |
| `ai/y/y.worker.js?v=n5-final-20261202` | 29667 | `82d67dcca60d68489cdf4f671cf7cb8181c8aa315a47810ca920b0b3ca372c06` |
| `ai/atari-go/wasm/pkg/atari_go_ai_bg.wasm` | 77403 | `642fb1073da444ed39320fd6f7c06f5a94e7af08a374ded5d6b1a57708a53f22` |
| `ai/dominorio/wasm/pkg/dominorio_ai_bg.wasm` | 79932 | `8f81de119183d97ceb4c731029bbcdd45c280875d4b2bb0051eb7b4034fc0cb7` |
| `ai/nex/wasm/pkg/nex_ai_bg.wasm` | 114483 | `a6f9b1567521eaa8211634311b65810f5b5a1d5332ad83dca96195ed08c2beb0` |
| `ai/produto/wasm/pkg/produto_ai_bg.wasm` | 134465 | `7818f71ccbcab01b58f143d55b3835a9e730fae4bd250890ed171d7052df271f` |
| `ai/quelhas/wasm/pkg/quelhas_wasm_bg.wasm` | 80774 | `ca6d02b546dfbe6caef88b9eec00027ddfc2c41595add1fedb17100acfe41abc` |

The verified build is at `/tmp/crjm-y-n5-portal.ZyHfnN/dist`. Logs and the verifier are in the same isolated copy. The temporary Hub session and QA servers were closed.

To repeat either browser check, open a fresh temporary Hub session and set `HUB_CDP_URL` to its CDP endpoint. Run the desired command from the isolated copy.

```bash
cd /tmp/crjm-y-n5-portal.ZyHfnN
export PATH="$PWD/node_modules/.bin:$PATH"
flock /tmp/crjm-y-benchmark.lock bun run e2e:learner-core
flock /tmp/crjm-y-benchmark.lock bash ./final-http.sh
```
