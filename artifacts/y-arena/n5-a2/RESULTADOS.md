# N5 Final, avaliação reservada A2

**A candidatura N5-A2 reprovou no confronto com a referência UCT/RAVE.** O N5 ganhou 54 das 100 partidas. O limite inferior do IC decisório foi 43%, abaixo do limiar de 50%.

O candidato avaliado é o motor do commit `f38689e9196eab21ac473a76f2e46b8f190a9691`. O plano define os critérios de decisão. [Plano de avaliação](../../../docs/PLANO-Y-IA.md)

## Força relativa

| Ensaio | Vitórias do N5 | Primeiro lugar | Segundo lugar | IC 95% | IC 98,34% | Resultado |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| [N4, orçamento normal](n5-n4-normal.json) | 78/100 | 36/50 | 42/50 | 70%–85% | 69%–87% | Passou |
| [N4, orçamento reduzido](n5-n4-reduced.json) | 81/100 | 38/50 | 43/50 | 73%–88% | 71%–90% | Passou |
| [N4, tabuleiro vazio](n5-n4-empty.json) | 40/50 | 19/25 | 21/25 | 68%–90% | 66%–92% | Passou |
| [Referência UCT/RAVE](reference.json) | 54/100 | 27/50 | 27/50 | 45%–63% | 43%–65% | Reprovou |

Cada lote estratificado teve 17 pares do canto, 17 do bordo e 16 do interior. Os dois jogos de cada par usaram o mesmo prefixo de três colocações e a ordem inversa dos participantes. Os IC bilaterais usam 20 000 reamostragens de pares completos com a semente comprometida. O IC de 98,34% corrige as três oportunidades de aceitação.

O ensaio normal e o reduzido exigem pelo menos 60% de vitórias e um limite inferior acima de 50% no IC de 98,34%. Contra a referência, o N5 precisa de maioria e do mesmo limite inferior. No tabuleiro vazio, a decisão exige 13 vitórias em cada lugar.

Desde o tabuleiro vazio, as 50 partidas produziram 47 prefixos canónicos e 30 trocas. O N5 trocou 8/25 vezes quando respondeu à primeira peça. O N4 trocou 22/25 vezes.

As 250 partidas entre níveis tiveram 0 timeouts e 0 decisões interrompidas pelo teto de pesquisa. As 100 partidas contra a referência tiveram 0 timeouts, 0 interrupções pelo teto e 0 partidas inválidas. O replay confirmou ações legais, partidas completas e vencedores por participante.

A referência independente usou 2 000 simulações por decisão. Ganhou 100/100 na qualificação contra o N2. Os pesos ajustados por autopartidas da experiência anterior ganharam 30/100 contra a inicialização com a mesma pesquisa. O A2 usa os pesos iniciais, tal como o A1. [Qualificação](../dev-n5-external/qualification.json) · [Experiência de pesos](../dev-n5/weights-summary.json) · [Desenvolvimento A2](../dev-n5-a2/README.md)

| Ensaio no i5 | N4 p50 / p95 / máx. (ms) | N5 p50 / p95 / máx. (ms) | UCT/RAVE p50 / p95 / máx. (ms) |
| --- | ---: | ---: | ---: |
| Normal | 38,5 / 49,5 / 83,9 | 146,7 / 185,7 / 288,2 | |
| Reduzido | 13,2 / 21,0 / 31,0 | 49,6 / 62,2 / 97,6 | |
| Tabuleiro vazio | 41,3 / 97,1 / 145,0 | 243,6 / 300,9 / 374,8 | |
| Referência | | 144,4 / 179,5 / 290,0 | 18,6 / 26,8 / 51,7 |

Os limites da pesquisa são 450 ms no N4 e 800 ms no N5. O critério no i5 admite mais 100 ms no p95 e no máximo.

## Respostas à primeira peça

