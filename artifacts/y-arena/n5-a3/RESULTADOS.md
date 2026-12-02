# N5 Final, avaliação reservada A3

**A candidatura N5-A3 passou todos os critérios da avaliação reservada.** O N5 ganhou 84 das 100 partidas contra a referência UCT/RAVE. O limite inferior do IC decisório foi 75%, acima dos 50% exigidos.

O motor avaliado é o do commit `99e7ecb4`. O congelamento `5d04a258d27309673040152880ee1630506724fb` foi selado antes da primeira abertura. O SHA-256 do congelamento é `61f053543750bd932a4ef6350271f2529aa5a84c6618e951a760bff4d863bc36`. [Plano](../../../docs/PLANO-Y-IA.md) · [Congelamento](freeze.json)

## Força relativa

| Ensaio | Vitórias do N5 | Lugar 1 | Lugar 2 | IC 95% | IC 98,34% | Resultado |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| [Normal](n5-n4-normal.json) | 91/100 | 45/50 | 46/50 | 85%–96% | 83%–97% | Passou |
| [Reduzido](n5-n4-reduced.json) | 84/100 | 44/50 | 40/50 | 76%–91% | 74%–93% | Passou |
| [Tabuleiro vazio](n5-n4-empty.json) | 44/50 | 23/25 | 21/25 | 80%–96% | 78%–98% | Passou |
| [Referência UCT/RAVE](reference.json) | 84/100 | 46/50 | 38/50 | 77%–91% | 75%–92% | Passou |

Cada lote estratificado teve 17 pares do canto, 17 do bordo e 16 do interior. Os dois jogos de cada par partiram do mesmo prefixo de três colocações e inverteram os participantes. Os IC bilaterais usam 20 000 reamostragens de pares completos com a semente comprometida. O IC de 98,34% corrige as três oportunidades de aceitação.

O duelo normal e o reduzido exigem 60% de vitórias e um limite inferior acima de 50% no IC de 98,34%. Contra a referência, o N5 precisa de maioria e do mesmo limite inferior. No tabuleiro vazio, a decisão exige 13 vitórias em cada lugar.

Desde o tabuleiro vazio, as 50 partidas produziram 48 prefixos canónicos e 37 trocas. Como segundo participante, o N5 trocou 12/25 vezes e o N4 trocou 25/25 vezes.

A referência UCT/RAVE usou 2 000 simulações por decisão e ganhou 100/100 na qualificação contra o N2. Os pesos ajustados por autopartidas tinham ganho 30/100 contra a inicialização com pesquisa igual. O A3 conserva os pesos iniciais e altera a pesquisa. [Qualificação](../dev-n5-external/qualification.json) · [Experiência de pesos](../dev-n5/weights-summary.json) · [Desenvolvimento A3](../dev-n5-a3/README.md)

## Tempo no i5

| Ensaio | N4 p50 / p95 / máx. (ms) | N5 p50 / p95 / máx. (ms) | UCT/RAVE p50 / p95 / máx. (ms) |
| --- | ---: | ---: | ---: |
| Normal | 33,3 / 44,3 / 87,8 | 199,4 / 251,3 / 627,0 | |
| Reduzido | 11,1 / 17,1 / 56,5 | 34,1 / 40,6 / 72,7 | |
| Tabuleiro vazio | 41,5 / 98,3 / 170,3 | 199,5 / 256,1 / 600,1 | |
| Referência | | 211,6 / 261,9 / 650,7 | 20,6 / 31,5 / 55,6 |

Os tetos de tempo são 450 ms no N4 e 800 ms no N5. O critério no i5 admite mais 100 ms no p95 e no máximo.

| Partidas | Timeouts | Interrupções pelo relógio | Limites de trabalho atingidos |
| --- | ---: | ---: | ---: |
| 250 contra N4 | 0 | 0 | 10 495 |
| 100 contra UCT/RAVE | 0 | 0 | 1 740 |

## Tática reservada

| Ensaio | Acertos | Máximo (ms) | Interrupções pelo relógio | Resultado |
| --- | ---: | ---: | ---: | --- |
| [Arena normal](tactics.json) | 25/25 | 1,7 | 0 | Passou |
| [Arena reduzida](tactics-reduced.json) | 25/25 | 1,6 | 0 | Passou |
| [Worker sob quota](mobile-tactics.json) | 25/25 | 193,2 | 0 | Passou |
| [Arquivo Boardspace](archive.json) | 3/3 | 1,1 | 0 | Passou |

