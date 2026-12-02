# N3 Tática, primeira candidatura reservada

O N3 venceu 98 das 100 partidas contra o N2 com aberturas predefinidas. Ganhou 49 em cada lugar. O intervalo bilateral de 98,34% por reamostragem dos pares foi de 94% a 100%. Com o orçamento conservador obtido no navegador, venceu 89 de 100 partidas, 45 no primeiro lugar e 44 no segundo, com intervalo de 82% a 95%. Nos dois lotes de referência, N2 venceu N1 em 100 de 100 partidas.

Desde o tabuleiro vazio, o N3 venceu 24 de 25 partidas como primeiro jogador e 25 de 25 como segundo. Num ensaio separado sobre todas as 93 aberturas, com a semente 198731, escolheu trocar em 18 das 69 intersecções interiores e colocar uma peça após as 24 aberturas de bordo ou canto.

Acertou nas 25 posições táticas reservadas, cinco por categoria, no motor com os dois orçamentos e no worker real sob quota. No i5-12600K, com o orçamento normal, o p95 do N3 no duelo reservado foi de 15,36 ms. O Chrome com viewport de 390 × 844 e CPU limitado por cgroup teve p95 de 295,4 ms entre o pedido e a resposta, incluindo o arranque do worker. O microensaio dentro do worker mediu um abrandamento de 4,45 vezes nessa execução. O relatório de desenvolvimento que fixou os limites móveis é separado do ensaio tático reservado.

Os relatórios de duelo contêm os prefixos, sementes, jogadas e latências. A arena verifica o resultado pela lógica pública. Para repetir essa verificação, executar, por exemplo, `bun scripts/y-arena.ts replay --input artifacts/y-arena/n3-a1/n3-n2-normal.json`. O manifesto `freeze.json` identifica o motor, os lotes, o avaliador e os orçamentos congelados antes da primeira medição reservada.

Na cópia local de publicação, o navegador completou uma partida em cada lugar, verificou o resultado no perfil e o SHA-256 do worker versionado. A prova de força compara adversários do portal. A classificação de um jogador humano na final não foi medida.

O recibo público `tactical-receipt.json` contém o lote tático usado e a sua semente. O SHA-256 do ficheiro coincide com o valor de `n3-a1-tactics` em `freeze.json`.

As 24 pesquisas da calibração sob quota terminaram dentro dos 250 ms, com máximo de 197,8 ms de cálculo. Os limites de 92, 282 e 200 unidades representam um ensaio conservador com menos trabalho. A arena reduzida começou após três colocações. A força das aberturas escolhidas pelo próprio motor foi medida com o orçamento normal. Um prefixo surgido espontaneamente no desenvolvimento coincidiu com uma posição de aceitação. As aberturas impostas para calibração e aceitação foram disjuntas.
