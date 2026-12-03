# Run the Atari Go promotion study

Run from the repository root with Node 24, Python 3, Docker, `flock`, and a user systemd instance with the cgroup v2 CPU controller. The commands keep the pilot, worker evidence, frozen plan, promotion journals, and reports in one private study directory. Production release remains a separate operation.

## Freeze the reviewed inputs

Place the historical bundle and V5 assets in `~/.local/share/crjm/atari-go-2027`. The CLI verifies their hashes. Provision the reviewed inference containers before preparing the study. Use loopback ports 18100 for historical N6 and 18101 for the candidate. Keep both services off CPU4 and its SMT sibling. Mount the checkpoint read-only from a durable host path and remove its write permissions. The GPU device must be pinned by UUID.

Set `selected_container`, `selected_image`, `selected_checkpoint`, and `selected_hash` to the values from the N6 handoff. Use the complete image ID including `sha256:`. The snapshot command reads health and a fixed set of Docker launch fields. Review the resulting manifests against the selected image, GPU UUID, CPU affinity, checkpoint, and model settings before preparing the study.

```bash
atari_data="$HOME/.local/share/crjm/atari-go-2027"
runner=scripts/atari-go-study/study.mjs
study="$atari_data/study-v5"
install -d -m 700 "$study"
historical_hash=a27901ef01499da222ebe4ef5b4b4323bb5711088e8bcb6a63ac6dc3ce17d651
node "$runner" snapshot-server --role historical --container crjm-atari-go-n6-historical \
  --image sha256:1687cc4594b6874e51bbbab4dcbec01f926af5a911d383d1530fd5e9279ef35e \
  --checkpoint "$atari_data/baseline-7ec367c7/$historical_hash.pt" --checkpoint-sha256 "$historical_hash" \
  > "$study/historical-reviewed.json"
node "$runner" snapshot-server --role candidate --container "$selected_container" \
  --image "$selected_image" --checkpoint "$selected_checkpoint" --checkpoint-sha256 "$selected_hash" \
  > "$study/candidate-reviewed.json"
```

Prepare from the reviewed manifests. Add `--routes /absolute/routes.json` for any historical comparison with a preregistered pedagogical motif. The routes file maps levels to objects such as `{"3":{"route":"pedagogical","motif":"quiet-safety"}}`. Add `--preserve-historical-network` if the selection uses the original checkpoint under that provision. Leave N6 out of `routes.json` in that case. For a reviewed V5 local N6, use `--local-n6-level 6` in place of `--candidate-manifest`.

```bash
node "$runner" prepare --study "$study" \
  --historical-manifest "$study/historical-reviewed.json" --candidate-manifest "$study/candidate-reviewed.json"
node "$runner" verify --study "$study" --services
node "$runner" pilot --study "$study" --match historical-6 --dry-run
```

Keep the study at its original path. Use a fresh directory for a changed candidate or a changed profile. The returned config SHA-256 identifies the inputs for the pilot, including the public commitments.

## Run the pilot

Run one command at a time in a persistent terminal. All timed runs queue on the original arena machine lock. Normal and slow runs share CPU4. Slow runs have a verified quota of 2 ms per 10 ms period. Keep unrelated work off the benchmark core and avoid concurrent GPU workloads during remote tests.

```bash
node "$runner" pilot --study "$study" --match all
node "$runner" pilot --study "$study" --match slow
node "$runner" tactics-pilot --study "$study" --profile normal
node "$runner" tactics-pilot --study "$study" --profile slow
node "$runner" tactics-pilot --study "$study" --profile merge
node "$runner" worker --study "$study" --profile normal
node "$runner" worker --study "$study" --profile slow
node "$runner" worker --study "$study" --profile verify
```

Use a match ID such as `historical-6` or `slow-3` to queue a smaller batch. Repeat a match or tactic command after interruption to continue its journal. The runner verifies the recorded inputs and preserves errors already in the journal. Keep the failed run if any recorded game or tactical decision is invalid. Node launches verify the participating services before and after each job. Local jobs can proceed with the inference services off.

