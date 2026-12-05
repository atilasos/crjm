# crjm — instruções de projeto

Gate antes de commit: `bun run verify` (suite, smoke de sala de aula, learner-core,
build com os 5 WASM, typecheck). Regras mecânicas vivem em testes
(`scripts/repo-invariants.test.ts`, `scripts/benchmark-gate.ts`,
`src/ai-core/v1-contract.ts`); se um falhar, corrige o código, não acrescentes prosa.

## Juízo que os testes não cobrem

- Benchmarks de força: um veredicto compara sempre com um baseline guardado em
  `artifacts/` e com o mesmo budget. Estado dos motores:
  `docs/agents/AI-TRAINING-STATUS-2026-07-18.md`.
- GPU (RTX 5070 Ti) só via Docker `--runtime=nvidia --gpus all`; pipelines em
  `training/`, inferência nas portas 8100 (Atari Go) e 8101 (Quelhas).
  Deploy caseiro: `docs/deployment/servidor-casa-crjmai.md`.
- Desenho pedagógico (Laboratório, percursos, F1–F4): `docs/PERCURSOS-CAMPEONATO.md`.

## Agent skills

- Issue tracker: GitHub Issues em `atilasos/crjm` — [issue-tracker.md](docs/agents/issue-tracker.md).
- Triage labels: as cinco etiquetas padrão — [triage-labels.md](docs/agents/triage-labels.md).
- Domain docs: [domain.md](docs/agents/domain.md) (glossário em `CONTEXT.md`, ADRs).
