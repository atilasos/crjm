# Y N3 portal regression gates

Verified on 2026-12-02 in an isolated copy of the working source. The gates used `flock /tmp/crjm-y-benchmark.lock` and wrote build output to the copy's `dist`. Browser tests used the temporary Agent Browser Hub session `crjm-y-portal-n3a1`, closed after verification.

| Gate | Result |
| --- | --- |
| `bun test` | 698 passed, 0 failed across 87 files. The first run exposed two omitted tracked Faísca fixtures. The full rerun included both. |
| `bun run i18n:check` | 11 passed. All 1,907 messages have parity across pt-PT, en and ne. |
| `bun run i18n:ui` | Passed at 1440, 1024 and 390 px, including both themes and locale persistence. |
| `bun run classroom:smoke` | Passed the HTTP checks with 8 worker assets and all 40 browser checks. The browser checks covered the N3 selector and tactical description, delayed-worker cancellation and worker failure recovery. |
| `bun run e2e:learner-core` | Passed two complete N3 UI matches, one as each seat. Both recorded losses for the human profile. Both loaded worker version `n3-tatica-20261202`. |
| `VITE_TOURNAMENT_SERVER_URL=wss://crjmai-torneio.infantinho.xyz bun run build` | Exit 0. Built all five WASM engines. |
| `./node_modules/.bin/tsc --noEmit --pretty false` | Exit 0 after the final build, zero diagnostics. |

The learner test started with a local N2 profile at 3 wins in 4 games and a best streak of 3. Both N3 matches left that N2 record identical. After two later N2 matches, the resumed profile showed 5 wins in 6 games at N2, 0 wins in 2 games at N3, and both N2 challenges still complete in the training path.

The final static build loaded `/ai/y/y.worker.js?v=n3-tatica-20261202` in Chromium and made the opening N3 move. The worker returned HTTP 200 and matched the built file's SHA-256 `94c32f35bb69d13ced8be4f55154d21ba94c2cd0a2d9ef232ad91242373db5da`.

The documented build command left the tournament preset blank on loopback. The same bundle populated `wss://crjmai-torneio.infantinho.xyz` under the canonical app hostname, simulated by intercepting browser requests and fulfilling them from the local build.

Each final WASM asset returned HTTP 200 with `application/wasm`, compiled with `WebAssembly.compile`, and matched its on-disk SHA-256.

| Asset under `dist/ai` | Bytes | SHA-256 |
| --- | ---: | --- |
| `dominorio/wasm/pkg/dominorio_ai_bg.wasm` | 79,932 | `8f81de119183d97ceb4c731029bbcdd45c280875d4b2bb0051eb7b4034fc0cb7` |
| `quelhas/wasm/pkg/quelhas_wasm_bg.wasm` | 80,774 | `ca6d02b546dfbe6caef88b9eec00027ddfc2c41595add1fedb17100acfe41abc` |
| `produto/wasm/pkg/produto_ai_bg.wasm` | 134,465 | `7818f71ccbcab01b58f143d55b3835a9e730fae4bd250890ed171d7052df271f` |
| `atari-go/wasm/pkg/atari_go_ai_bg.wasm` | 77,403 | `642fb1073da444ed39320fd6f7c06f5a94e7af08a374ded5d6b1a57708a53f22` |
| `nex/wasm/pkg/nex_ai_bg.wasm` | 114,483 | `a6f9b1567521eaa8211634311b65810f5b5a1d5332ad83dca96195ed08c2beb0` |
