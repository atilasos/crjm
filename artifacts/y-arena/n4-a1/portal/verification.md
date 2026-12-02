# Y N4 preproduction portal verification

Run on 2026-12-02 in a temporary copy of the working source, including tracked fixtures, relevant untracked sources and a local copy of `node_modules`. The gates used `/tmp/crjm-y-benchmark.lock`. Chromium ran in temporary Agent Browser Hub session `crjm-y-n4-portal-fNIAtf`, which was closed after the checks.

| Gate | Result |
| --- | --- |
| `bun test` | 706 passed, 0 failed across 88 files. |
| `bun run i18n:check` | 11 passed. All 1,908 messages have parity across pt-PT, en and ne. |
| `bun run classroom:smoke` | Passed all 40 Chromium checks and the HTTP checks for eight worker assets. |
| `bun run i18n:ui` | Passed at 1440, 1024, and 390 px, including both themes and locale persistence. |
| `bun run e2e:learner-core` | Completed N4 matches in both seats and checked the winner and learner profile. |
| `VITE_TOURNAMENT_SERVER_URL=wss://crjmai-torneio.infantinho.xyz bun run build` | Exit 0. Built all five WASM engines. |
| `./node_modules/.bin/tsc --noEmit --pretty false` | Exit 0 after the final build. |

The first classroom run exposed an ICU difference. Chromium produced `450 milliseconds` for Nepali, while Node produced `450 मिली सेकेन्ड`. The updated test computes the expected unit in Chromium. The first locale run sampled the Nex board before its opening move took effect. The updated test uses a local Nex match and waits for the neutral piece before switching languages. Both corrections ran in the temporary copy. [Browser test patch](browser-gates.patch)

The browser completed N4 as `jogador1` and `jogador2` with worker version `n4-estrategia-20261202`. Both games were recorded as learner losses. The two N4 matches left the seeded N2 and N3 records identical. After later matches and a new browser session, N2 had 4 wins in 6 games, N3 had 2 wins in 5 games, and N4 had 0 wins in 2 games. Both N2 challenges remained complete.

The static build made the opening N4 move in Chromium. The tournament form showed `wss://crjmai-torneio.infantinho.xyz` under `crjmai.infantinho.xyz` and a blank value on loopback. For the canonical-host check, Chromium requests were fulfilled from the same local build.

All assets below returned HTTP 200 and their HTTP response bytes matched the local build. The five WASMs had content type `application/wasm` and passed `WebAssembly.compile`. The versioned Y worker matched the candidate SHA-256.

| Asset under `dist` | Bytes | SHA-256 |
| --- | ---: | --- |
| `ai/y/y.worker.js?v=n4-estrategia-20261202` | 23,435 | `c5e32ed1bfc5735cabd1bed5741daa4e9dc41f69549028615cf5dc38f615f820` |
| `ai/atari-go/wasm/pkg/atari_go_ai_bg.wasm` | 77,403 | `642fb1073da444ed39320fd6f7c06f5a94e7af08a374ded5d6b1a57708a53f22` |
| `ai/dominorio/wasm/pkg/dominorio_ai_bg.wasm` | 79,932 | `8f81de119183d97ceb4c731029bbcdd45c280875d4b2bb0051eb7b4034fc0cb7` |
| `ai/nex/wasm/pkg/nex_ai_bg.wasm` | 114,483 | `a6f9b1567521eaa8211634311b65810f5b5a1d5332ad83dca96195ed08c2beb0` |
| `ai/produto/wasm/pkg/produto_ai_bg.wasm` | 134,465 | `7818f71ccbcab01b58f143d55b3835a9e730fae4bd250890ed171d7052df271f` |
| `ai/quelhas/wasm/pkg/quelhas_wasm_bg.wasm` | 80,774 | `ca6d02b546dfbe6caef88b9eec00027ddfc2c41595add1fedb17100acfe41abc` |
