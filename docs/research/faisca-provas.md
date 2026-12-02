# Provas de finais de Faísca — issue #46

Este percurso usa apenas Bun e as regras públicas TypeScript. Não carrega a N2,
Python, checkpoints ou a rede. Pode demonstrar resultados com o exemplo oficial
e os replays preservados do piloto #41, independentemente da força do agente.

Na raiz do repositório:

```bash
# A posição após 20 colocações do exemplo oficial tem resultado loss para Azul.
bun scripts/faisca-proof.ts src/games/faisca/proof/fixtures/official.json > /tmp/official-proof.json

# Certificar uma posição intermédia de uma partida completa do piloto.
bun scripts/faisca-proof.ts artifacts/faisca-pilot/issue41-validated-20260918/evaluation/000.json \
  --ply 18 --phase-ms 60000 > /tmp/pilot-proof.json

# Verificação independente, vinculada novamente ao ficheiro original e ao turno.
bun scripts/faisca-proof-verify.ts /tmp/pilot-proof.json \
  --replay artifacts/faisca-pilot/issue41-validated-20260918/evaluation/000.json --ply 18

# Uma pesquisa interrompida por orçamento nunca exporta um certificado parcial.
bun scripts/faisca-proof.ts src/games/faisca/proof/fixtures/official.json --max-states 1

# Enumerar apenas as consequências imediatas, sem afirmar o resultado minimax.
bun scripts/faisca-proof.ts src/games/faisca/proof/fixtures/official.json --consequence
```

O comando principal já verifica cada certificado num **processo separado** antes
de o publicar. O relatório contém os PIDs, hash SHA-256 do ficheiro original,
tempo total, tempo de pesquisa/verificação, estados expandidos, reutilizações,
nós do certificado e transições verificadas. `unknown` termina com código 0;
entrada inválida termina com código 1. O verificador termina com código 1 se
recusar a prova. Aceita um certificado isolado ou o relatório completo e `-`
para stdin. Sem `--replay`, verifica a origem incluída no próprio certificado;
usar `--replay` e `--ply` para conferir uma origem externa pretendida.

## Entrada e origem

`readReplay(input, ply?)` aceita `format_version: 1` com:

- `kind: faisca-replay`, `actions: number[]`, e `final_state` opcional;
- `kind: pilot-selfplay`, `positions` e os estados guardados pelo piloto;
- `kind: pilot-evaluation`, `moves` e os estados guardados pelo árbitro.

A ação usa a codificação do piloto: `(linha * 6 + coluna) * 12 +
(distância - 1) * 4 + direção`, com cima/direita/baixo/esquerda. O fixture oficial
transcreve a sequência de `src/games/faisca/logic.test.ts`, desde f3 até b3.
Um JSONL de autojogo deve ser descomprimido e separado em partidas JSON antes
de ser passado ao comando.

Toda a partida fornecida é reaplicada desde a abertura, mesmo quando `--ply`
seleciona uma posição anterior. Conferem-se ocupação, alvo, seis reservas,
jogador, conjuntos legais e estado terminal declarados, incluindo o sufixo.
`winner` e `z`, quando fornecidos com o vencedor, também são confrontados com o
terminal real. Visitas, políticas, sementes e tempos são metadados, nunca prova.

O certificado conserva todas as ações legais da origem, o turno selecionado e
SHA-256 de `JSON.stringify(actions)`. Este hash identifica o replay semântico;
o hash do ficheiro original no relatório identifica o artefacto exato. Cada
nó declara ocupação, reservas absolutas, jogador, alvo e estado, que o
verificador compara com a reconstrução. As setas já colocadas não afetam as
jogadas futuras e não fazem parte do estado efetivo.

## Pesquisa e limites

`solveReplay` só inicia pesquisa com **até 12 casas vazias**. Por posição, os
tetos são **30 000 ms**, **1 000 000 estados** e **256 MiB de heap do processo**.
`--max-ms`, `--max-states` e `--memory-mib` podem reduzir estes limites; valores
maiores são limitados aos tetos. `--phase-ms` inclui leitura, pesquisa e espera
pelo verificador no orçamento restante da fase. Na API, `phaseRemainingMs`
recebe o tempo que ainda está disponível. Valores inválidos são recusados.

A pesquisa é negamax binário até terminais públicos, com tabela de resultados
**exatos**. A chave contém ocupação, alvo, jogador e as seis reservas relativas
ao jogador a mover. Uma vitória exige um filho cuja derrota esteja provada;
uma derrota exige que todas as ações legais levem a vitórias provadas. O corte
existencial de uma vitória já prova o valor binário completo. Não há entradas
de limites de alpha-beta, avaliação heurística de folhas ou promoção de nós
incompletos a resultados exatos.

Tempo, memória e sinal de interrupção são conferidos durante a expansão e a
exportação. A pesquisa cede ao event loop a cada 128 expansões para permitir
SIGINT/SIGTERM e `AbortSignal`. Os limites são cooperativos: uma operação já
iniciada pode acabar depois do prazo, mas o resultado é descartado na próxima
verificação. O teto de heap é preventivo, não um limite de RAM imposto pelo SO.
Uma morte abrupta do processo pode deixar saída ausente/truncada; essa saída
nunca é um certificado válido. Uma falha/interrupção do verificador também
produz `unknown` no comando principal, sem publicar o certificado.

## Certificado e alcance

`kind: proven-position` contém um grafo acíclico de nós com `outcome: win|loss`,
relativo ao jogador a mover. Um nó `win` tem uma ação para um nó `loss`; um nó
`loss` contém **todas** as ações legais para nós `win`; um terminal `loss` não
tem ações. Só se exportam os nós alcançáveis a partir da raiz. O verificador
reaplica todas as transições, incluindo reservas, verifica cada ocorrência de
um sucessor partilhado e recusa omissões, duplicados, ciclos, referências
inexistentes, estados incompatíveis e conclusões sem fundamento terminal.

`kind: verified-consequence`, `claim: all-legal-successors` enumera, para uma
posição concreta, todas as ações legais imediatas e os seus estados resultantes.
O verificador confere a enumeração completa. Este formato não admite `outcome`:
não afirma quem vence a posição. A API produtora é `enumerateConsequence`.

Uma prova local refere-se apenas ao replay e posição identificados. Não prova
uma família de posições, uma estratégia geral, superioridade sobre a N2 ou o
resultado da abertura. `unknown` não é uma previsão de vitória ou derrota.

## Validação

```bash
bun test src/games/faisca/proof scripts/faisca-proof.test.ts
```

Os testes confrontam os três finais elegíveis do exemplo oficial e todos os
finais elegíveis das 32 partidas do piloto com enumeração exaustiva independente
sem tabela ou poda. Exercitam adulterações, orçamentos, interrupção durante a
expansão e o percurso entre processos.
