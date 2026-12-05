# crjm — instruções de projeto

Gate antes de commit: `bun run verify` (suite, smoke de sala de aula, learner-core,
build com os 5 WASM, typecheck). Regras mecânicas vivem em testes
(`scripts/repo-invariants.test.ts`, `scripts/benchmark-gate.ts`,
`src/ai-core/v1-contract.ts`); se um falhar, corrige o código, não acrescentes prosa.