As 78 decisões táticas tiveram zero timeouts e zero cortes por limite de trabalho. A suite sintética contém cinco vitórias imediatas, cinco bloqueios únicos, cinco ameaças duplas, cinco recuperações de ponte e cinco casos de canto ao lado oposto. Os três ensaios usam as posições e sementes do mesmo compromisso, com abertura registada por perfil. [Recibo tático](tactical-receipt.json)

O replay das duas partidas Stieglitz–aardman reproduziu as vitórias registadas de Aardman, em 36 colocações no segundo lugar e em 29 no primeiro. A conversão provou uma bijeção de 93 intersecções que preserva as 252 arestas e os lados. [Fontes e licença](boardspace-sources/SOURCES.md) · [Recibo](archive-receipt.json) · [Rasto](archive-run.json.gz)

| Prova do oráculo | Partida | Ações no prefixo | Lugar | Jogada registada | Jogada N5 | Ações corretas |
| --- | --- | ---: | ---: | --- | --- | --- |
| Bloqueio único | `YY-guest-Dumbot-2025-01-28-1201.sgf` | 28 | 1 | `K3` | `K3` | `K3` |
| Vitória imediata | `YY-Dumbot-POS314-2024-04-12-1751.sgf` | 35 | 2 | `I9` | `I9` | `I9` |
| Vitória forçada na segunda jogada | `YY-aardman-Stieglitz-2025-06-05-0329.sgf` | 26 | 1 | `C7` | `A9` | `A9` |

Depois de `A9`, a prova conferiu as 66 defesas legais. À defesa `C7`, o N5 pode ganhar em `D9`. À defesa `D9`, pode ganhar em `C7`.

## Respostas à primeira peça

O N5 trocou 43/93 vezes com a semente de desenvolvimento `198731`. Trocou 1/3 no canto, 0/21 no bordo e 42/69 no interior. [Rasto das 93 respostas](swap-sweep.json)

| Resposta | Primeira peça | Semente de decisão | Ação | Trabalho / limite | Simulações |
| --- | --- | ---: | --- | ---: | ---: |
| Aceitou a troca | `M1` | `1058388620` | `swap` | 8 028 / 11 500 | 7 936 |
| Recusou a troca | `A1` | `144107061` | `B8` | 8 028 / 11 500 | 7 936 |

O replay voltou a pedir as duas decisões com o orçamento de produção, reproduziu as ações e o trabalho e verificou a transição da regra de troca. A troca mudou as cores dos participantes e preservou a peça. A colocação manteve as cores e encerrou o direito de troca. As 93 respostas tiveram máximo de 67,4 ms e zero timeouts ou cortes pelo relógio.

Na série das 93 respostas, 10 das 20 classes de aberturas equivalentes por simetria incluíram tanto uma troca como uma colocação. Nos três cantos, o N5 trocou após M1 e colocou após A1 e A9. Nas partidas desde o tabuleiro vazio, perdeu depois de trocar em A1 no par 3204406630. A decisão por simulação pode variar com a semente. Para treinar a abertura, quem treina pode repetir uma posição com as duas cores e comparar que ligações cada jogador consegue construir. [Decisões nas 93 aberturas](swap-sweep.json)

O confronto reservado com a referência UCT/RAVE usou o orçamento normal. Com trabalho reduzido, o confronto de desenvolvimento deu 63 vitórias em 100 e um IC de 98,34% de 51% a 74%. A prova reservada de trabalho reduzido mede a vantagem sobre o N4. [Confirmação de desenvolvimento](../dev-n5-a3/README.md)

A configuração de desenvolvimento permite repor as simulações guiadas e recolher visitas para reproduzir o treino e a comparação dos pesos. Na configuração publicada, as simulações reparam pontes.

## Quota móvel

Corri o worker de produção no Chromium 158.0.8127.88, no i5-12600K, com viewport de 390 × 844. A sessão dedicada do Agent Browser Hub e os processos de Chrome ficaram no mesmo scope. O microensaio do worker partiu de 25% de um CPU e ajustou a quota para 38,75% nas três execuções. Cada medição de desenvolvimento inclui o arranque de um worker por pedido e a ida e volta da mensagem.

