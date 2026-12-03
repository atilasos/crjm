# N3–N5 development calibration

V5 uses iterative deepening and alpha-beta search. Move ordering starts with group liberties and promotes the best continuation from the previous iteration. A per-move transposition table compares both complete bitboards and uses bounds at matching depth. Forced extensions follow a single safe defense through the search cutoff. N4 retains the dedicated four-ply defense check. N5 checks every safe reply during its five-ply win search and reads consecutive ataris through seven plies. The UI budgets are 500, 1,000, and 2,000 ms.

The candidate WASM SHA-256 is `3d0fff851d0d5e855d0eeffdf5baf3855f67c28077efae72730bd22f3a60b628`. Rust 1.97.1 and wasm-bindgen 0.2.126 built it. The incoming candidate was `f0a4328b9d6492061c7bcba81121f6ff02a86b3d05b3df45174df5866de8e22f`. The two builds agree on 5,848 decisions across N1, N2, both rule versions, and 1,462 positions and seeds. See [policy parity](v5-parity.json).

## Method

The match script replays each legal development opening twice with engine colors swapped. It uses the arena referee, WASM adapter, and move seed. Opening indices are zero-based. The first 16 pairs were used in the earlier UI-budget baseline. Candidate screening uses later openings from the same development partition. The journals retain the opening, every move, depth, node count, elapsed time, winner, and WASM hash. Each report gives the score as wins plus half the draws divided by games.

The fixed-work match script replaces the WASM clock for candidates. The first screen allowed approximately 32,000, 64,000, and 128,000 visits per move. The larger screen allowed approximately 160,000, 320,000, and 640,000 visits. The historical benchmark rebuilds `7ec367c7` with a node limit. It uses median visited nodes within eight-ply buckets from the previous full-budget historical traces. The median ignores shortcuts and moves that used less than 90% of the time budget. Later empty buckets inherit the previous median. Historical N5 uses the same internal profile as historical N4, with twice the recorded N4 work. The exact counts and trace hashes are in the journal headers. Each game creates fresh engine instances and keeps their tables across its moves. Fixed screening ran outside CPUs 4 and 5.

The timed runner passes the full UI budgets to the candidate and the published historical WASM, whose SHA-256 is `642fb1073da444ed39320fd6f7c06f5a94e7af08a374ded5d6b1a57708a53f22`. It runs serially on CPU 4 under the arena's shared machine lock. It measures the direct WASM call. Worker overhead and the slow-device throughput test belong to the separate integration verification.

The tactical screen uses the development corpus at `artifacts/atari-go-2027/corpus/dev/items.jsonl`. V5 and the incoming candidate each scored 40/40 on quiet safety, the four-ply atari chain, double threats, and ladders. Both reached 160/160 at the full UI budgets, with the nominal visit limits, and with one quarter of those limits. Rust passed 14 tests covering the existing safety and fifth-ply cases, deadline fallback, and a new seventh-ply atari chain. The historical node-limited benchmark scored 37/40 on the atari chain and 40/40 on the other three motifs. The largest observed gain against this benchmark was 7.5 percentage points. Promotion remains contingent on the sealed gates.

## Results at the full UI budgets

| Level | Published historical WASM | Previous level | Candidate max direct time |
| --- | ---: | ---: | ---: |
| N3 | 6 / 8 | 12 / 12 | 37.6 ms |
| N4 | 6 / 8 | 9 / 12 | 278.7 ms |
| N5 | 6 / 8 | 8 / 12 | 1,679.6 ms |

Each historical comparison used four opening pairs starting at index 28. Each adjacent comparison used six pairs starting at index 32. The maximum times include appearances on either side of the six comparisons. All 60 games passed referee replay and the direct WASM deadline check. These small samples support proceeding to a pilot. The broader fixed-work N5 results below show why the adjacent strength claim still needs testing.

## Fixed-work results for V5

| Level | Published historical policy | Incoming candidate | Previous level |
| --- | ---: | ---: | ---: |
| N3 | 12 / 16 | 25 / 32 | 31 / 32 |
| N4 | 10 / 12 | 26 / 32 | 42 / 56 |
| N5 | 11 / 12 | 21 / 32 | 73 / 120 |

