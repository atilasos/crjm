# N4 Estratégia, primeira candidatura reservada

**A1 passou os critérios técnicos.** O N4 superou o N3 com os dois orçamentos de pesquisa e nos dois lugares desde o tabuleiro vazio. Acertou nas 25 posições táticas reservadas nos dois perfis da arena e no worker real sob quota. A certificação restante do portal segue o [plano de publicação](../../../docs/PLANO-Y-IA.md).

## Força relativa

| Ensaio | Vitórias do N4 | Primeiro | Segundo | IC 95% | IC 98,34% |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Aberturas predefinidas, normal](n4-n3-normal.json) | 76/100 | 36/50 | 40/50 | 69–83% | 67–85% |
| [Aberturas predefinidas, reduzido](n4-n3-reduced.json) | 77/100 | 42/50 | 35/50 | 69–85% | 67–86% |
| [Tabuleiro vazio, normal](n4-n3-empty.json) | 42/50 | 20/25 | 22/25 | 72–94% | 70–96% |

Cada lote predefinido teve 17 pares do canto, 17 do bordo e 16 do interior. Ambos superaram 60% de vitórias e o limite inferior de 50% no IC decisório. Os intervalos usam 20 000 reamostragens de pares completos. As sementes estão nos relatórios. Desde o tabuleiro vazio, ambos os lugares superaram o mínimo de 13 vitórias. Surgiram 36 prefixos canónicos e 31 trocas em 50 partidas. Quando jogou em segundo, o N4 trocou 25/25 vezes e o N3 6/25.

No [ensaio das 93 primeiras peças](swap-sweep.json), o N4 trocou após 2/3 aberturas de canto, 14/21 de bordo e 69/69 do interior. A semente de desenvolvimento foi `198731`. A partir de `A1`, com a semente de decisão `144107061`, escolheu `swap`. A partir de `A9`, com `1938323989`, recusou a troca e colocou em `A1`. Repeti os dois pedidos de decisão e confirmei os efeitos pela regra pública.

Os adversários destes duelos são os níveis do portal. A equivalência a classificações humanas continua por medir. Os [dois resultados de referência de N2 contra N1](../n3-a1/RESULTADOS.md) mantêm 100 vitórias em 100 partidas cada e foram reproduzidos pela regra pública.

## Tempo e quota móvel

No i5-12600K com Bun 1.3.14, todas as partidas terminaram legalmente, sem timeouts ou interrupções pelo teto de tempo. O orçamento era de 250 ms para o N3 e 450 ms para o N4.

| Ensaio | N3 p50 / p95 / máx. (ms) | N4 p50 / p95 / máx. (ms) |
| --- | ---: | ---: |
| Predefinidas, normal | 9,3 / 18,1 / 35,1 | 39,8 / 49,7 / 93,5 |
| Predefinidas, reduzido | 6,2 / 9,9 / 39,4 | 13,7 / 17,7 / 56,9 |
| Tabuleiro vazio | 9,6 / 18,8 / 30,3 | 40,8 / 94,5 / 169,2 |

O Chromium 158.0.8127.88 correu no mesmo i5, com viewport de 390 × 844 e quota de CPU de 38,75%. Cada execução mediu 24 pedidos em posições ativas, oito por fase, incluindo ida e volta e arranque do worker. O heartbeat confirmou a responsividade em todos os pedidos acima de 200 ms. O p95 exigido era inferior a 2 s.

| Evidência | Abrandamento | p50 / p95 / máx. (ms) | Pedidos de latência interrompidos pelo teto |
| --- | ---: | ---: | ---: |
| [Desenvolvimento N3](mobile-n3.json) | 4,38× | 197,4 / 302,5 / 379,6 | 1/24 |
| [Desenvolvimento N4](mobile-n4.json) | 4,45× | 543,5 / 597,8 / 598,1 | 15/24 |
| [Prova reservada N4](mobile-tactics.json) | 4,45× | 589,9 / 598,1 / 675,3 | 17/24 |

As 25 posições reservadas têm cinco casos de cada categoria. O worker acertou em todas, com máximo de 190,5 ms e zero interrupções pelo teto nesses 25 pedidos. A [arena normal](tactics.json) e a [reduzida](tactics-reduced.json) também passaram com 25/25.

Os limites normais de abertura, meio e final eram `1850/720/640` no N3 e `9500/4300/3400` no N4. Os percentis 10 fixaram `92/286/194` e `1268/974/1820`, respetivamente. No N4, o teto atingiu pelo menos uma posição do décimo inferior em cada fase. No N3, as observações que fixaram o percentil 10 terminaram antes do teto. Uma das 24 pesquisas atingiu o teto. Os limites impostos na arena reduziram o trabalho do N3 face ao observado no navegador em sete das oito posições do meio e sete das oito do final, o que pode favorecer o N4. A prova de força reduzida usa limites fixos no i5 e começa após três colocações. A prova com aberturas próprias usa o orçamento normal. O teste no Chromium mede uma aproximação sob quota, com o worker real, num computador de secretária.

## Proveniência e reprodução

O motor candidato vem de `a20d9bdc`. As primeiras duas calibrações N4 pararam antes de medir o motor, com 4,5720× e 4,6177×, fora do intervalo de 3,5–4,5×. O commit `e27dbd9b` introduziu uma procura de quota por bisseção, conservou o intervalo e o número de posições, e deu origem a duas novas medições. Os hashes do motor e do worker mantiveram-se. O [congelamento](freeze.json) de 2 de dezembro de 2026 às 15:09:55 UTC antecedeu a primeira abertura de lote, às 15:10:40 UTC. O HEAD dos ensaios de arena foi `b79179c6`, que contém o congelamento e os dois relatórios de desenvolvimento.

O [manifesto prévio](../commitments/n3-ready.json) compromete os quatro lotes A1. O [recibo tático](tactical-receipt.json) corresponde ao hash do lote original e inclui a semente de bootstrap. Os relatórios de duelo incorporam os outros três recibos, com prefixos, sementes, decisões e latências.

Execute `bash artifacts/y-arena/n4-a1/replay.sh` na raiz do repositório. O script verifica os compromissos e a separação dos lotes, reaplica as 250 partidas pela regra pública, recalcula os intervalos e verifica os oráculos, as respostas do worker e os exemplos de troca. Os [27 testes de regras e motor](rules-tests.log) passaram. A [saída da reprodução](replay.log) e os [códigos de saída da arena](arena-exit-codes.tsv) ficam com os relatórios.

Para repetir o ensaio de troca, execute `bun scripts/y-arena.ts --mode swap --higher 4 --lower 3 --seed 198731 --out /tmp/y-n4-swap-replay.json` com um caminho de saída ainda livre.

Num ensaio adicional de desenvolvimento após a certificação, apenas o N4 usou o orçamento reduzido. Contra o N3 com orçamento completo, venceu 36 de 50 partidas no primeiro lugar e 38 de 50 no segundo, ou 74% no total (IC emparelhado de 98,34% de 64% a 83%). Para reproduzir as 100 partidas, descomprimir [o registo](../dev-n4/asymmetric.json.gz) e passar o JSON a `bun scripts/y-arena.ts replay --input`.
