# N5 reserve development screen

Keep V5 as the selected profile. The strongest trial, R3, won 27/40 against V5 N5 at 64,000 and 128,000 visits. Its advantage disappeared at one quarter of those limits. R3 and V5 each scored 24/40 against V5 N4 across the same two standard-work cohorts. At quarter work, R3 gained one game over the matched V5 control. The evidence supports keeping R3's patch for further research and leaving the selected policy in place.

## Candidates

- R1 retains the best root move evaluated so far when the last iteration is interrupted. N5 can also reuse transposition bounds from a deeper search of the same state.
- R2 adds a one-ply reduction for late quiet moves during principal variation search. A reduced probe that improves on alpha must pass the full-depth probe before the engine accepts it.
- R3 adds a three-ply capture proof at the quiet leaves of R1. The proof uses the existing capture and reserve rules. Its visits count toward the same budget as the quiet search.

All three patches apply independently to the Rust crate at `212e6298`. Changes are gated to N5. Each trial agreed with the V5 engine on 2,240 fixed-work decisions from N1 through N4, across the legacy and 2027 rule versions. At both N5 caps used for the tactical check, every trial and V5 solved 279/280 public development positions. Each engine missed one atari-choice position and reached 40/40 in every other motif. R3 passed all 14 Rust tests.

## Match results

Each row uses ten development openings with colors swapped. The scores are wins out of 20 games. The referee recorded a capture in every game. The two cohorts were separate and the caps within each cohort used the same sequences and seeds. Each engine move used a deterministic visit limit. These counts do not measure throughput on classroom hardware.

| Openings | Engine | vs V5 N4 standard | vs V5 N4 quarter | vs V5 N5 standard | vs V5 N5 quarter |
| --- | --- | ---: | ---: | ---: | ---: |
| 48–57 | V5 | 13 | 12 | | |
| 48–57 | R1 | 13 | 13 | 11 | 11 |
| 48–57 | R2 | 13 | 12 | 10 | 10 |
| 48–57 | R3 | 11 | 12 | 14 | 10 |
| 64–73 | V5 | 11 | 10 | | |
| 64–73 | R1 | 12 | 11 | 10 | 9 |
| 64–73 | R3 | 13 | 11 | 13 | 10 |

The first cohort allowed 64,000 visits to N5 and 32,000 to N4 at standard work. The second allowed 128,000 and 64,000. Quarter work divided both engines' caps by four. R2's initial results gave no reason to extend the screen. See the [paired intervals, digests and tactical counts](results.json) and the [match journals](matches.tar.gz).

## Reproduction

Use Node `24.22.1`, Rust `1.97.1`, and wasm-bindgen `0.2.126`. Run from the repository root. Start with the frozen V5 package, whose `atari_go_ai_bg.wasm` has digest `3d0fff851d0d5e855d0eeffdf5baf3855f67c28077efae72730bd22f3a60b628`.

```bash
report=artifacts/atari-go-2027/calibration/n5-reserve
scratch=.tmp/atari-n5-reserve-repro
baseline=.tmp/atari-advanced/v5-pkg
for variant in r1 r2 r3; do
  dir="$scratch/$variant"
  mkdir -p "$dir"
  git archive 212e6298 wasm/atari_go_ai | tar -x --strip-components=2 -C "$dir"
  patch -d "$dir" -p1 < "$report/$variant.patch"
  taskset -c 10 cargo build --manifest-path "$dir/Cargo.toml" --release --locked --target wasm32-unknown-unknown
  taskset -c 10 wasm-bindgen "$dir/target/wasm32-unknown-unknown/release/atari_go_ai.wasm" \
    --out-dir "$dir/pkg" --target web --omit-default-module-path
  taskset -c 10 node "$report/tactics.mjs" "$dir/pkg" "$baseline" > "$scratch/$variant-tactics.json"
done

taskset -c 11 node "$report/matches.mjs" "$scratch/r3/pkg" "$baseline" 5 \
  128000 128000 64 10 "$scratch/r3-n5-expanded.jsonl"
```

The match arguments after the packages are the opponent level, both visit caps, the zero-based start index, the number of opening pairs, and the output path. Use the caps and indices in `results.json` to reproduce the remaining comparisons. Use the V5 package for both engine paths to reproduce the matched N4 control. Run `python3 "$report/summarize.py" "$scratch"` to summarize any complete set of journals and tactical checks.