To keep a batch running after closing the terminal, start it as a user service. Follow that service with `journalctl --user -fu crjm-atari-study-v5-worker.service`. A bounded slow scope stops with the user service that supervises it.

```bash
systemd-run --user --unit crjm-atari-study-v5-worker --working-directory "$PWD" -- \
  "$(command -v node)" "$runner" worker --study "$study" --profile slow
```

## Inspect the powered plan

Bind the reviewed replacement tactical aggregate using its published SHA-256. The study keeps this binding alongside the original public pilot commitment. The binding reads public manifests and counts. Keep the private corpora closed through sizing.

```bash
node "$runner" bind-promotion-tactics --study "$study" \
  --public-manifest artifacts/atari-go-2027/corpus/TACTICS-MANIFEST-v2.json \
  --manifest-sha256 "$reviewed_tactics_sha"
node "$runner" size --study "$study"
cat "$study/plan-review.json"
```

Review the SHA-256, estimated match hours, opening pairs, accessibility route, and lower bound on joint power. The estimate covers the match schedule. Allow time for tactical and release checks separately. Sizing and inspection use the public commitments and pilot results. They leave the sealed archives closed. A worker latency, diversity, or slowdown failure blocks sizing.

If the worker could not produce a throughput measurement, obtain review of the retry before running `worker --profile retry`. The command freezes its protocol before collection, preserves the first pair of artifacts, and runs one additional pair. If the retry lacks complete identical work, the predeclared N3 workload supplies a versioned supplement. The plan review records the selected evidence and the replayed pilot journals.

## Run the approved plan

Copy the SHA-256 from the reviewed `plan-review.json` into `approved_sha`. The promotion commands require that hash. The default opening archive is `$atari_data/arena-sealed`. The reviewed tactical commitment specifies the v2 tactical archive. Use `--sealed-openings` or `--sealed-corpus` to supply a relocated archive. Keep archives and journals private. Add `--dry-run` to preview a promotion command without opening its sealed inputs.

```bash
node "$runner" promote --study "$study" --plan-sha256 "$approved_sha" --match all
node "$runner" promote --study "$study" --plan-sha256 "$approved_sha" --match slow
node "$runner" promote --study "$study" --plan-sha256 "$approved_sha" --profile normal
node "$runner" promote --study "$study" --plan-sha256 "$approved_sha" --profile slow
node "$runner" report --study "$study" --plan-sha256 "$approved_sha"
```

The report replays the match journals, revalidates the tactical traces, and checks the worker throughput evidence from sizing. Read `arena-report.json` if the report command returns a failed gate. For an adjacent score above 85%, attach reviewed evidence for the transition. Supply `--transitions /absolute/transitions.json` with the config digest and an absolute evidence file per transition, such as `{"configSha256":"<reviewed digest>","validated":{"adjacent-6":"/absolute/exercise-report.json"}}`. The report records each evidence file's hash. A passing arena report is one release input.

If the held-out result is inconclusive, preserve the journals. Use a fresh study with the improved candidate and a new pilot. Include `--previous-plan /absolute/prior/plan.json --previous-plan-sha256 "$approved_sha" --improvement /absolute/development-evidence.md` at sizing. The data directory records the first approved SHA for each partition and accepts only that plan on subsequent runs. The reserve requires the recorded held-out plan.

## Prepare a second attempt using the reserve

Archive the unsuccessful V5 study before preparing the successor. Retain the approved plan, its SHA-256, config, worker and WASM, raw journals, per-profile tactical traces, and any final or partial reports. Keep the private files at their original paths so the frozen runner can replay the records. The public summary can give the point estimate, paired interval, valid sample size, threshold, and journal digest. Give the completion and gate result for each other confrontation as supported by its available evidence. V5 accessibility failed on 64 pairs. The beginner scored 28/128, or 21.875%, with a paired 95% interval of 14.84% to 28.91%. The threshold was 25%. The journal digest is `6561781bfa76e4bdc2dd41898b586e92c2a51bd763d6083d931f2dc8a0f51309`.

