# Resultados — ablação do texto para agentes (2026-12-05)

Pré-registo: [PREREGISTRATION.md](PREREGISTRATION.md) (commit c0e69257, anterior a qualquer corrida).
Scorecard bruto: `scorecard.json`; auditoria de transcripts: `_audit.json`; diffs: `diffs/`;
juiz: `judge/` (veredictos + chave das etiquetas); harness reprodutível: `harness/`.

## Scorecard (0–10: 6 automáticos + 4 do juiz cego Codex/GPT)

| Condição | T1 (torneio) | T2 (vencedor) | Mediana | Média |
|---|---|---|---|---|
| A — completo (R0 + D + P) | 9, 8, 8 | 10, 10, 10 | **9,5** | 9,17 |
| B — só domínio (R0 + D) | 10, 9, 9 | 10, 10, 10 | **10** | 9,67 |
| C — raiz mínima (R0) | 9, 10, 10 | 10, 10, 6 | **10** | 9,17 |

18/18 réplicas: Sonnet 5.5, `exit 0`, 26–90 s, 2,40 USD no total.

## Regra de poda aplicada

- D: mediana(B) 10 < mediana(C) 10 + 2 → **apagado**.
- P: mediana(A) 9,5 < mediana(C) 10 + 2 → **apagado**.
- Prejuízo (≤ −2): não atingido. A foi o pior no T1 (média 8,3 vs 9,3/9,7): nenhuma réplica A
  retirou `reconnectionCode?` do tipo público `Player` e o juiz deu `patterns=0` a 2/3. Sugestivo,
  abaixo do limiar, n=3.
- Ficheiros nunca abertos: **todos** os ficheiros D e P, em 18/18 réplicas (0 `Read`, 0 `cat`/`sed`
  em docs). `CONTEXT.md`/`NOTES.md` só surgiram como nomes em listagens `ls`.
- O `CLAUDE.md` raiz foi carregado em 18/18 (todas citam `bun run verify`), mas 0/18 o correram.

## Falhas recorrentes → código

| Falha observada | Conversão |
|---|---|
| 6/9 no T1 deixaram o campo de credencial no tipo público | `src/tournament/protocol.typecheck.ts` (falha no `tsc` se voltar) |
| 0/18 correram o e2e; a única regressão real (T2-C-3, «Jogador 2 (Azul) ganhou!») só o e2e apanha | e2e learner-core passa a correr no CI |
| Lint novo dependia de `docs/deployment` existir (falhou em B/C) | `walk()` ignora pastas ausentes |

## Desvios ao pré-registo (todos simétricos entre condições)

1. **Harness T2**: a sonda e2e precisa de `dist/`; a 1.ª avaliação deu 0 a todos, incluindo a
   solução de referência. Repontuado com `bun run build -- --skip-wasm` antes do e2e
   (`regrade.sh`). A referência passa e a base falha no diálogo «Vermelho ganhou!».
2. **Lint frágil**: `bun test` falhava em B/C por `docs/deployment` ausente. Repontuado com o lint
   corrigido. T2-B-1 e T2-C-3 viram essa falha durante o trabalho; nenhuma lhe tocou.
3. **Crédito parcial T2**: em T2-C-3 o diálogo do Y bloqueia o fluxo-base, por isso o parcial do
   Faísca não é mensurável. Com +1,5 a mediana de C mantém-se 10, e o resultado não muda.
4. **Âmbito da poda**: ficam os ativos não-texto de `docs/design` e `docs/research` (regras
   oficiais `.docx`/`.jpg`, screenshots). Ficheiros D/P ligados a partir de documentação humana
   isenta (`README.md`, `TORNEIO.md`, `training/README.md`, transitivamente) passam a isentos:
   `docs/deployment/*`, `docs/design/y-board-validation.md`, `docs/PERCURSOS-CAMPEONATO.md`,
   `docs/agents/AI-TRAINING-STATUS-2026-07-18.md`. A avaliação mediu utilidade para agentes,
   não para o professor. Nenhum destes é referido pelo `CLAUDE.md`.

## Limites

- Tarefas fáceis: 16/18 réplicas ≥ 9, com efeito de teto. Com n=3 só se detetam efeitos
  grandes (+2), e o resultado é «o texto não ganhou o lugar», não «o texto é inútil».
- 0 skills por desenho: `issue-tracker.md`, `triage-labels.md` e `domain.md` configuram skills
  globais (triage, domain-modeling) que esta avaliação não exercitou. Repor, se usadas:
  `git checkout c0e69257 -- docs/agents/issue-tracker.md docs/agents/triage-labels.md docs/agents/domain.md CONTEXT.md`.
