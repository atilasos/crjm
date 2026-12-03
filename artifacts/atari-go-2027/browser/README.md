# Atari Go Chromium gate results

## Selected V5

V5 passed on 3 December 2026 using Chromium 158.0.8127.88. All 400 latency requests returned legal Rust-WASM moves at the requested level. The release revision was `6b3d0512fb663cdd5be601bf06231664d0115084be5e2ce44449908e35ec25d9`. The WASM SHA-256 was `3d0fff851d0d5e855d0eeffdf5baf3855f67c28077efae72730bd22f3a60b628`. The Hub ran in a temporary profile because the research profile was occupied. [V5 JSON receipt](results-v5.json)

| Actual level | Legal replies, normal + slow | UI deadline (ms) | WASM p95 normal (ms) | WASM p95 slow (ms) | Round-trip p95 normal (ms) | Round-trip p95 slow (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| N1 | 40 + 40 | 350 | 0 | 0 | 0.4 | 16.1 |
| N2 | 40 + 40 | 500 | 0 | 0 | 0.6 | 0.4 |
| N3 | 40 + 40 | 750 | 7 | 159 | 7.5 | 159.8 |
| N4 | 40 + 40 | 1250 | 67 | 890 | 67.7 | 907.6 |
| N5 | 40 + 40 | 2250 | 563 | 2000 | 563.7 | 2000.3 |

The 24% Linux quota allowed the isolated renderer 4,800 µs per 20,000 µs period on CPU 4. Both profiles completed the same 192 N3 searches and visited 1,510,368 nodes. The normal queue took 1,141.3 ms and the slow queue took 4,819.6 ms, a 4.22× reduction in throughput. Linux recorded 243 throttled periods. This quota belongs to the Chromium renderer. The Node arena uses a separate CPU profile.

N5's longest warm round-trip with the quota took 2,016.2 ms. The first request after worker readiness took 2,017.5 ms. Both finished before the 2,250 ms UI deadline.

| Induced failure | Browser outcome | Time (ms) |
| --- | --- | ---: |
| WASM 404 | Assisted N5 TypeScript move | 10.5 |
| WASM trap | Assisted N5 TypeScript move | 10.9 |
| UI timeout | Assisted N5 TypeScript move. The replacement worker then returned a legal N5 WASM move in 581.7 ms. | 2,259.1 |
| Local N6 HTTP 503 | N5 WASM move reported at effective level N5 | 304.3 |

## Earlier candidate

The earlier revision `87058232bf7e0d001d4072eca237f169550e270df97e1b52882d3e9c468f68a7` returned a legal WASM move at the requested level for all 400 latency requests. The highest round-trip p95 was 6.1 ms without a quota and 21.9 ms with a quota. All four fallback checks passed.

A 24% renderer quota produced a 4.96× slowdown on 1,024 identical N5 searches. Both profiles visited 1,084,928 nodes. This exceeded the calibration band of 4.0× to 4.5×. The V5 runner calibrates the slowdown before timing the levels. [Earlier candidate JSON](results.json)

## Measurement criteria

The runner verifies the SHA-256 of the versioned worker, glue and WASM from `release.json` before serving the bytes on loopback. It replays the first 40 families of the committed validation document, covering both sides to move and opening lengths of 4 to 12 plies. The independent referee supplies the legal move set, which the page checks against the production rules. Each profile uses the same positions, seeds and production UI budgets.

Direct WASM time comes from the Rust search counter. The counter reports whole milliseconds. Worker processing includes WASM setup for the supplied position. Round-trip time covers the page's dispatch to receipt of the matching worker reply. The p95 limits are budget +100 ms for direct WASM and worker processing and budget +150 ms for the full round-trip. Every normal request must produce a legal WASM move at the requested level before the UI deadline at budget +250 ms.

Chromium tracing identifies the renderer of the loopback test page. The runner moves that renderer alone into a transient user cgroup and pins its threads to CPU 4. The normal profile runs without a quota. The slow profile uses a 20 ms cgroup period and must measure between 4.0× and 4.5× slower on an identical queue of finished searches. The queue visits the same node count and returns the same legal move and depth for every job. The runner increases repetitions until the normal queue spans at least one second, up to 512 repetitions per position. It adjusts the slow quota based on the measured slowdown and uses the selected quota for all slow latency samples.

The failure checks use the production client and move decision. They exercise a WASM 404, a trap at the `best_move` export after loading the real WASM, a silent worker that triggers the UI timer, and an N6 request answered by a loopback HTTP 503. The timeout check verifies that the replacement worker returns a legal WASM move. The 503 check verifies the N5 WASM fallback. The remote N6 service and tactical competence have separate gates. [Reproduction steps](../../../scripts/atari-go-browser/README.md)