Use the reviewed successor build. Set `candidate_ai` to its `dist/ai/atari-go` directory. Archive the versioned assets and `release.json` under a new hash. The archive commands create no replacement for an existing version. Use the same reviewed inference manifests as V5 for this N1-only correction.

```bash
atari_data="$HOME/.local/share/crjm/atari-go-2027"
prior="$atari_data/study-v5"
second="$atari_data/study-v6"
runner=scripts/atari-go-study/study.mjs
previous_sha=e071512a1e86c833dce21bb8437cea39ff0274a8bb4fd538d48e5f8f4102becf
revision=$(jq -er '.revision | select(test("^[a-f0-9]{64}$"))' "$candidate_ai/release.json")
bundle="$atari_data/candidates/$revision"
test ! -e "$bundle"
staging=$(mktemp -d "$atari_data/candidates/.reserve-XXXXXXXX")
install -d -m 700 "$staging/wasm/pkg" "$second"
install -m 400 "$candidate_ai/release.json" "$candidate_ai/$revision/atari-go.worker.js" "$staging"
install -m 400 "$candidate_ai/$revision/wasm/pkg/atari_go_ai.js" \
  "$candidate_ai/$revision/wasm/pkg/atari_go_ai_bg.wasm" "$staging/wasm/pkg"
mv -T --no-clobber "$staging" "$bundle"
release="$bundle/release.json"
release_sha=$(sha256sum "$release" | cut -d ' ' -f 1)
node scripts/atari-go-study/equivalence.mjs --candidate-release "$release" \
  --candidate-release-sha256 "$release_sha" --out "$second/n2-n5-equivalence.json"
equivalence_sha=$(sha256sum "$second/n2-n5-equivalence.json" | cut -d ' ' -f 1)
node "$runner" prepare --study "$second" \
  --historical-manifest "$prior/historical-reviewed.json" --candidate-manifest "$prior/candidate-reviewed.json" \
  --candidate-release "$release" --candidate-release-sha256 "$release_sha" \
  --previous-plan "$prior/plan.json" --previous-plan-sha256 "$previous_sha" \
  --equivalence "$second/n2-n5-equivalence.json" --equivalence-sha256 "$equivalence_sha" \
  --certificate-cpus 10,11,14,15
node "$runner" verify --study "$second" --services
node "$runner" pilot --study "$second" --match access-candidate --dry-run
node "$runner" tactics-pilot --study "$second" --profile slow --dry-run
```

The equivalence command compares legal choices and search signatures at a deterministic clock on public development positions. It checks the Rust arena and production WASM worker at N2–N5 and the TypeScript fallback at N2–N3. Review the source diff and repeat all formal gates on the reserve. Preparation verifies that both remote N6 manifests match the predecessor, including the checkpoints and inference settings.