Com a semente de desenvolvimento `198731`, o ensaio oficial mediu as 93 aberturas. O N5 escolheu trocar em 43/93 respostas, incluindo 1/3 no canto, 0/21 no bordo e 42/69 no interior. [Rasto das 93 respostas](swap-sweep.json)

| Resposta do N5 | Primeira peça | Semente de decisão | Ação | Trabalho / limite | Simulações |
| --- | --- | ---: | --- | ---: | ---: |
| Aceitou a troca | `M1` | `1058388620` | `swap` | 8 028 / 11 500 | 7 936 |
| Recusou a troca | `A1` | `144107061` | `B8` | 8 028 / 11 500 | 7 936 |

O replay voltou a pedir as duas decisões ao N5 com o relógio de produção de 800 ms e o limite de abertura de 11 500 unidades. Reproduziu as ações e o trabalho sem interrupções. A troca mudou as cores dos participantes e preservou a peça. A colocação manteve as cores e encerrou o direito de troca.

## Tática reservada

| Ensaio | Escolhas corretas | Resultado |
| --- | ---: | --- |
| [Arena normal](tactics.json) | 25/25 | Passou |
| [Arena reduzida](tactics-reduced.json) | 25/25 | Passou |
| [Worker real sob quota](mobile-tactics.json) | 25/25 | Passou |
| [Arquivo Boardspace](archive.json) | 3/3 | Passou |

A suite sintética tem cinco posições de vitória imediata, cinco de bloqueio único, cinco de ameaça dupla, cinco de recuperação de ponte e cinco de canto ao lado oposto. Os três ensaios usam as mesmas posições e sementes comprometidas. [Recibo tático](tactical-receipt.json)

A conversão do Boardspace mapeou 93 intersecções por distâncias aos cantos e confirmou as 252 arestas e os lados. Nas duas partidas Stieglitz–aardman, o replay confirmou as vitórias registadas de Aardman, em 36 colocações no segundo lugar e em 29 no primeiro. As táticas abaixo partem de prefixos legais de partidas completas. [Recibo do arquivo](archive-receipt.json) · [Rasto externo](archive-run.json.gz) · [Fontes e licença](boardspace-sources/SOURCES.md)

| Prova do oráculo | Partida | Ações no prefixo | Lugar | Jogada registada | Jogada do N5 | Ações corretas |
| --- | --- | ---: | --- | --- | --- | --- |
| Bloqueio único | `YY-guest-Dumbot-2025-01-27-1206.sgf` | 45 | Segundo | `A5` | `A5` | `A5` |
| Vitória imediata | `YY-guest-BestBot-2025-03-24-1214.sgf` | 41 | Segundo | `D7` | `D7` | `D7` |
| Vitória forçada na segunda jogada | `YY-guest-Dumbot-2025-01-30-1154.sgf` | 27 | Segundo | `E3` | `K2` | `E3`, `F2`, `K2`, `K3` |

O replay verificou as 66 respostas legais a `K2`. Se a defesa for `E3`, o N5 pode ganhar em `F2`. Se a defesa for `F2`, pode ganhar em `E3`.

O oráculo confirma que o bloqueio é a única ação que evita uma vitória imediata adversária e que a vitória imediata liga os três lados. As jogadas registadas no SGF dão contexto aos casos. O acerto depende das regras públicas e da prova do oráculo.

## Tempo e quota móvel

O Chromium 158.0.8127.88 correu num i5-12600K com viewport de 390 × 844. A quota inicial de 25% de um CPU ficou fora do intervalo de abrandamento pretendido de 3,5× a 4,5×. O microensaio do worker calibrou cada execução. Cada linha mede 24 pedidos ativos, oito por fase, incluindo a criação do worker e a ida e volta da mensagem.