| Ensaio | Pedidos de desenvolvimento | Abrandamento | p50 / p95 / máx. (ms) | Teto de tempo | Limite de trabalho |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Pré-reserva N4](mobile-n4.json) | 24 | 4,37× | 577,2 / 592,1 / 593,3 | 16 | 5 |
| [Pré-reserva N5](mobile-n5.json) | 24 | 4,44× | 886,2 / 907,4 / 909,3 | 18 | 0 |
| [Calibração da sessão tática N5](mobile-tactics.json) | 24 | 4,34× | 889,3 / 905,2 / 991,8 | 18 | 0 |

Cada medição usou oito posições legais ativas por fase, com 0–2, 12–24 e 32–46 colocações. As duas calibrações pré-reserva foram novas medições dos estados de desenvolvimento gerados deterministicamente. A sessão do Hub foi encerrada depois dos ensaios móveis. A sessão tática repetiu o microensaio e os 24 pedidos de desenvolvimento sob quota. O p95 ficou abaixo de 2 s nas três execuções e o temporizador da página continuou a responder nos pedidos acima de 200 ms.

| Nível | Limites normais | Limites reduzidos congelados |
| --- | --- | --- |
| N4 | 9 500 / 4 300 / 3 400 | 1 684 / 636 / 1 642 |
| N5 | 11 500 / 22 000 / 18 000 | 7 146 / 3 349 / 1 372 |

As colunas seguem a ordem abertura, meio e final. Com oito amostras por fase, o percentil 10 corresponde ao mínimo observado. Cinco mínimos vieram de pesquisas interrompidas pelo relógio. O mínimo do N5 no final veio de uma pesquisa que terminou abaixo do teto e foi conservado como limite determinístico. Os limites congelados foram usados nos ensaios reduzidos em arena. [Configuração reduzida](reduced-config.json)

## Identificação dos artefactos

| Artefacto | SHA-256 |
| --- | --- |
| Motor | `bd20b5cc1ab3164d389eb798c08addefde96b7bd5fafb5230c5a85fe69ac070d` |
| Worker de produção | `08666e614299ba1c8e301d0f463afcfb3ef9c3222ab38b816869b0698f87cc43` |
| Arena | `f231737aedafe160eb742ca291125a24d3a3c4ab9456402f10f51de2110919ea` |
| Referência UCT/RAVE | `8e3eb0e1577d16d36bceda1d009f55009e2fe27aaf0570a5455a81399e9edad8` |

## Cronologia e reprodução

O selo privado foi escrito antes do commit às 18:18:58 UTC, em 2 de dezembro de 2026. A primeira abertura ocorreu às 18:21:50 UTC. Os oito marcadores de abertura contêm o SHA-256 do mesmo congelamento. [Cronologia de abertura](claim-times.json) · [Compromissos internos](../commitments/n3-ready.json) · [Compromissos externos](../commitments/n5-external-ready.json)

O replay confirmou 350 partidas completas, com zero ações ilegais, partidas inacabadas ou timeouts. Conferiu as 78 decisões táticas, as 93 respostas à primeira peça, os dois IC e as 20 000 amostras emparelhadas de cada confronto. Reproduziu oito decisões da referência com 2 000 simulações, duas por lugar no meio e no final. Repetiu também as 48 decisões móveis pré-reserva com o trabalho medido e recuperou as ações e o número de simulações em todas, incluindo as 34 interrompidas pelo relógio. [Saída do replay](replay.log) · [Rasto da referência](reference-run.json.gz) · [Reprodução móvel](mobile-replay.log)

O replay verificou a disjunção de 178 posições canónicas e 209 sementes nos seis lotes A3. Conferiu a separação face a 706 posições e 823 sementes dos lotes já medidos de N3, N4, N5-A1 e N5-A2, e face a 284 posições e 298 sementes do desenvolvimento A3. Esse confronto inclui as calibrações móveis, a triagem, os duelos de confirmação, a tática e a verificação de preservação.

A suite de regras e motor de Y registou 32 testes aprovados e zero falhas. Os ensaios cronometrados usaram o lock partilhado. As arenas no i5 correram em scopes sem quota. [Testes automatizados](candidate-tests.log) · [Códigos de saída](exit-codes.tsv)

Para reproduzir com Bun 1.3.14, usar o checkout da certificação com o histórico do commit de congelamento. O script lê os quatro SGFs originais necessários em `boardspace-sources/`. [Receita Bash](replay.sh)

```bash
flock -x /tmp/crjm-y-benchmark.lock bash artifacts/y-arena/n5-a3/replay.sh
```