The new pilot starts at index 48 of the original public validation order. Normal uses indices 48–71 and slow uses 72–95. The prior study used 0–47. Public development and both sealed opening digests remain the same. Run every match from [Run the pilot](#run-the-pilot), both public tactical profiles, and both worker probes with `study="$second"`. Keep the certified public tactical pilot for the full rerun. The fresh opening pilot supplies the new strength and accessibility estimates. The untouched opening and tactical reserve supply the entire second promotion study.

Choose verifier cores away from CPU4 and its SMT sibling, and away from the inference cores and their siblings. The command above uses 10, 11, 14 and 15 on the study host. It pins the Python interpreter and launcher. The evaluator still verifies every committed certificate. The Python verifier alone runs in another user scope, one process per selected CPU. The evaluator waits for that child in its original CPU4 scope. Slow decisions run at 2 ms per 10 ms throughout. This moves the expensive deterministic proof off the quota used for the timed decisions.

Bind the same reviewed v2 tactical aggregate in the successor. After the new pilot and worker checks finish, size the reserve. Set `improvement_evidence` to the reviewed development report for the N1 correction.

```bash
node "$runner" bind-promotion-tactics --study "$second" \
  --public-manifest artifacts/atari-go-2027/corpus/TACTICS-MANIFEST-v2.json \
  --manifest-sha256 50e2e89119e03692237cef9d86f2c5e0c610844ad6961a4f4e2afb585d4325a7
node "$runner" size --study "$second" --previous-plan "$prior/plan.json" \
  --previous-plan-sha256 "$previous_sha" --improvement "$improvement_evidence"
cat "$second/plan-review.json"
```

The regular accessibility route requires at least 64 paired families and a beginner score of at least 25%. The original design effect is 40% for the beginner. Sizing can increase the sample to meet the joint power target. The regular criterion is the point estimate, and the report also publishes its paired interval. The historical exception applies only when the fresh pilot scores the beginner below 25% against the historical N1. Use the approved successor SHA for every required promotion match and both tactical profiles after reviewing the new plan. The runner records use of the reserve against that single SHA.

## V7 public N1 pilot preregistration

### Opening indices and sample sizes

Indices are zero-based in the original public validation file. Each pair uses one opening and both colors.

| Comparisons | Original indices | Pairs per comparison |
| --- | --- | ---: |
| `access-candidate`, `historical-1`, `access-historical` | 96–191 | 96 |
| All other normal comparisons | 192–215 | 24 |
| All slow comparisons | 224–255 | 32 |

### Public screen and sizing

The public screen requires the beginner to score at least 25% against V7 and V7 to score at least 60% against the historical N1. Report the two paired 95% intervals. The public screen uses the point estimates. The final reserve comparison retains the historical strength condition of at least 60% with the lower 95% bound above 50%, plus the accessibility floor and the other original gates. Replaying all 96 pairs gives the screen finer precision than the former 24-pair sample. The sizing command checks the screen receipt and journal hashes and uses the same observations. It uses the 96-pair historical accessibility reference to determine whether the original exception applies.

The preregistration is `scripts/atari-go-study/v7-pilot.json`, SHA-256 `be0ac995e16e04f33fccc97ff1c067dbb325cd3feba52915cd60fc6b76523880`. Follow **Prepare a second attempt using the reserve** for the separate archived release, equivalence proof, original V5 predecessor, exact model settings and public tactical binding. Use `study-v7` as the new study directory. Add `--pilot-protocol-sha256` with the digest above to `prepare`. Starting the tests requires the reviewed V7 release.

### Development check

After approval of the V7 asset revision, measure the two N1 criteria on development indices 0–111 with four seeds per opening and both colors. The fixed-clock comparison here is development evidence. It leaves the 96 formal validation families and the committed reserve outside the measured sample. This reuses the established comparator and seed derivation.

```bash
calibration=artifacts/atari-go-2027/calibration/n1-v6/duels.mjs
second="$atari_data/study-v7"
v5_pkg="$atari_data/candidates/6b3d0512fb663cdd5be601bf06231664d0115084be5e2ce44449908e35ec25d9/wasm/pkg"
test ! -e "$second/n1-development.json"
taskset -c 2 node "$calibration" "$bundle/wasm/pkg" "$v5_pkg" 0 112 4 "$second/n1-development.json" screen
```

The comparator checks the archived historical hashes in `/tmp/crjm-atari-dec/baseline`, the existing development fixture on the study host.

### Run the V7 screen

```bash
node "$runner" pilot --study "$second" --match access-candidate
node "$runner" pilot --study "$second" --match historical-1
node "$runner" screen-n1 --study "$second"
```

Use the remaining pilot commands and reserve sizing command only after the N1 screen passes. The original `pilot --match all` resumes the two completed N1 journals and collects the 96-pair historical accessibility reference. It runs the other normal comparisons on the 24-pair cohort. The slow command uses the separate 32-pair cohort. Both tactical profiles use the original certified public pilot. The powered reserve plan retains the approved test criteria and the reserve digests.
