# Estado dos motores de IA

Fonte de verdade para números: os artefactos JSON em `artifacts/`. O histórico
das medições está no git (versões anteriores deste ficheiro).

| Jogo | Motor de topo | Última evidência | Em aberto |
|---|---|---|---|
| Atari Go | N6 AlphaZero (servidor, porta 8100) sobre N1–N5 Rust/WASM | N6 46–4 N5, n=50, 0 ilegais | publicar só quando pedido |
| Quelhas | N6 rede az-quelhas (porta 8101); N4/N5 PVS + solver exato de finais | az 39–1 N5; 0 blunders em 67 finais | — |
| Nex | Rust/WASM (TT Zobrist, ID, ordenação 0-1 BFS) | 47/50 vs legado | — |
| Produto | Rust/WASM alpha-beta + ID + TT (N5) | WASM 50–0 TS, n=50 | — |
| Dominório | Rust/WASM + livro | N5 51–9 N4, n=60 | — |
| Gatos & Cães | worker TS negamax + TT | só testes de profundidade/budget | arena novo-vs-baseline antes de portar para WASM |

## Gates de promoção de um motor

Os gates mecânicos estão em código: amostra e seed (`assertVerdictSample`) e
serialização (`runUnderBenchmarkLock`) em `scripts/benchmark-gate.ts`; latência
em `scripts/ai-latency.ts`; contrato de resposta em `src/ai-core/v1-contract.ts`.
O que fica por juízo:

- comparar sempre contra um baseline guardado em `artifacts/`, com o mesmo budget
  (a força muda com o budget: o Produto ficou em 40% a 100 e 500 ms);
- não alegar «jogo perfeito» para lá do que um solver exato demonstra;
- calibrar níveis com dados reais de alunos (piloto P1–P10 ainda por recolher),
  mantendo a recomendação adaptativa explícita e não automática.