The N3–N2 score is 96.9%, above the plan's 85% point for reexamining the difficulty jump. On 32 more opening pairs with the smaller 32,000, 64,000, and 128,000 visit limits, V5 scored 58/64 for N3 over N2, 37/64 for N4 over N3, and 32/64 for N5 over N4. The original N5 sample scored 37/56. The next 32 pairs scored 36/64 with the same larger visit limits. The combined 73/120 is 60.8%, short of the 65% development target. The smaller visit limits probe search capacity. The plan's throughput-calibrated slow-device check remains a separate requirement. See the [match report](results.json) and [move journals](matches.tar.gz) for opening indices, work limits, and outcomes.

## Variants

V1 tested a single interior branch width and maximum depths 4, 5, and 7. V2 widened the search and tested maximum depths 5, 6, and 8. V3 changed the group evaluation to reward uncontested liberties and penalize the weakest group. It lost to V2 at all three levels in direct screening. V4 restored the V2 evaluation, added principal variation search, and let N4 and N5 search deeper within smaller widths. V5 added N5's seven-ply consecutive atari search and the five-ply consecutive atari defense filter. V5 left N3 and N4's V4 parameters in place. V6 explored a narrower, deeper N5 search. V6 scored 36/56 against N4 and 11/24 against V5 N5. V5 scored 37/56 against N4 on those openings and was selected.

## Reproduction

Run from the repository root with Node 24, cargo, and wasm-bindgen installed. Build the candidate in the ignored scratch directory.

```bash
cal=artifacts/atari-go-2027/calibration/advanced
scratch=.tmp/atari-advanced
mkdir -p "$scratch"
CARGO_TARGET_DIR="$PWD/$scratch/target-candidate" \
  cargo build --manifest-path wasm/atari_go_ai/Cargo.toml --release --locked \
  --target wasm32-unknown-unknown
wasm-bindgen "$scratch/target-candidate/wasm32-unknown-unknown/release/atari_go_ai.wasm" \
  --out-dir "$scratch/candidate-pkg" --target web --omit-default-module-path
```

Build the historical node-limited benchmark from the frozen source. Keep the prior historical traces under `/tmp/crjm-atari-dec/development-d2` and the frozen production bundle under `/tmp/crjm-atari-dec/baseline`. The chosen fixed-work reference has SHA-256 `af309b31f57da42a1c815ee1b7f640138cea0537fe1d7b4e73a3404acaf7d290`.

```bash
mkdir -p "$scratch/historical-source"
git archive 7ec367c7 wasm/atari_go_ai | tar -x --strip-components=2 -C "$scratch/historical-source"
patch -d "$scratch/historical-source" -p1 < "$cal/historical-node-limit.patch"
CARGO_TARGET_DIR="$PWD/$scratch/target-historical" \
  cargo build --manifest-path "$scratch/historical-source/Cargo.toml" --release --locked \
  --target wasm32-unknown-unknown
wasm-bindgen "$scratch/target-historical/wasm32-unknown-unknown/release/atari_go_ai.wasm" \
  --out-dir "$scratch/historical-pkg" --target web --omit-default-module-path
taskset -c 0 node "$cal/matches.mjs" fixed-full "$scratch/candidate-pkg" 3 historical 3 \
  28 8 "$scratch/recheck-fixed-3.jsonl"
flock -w 900 "/tmp/crjm-atari-go-arena-$(id -u).lock" taskset -c 4 \
  node "$cal/matches.mjs" timed "$scratch/candidate-pkg" 3 historical 3 \
  28 4 "$scratch/recheck-timed-3.jsonl"
python3 "$cal/summarize.py" "$scratch"/recheck-*.jsonl
```

Use the development corpus for repeatable tactical comparisons. The commands below use the incoming candidate package frozen at the start of this work.

```bash
for motif in quiet-safety atari-chain double-threat ladder; do
  jq -c --arg motif "$motif" 'select(.motif==$motif) | .index=(.id|split("-")|last|tonumber)' \
    artifacts/atari-go-2027/corpus/dev/items.jsonl > "$scratch/dev-$motif.jsonl"
done
taskset -c 3 node "$cal/check-motifs.mjs" slow-work "$scratch/candidate-pkg" \
  "$scratch/reference/pkg" "$scratch"/dev-*.jsonl
taskset -c 3 node "$cal/check-parity.mjs" "$scratch/candidate-pkg" "$scratch/reference/pkg" \
  /tmp/crjm-atari-dec/development-d2/historical-{2,3,4}.jsonl
```