| Ensaio | Quota de um CPU | Abrandamento | p50 / p95 / máx. (ms) | Interrupções pelo teto |
| --- | ---: | ---: | ---: | ---: |
| [Pré-reserva N4](mobile-n4.json) | 38,75% | 4,38× | 568,8 / 594,3 / 594,7 | 16/24 |
| [Pré-reserva N5](mobile-n5.json) | 38,75% | 4,46× | 879,1 / 911,0 / 989,2 | 17/24 |
| [Calibração da sessão tática N5](mobile-tactics.json) | 38,75% | 4,41× | 886,2 / 899,4 / 900,2 | 18/24 |

O p95 dos pedidos de desenvolvimento ficou abaixo de 2 s nas três execuções. O temporizador da página continuou a responder nos pedidos acima de 200 ms. Nas 25 táticas do worker, o máximo foi 187,5 ms e houve 0 interrupções pelo teto.

| Nível | Limites normais | Limites reduzidos |
| --- | --- | --- |
| N4 | 9 500, 4 300, 3 400 | 571, 852, 2 271 |
| N5 | 11 500, 9 000, 7 200 | 3 656, 3 035, 2 435 |

Os valores seguem a ordem abertura, meio e final. As amostras tinham respetivamente 0–2, 12–24 e 32–46 colocações. Em cada fase, com oito amostras, o percentil 10 correspondeu ao menor valor observado. Nos dois níveis, esse valor veio de um pedido interrompido pelo teto em cada fase. Os limites reduzidos foram usados no duelo e na suite tática em arena. [Configuração](reduced-config.json)

## Congelamento e replay

O ficheiro congelado às 2026-12-02T17:01:49.794Z tem SHA-256 `6efaccec6540af3ca4272145edcfc0d381ddfb3cb3f54cede4c93d1cc0fead5b`. O selo privado e os dois relatórios móveis foram verificados antes do commit `d75272944549251f9188149b7d486fdeb85b55c5`. A primeira abertura ocorreu às 2026-12-02T17:10:39.792057+00:00, depois do commit. Os oito marcadores de execução contêm o mesmo SHA-256. [Congelamento](freeze.json) · [Cronologia de abertura](claim-times.json) · [Compromissos internos](../commitments/n3-ready.json) · [Compromissos externos](../commitments/n5-external-ready.json)

| Artefacto | SHA-256 |
| --- | --- |
| Motor | `7fb1da43779234bcbd4bd6db47b5ff2de23d7306280ebe452daa48f245a67643` |
| Worker | `e53326fcc0ad58f8c98c28c39dec368ff01f0b64f5e0c31b5a420b99ad7807ce` |
| Arena | `f231737aedafe160eb742ca291125a24d3a3c4ab9456402f10f51de2110919ea` |
| Referência UCT/RAVE | `8e3eb0e1577d16d36bceda1d009f55009e2fe27aaf0570a5455a81399e9edad8` |

O replay verificou as 350 partidas e 78 decisões táticas, recalculou os intervalos emparelhados e confirmou a separação de 178 posições canónicas e 209 sementes nos seis lotes A2. Conferiu também a disjunção face a 528 posições e 614 sementes dos lotes já medidos de N3, N4 e N5-A1 e a 100 posições e 125 sementes dos duelos de desenvolvimento A2. O lote A3 permaneceu reservado.

Para reproduzir com Bun 1.3.14, usar a revisão da A2 com os cinco SGFs originais incluídos em `boardspace-sources/`. Se os SGFs estiverem noutro diretório, definir `Y_BOARDSPACE_SOURCES`. Para regenerar o worker local, executar `bun run build -- --skip-wasm`.

```bash
flock /tmp/crjm-y-benchmark.lock bash artifacts/y-arena/n5-a2/replay.sh
```

[Receita de replay](replay.sh) · [Saída](replay.log) · [Códigos de saída](exit-codes.tsv) · [Rasto da referência](reference-run.json.gz) · [Rasto do arquivo](archive-run.json.gz)

A suite de regras e motor de Y registou 32 testes aprovados e 0 falhas. [Testes automatizados](candidate-tests.log)
