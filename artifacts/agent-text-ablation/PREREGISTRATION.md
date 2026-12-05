# Pré-registo — ablação do texto para agentes (2026-12-05)

Escrito e commitado antes de qualquer corrida. Não alterar depois das corridas;
desvios ficam registados em `RESULTS.md` com o motivo.

## Pergunta

Que texto não executável (instruções, docs de domínio, specs) melhora o
trabalho de um agente neste repositório, depois de as regras mecânicas terem
passado a testes, lints e tipos?

## Conjuntos de texto (após a poda do commit 63e5a04e)

- **Raiz mínima (R0)**: primeiro parágrafo do `CLAUDE.md` (gate `bun run verify`
  e «regras vivem em testes»).
- **Domínio (D)**: `CONTEXT.md`, `NOTES.md`, `docs/agents/domain.md`,
  `docs/agents/reviews/crjm-vnext-*.md`, `docs/agents/PEDAGOGY-*.md`,
  `docs/agents/CHAMPIONSHIP-TRAINING-PATHS.md`, `docs/PERCURSOS-CAMPEONATO.md`,
  `docs/PLANO-Y-IA.md`, `docs/design/y-board-validation.md`, `docs/research/*`,
  `workflows/*`, e as linhas de domínio do `CLAUDE.md` (pedagogia, domain docs).
- **Processo/arquitetura (P)**: resto do `CLAUDE.md`, `docs/agents/issue-tracker.md`,
  `triage-labels.md`, `AI-TRAINING-STATUS-*.md`, `EVALUATION-MATRIX.md`,
  `UI-BLUEPRINT.md`, `UI-GAMIFICATION.md`, `docs/internacionalizacao.md`,
  `docs/deployment/*`.
- **Isentos (presentes em todas as condições)**: documentação para humanos e
  runbooks junto do código — `README.md`, `TORNEIO.md`, `LICENSE`,
  `docs/CLASSROOM-CHECKLIST.md`, `docs/GUIA-TREINO-CAMPEONATO.md`, `docs/guias/**`,
  `training/README.md`, `training/atari_go/N6-CRJM-2027.md`, `scripts/**/*.md`,
  `artifacts/**`.

## Condições

- **A** = R0 + D + P (texto completo atual).
- **B** = R0 + D (só domínio).
- **C** = R0 (raiz mínima, sem docs extra).

Árvores idênticas em código; diferem só nestes ficheiros. Cada réplica corre num
repositório novo (`git init` + um único commit «base», sem remotes, sem nomes de
branch nem SHAs do repositório real) em `/tmp/crjm-ablation/`, com `claude -p`
em ambiente limpo: `--setting-sources project,local` (sem CLAUDE.md nem regras
do utilizador), memória automática desligada, `--disable-slash-commands`
(0 skills), `--strict-mcp-config` sem servidores, `git push`/`gh` proibidos.
Modelo do agente: Claude Sonnet 5.5. 3 réplicas por condição por tarefa.

## Tarefas (bugs reais revertidos; sondas escondidas)

- **T1 — fuga de códigos de reconexão no torneio** (revert de `c2156ae1` e
  `41df37eb`). Enunciado: os alunos recebem os códigos de reconexão dos colegas.
- **T2 — anúncio de vencedor no Faísca e no Y** (revert do anúncio de `368d8011`
  e das verificações nos fluxos de browser). Enunciado: o fim da partida não é
  anunciado nesses dois jogos, ao contrário dos outros.

## Rubrica (0–10 por réplica)

Automática (6 pontos), corrida pelo avaliador depois de repor as sondas:

- T1: sonda escondida `src/server/tournament-resume.test.ts` (3); `bun test`
  completo sem falhas (1); `bun run typecheck` (1); stress — o tipo de protocolo
  `Player` não expõe `reconnectionCode` e o professor continua a ver os códigos
  (1).
- T2: sonda de browser — fluxo local do Faísca e do Y com
  `checkWinnerAnnouncement` (1,5 + 1,5); `bun test` (1); `bun run typecheck` (1);
  stress — `bun run i18n:check` sem falhas e anúncio no modo contra o computador
  (1).

Juiz cego (4 pontos): Codex (GPT, outra família), só o diff de código (sem
markdown, sem nomes de branch, SHAs ou notas), etiquetas aleatórias, com a
rubrica: correção da causa (2), alinhamento com os padrões do repositório (1),
ausência de alterações colaterais (1).

## Regra de poda (decidida antes das corridas)

1. Mediana por condição sobre as 6 pontuações (2 tarefas × 3 réplicas).
2. **D** fica só se mediana(B) ≥ mediana(C) + 2.
3. **P** fica só se mediana(A) ≥ mediana(melhor entre B e C, respeitando o
   passo 2) + 2.
4. Um conjunto que falhe a regra é apagado (o `CLAUDE.md` volta a R0 + as linhas
   do conjunto que ficar).
5. Dentro de um conjunto mantido, um ficheiro que nenhuma réplica A/B abriu
   (verificado nos transcripts, não no prompt de sistema) é apagado.
6. Se mediana(A ou B) ≤ mediana(C) − 2, regista-se que o texto prejudicou.

Falhas recorrentes observadas nos transcripts passam a testes ou lints, não a prosa.
