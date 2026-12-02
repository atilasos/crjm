# N5 Final, primeira avaliação reservada

**A candidatura N5-A1 passou os limiares de força, tática e tempo. A recusa da troca pelo próprio N5 ficou por demonstrar.**
A avaliação usou os lotes, orçamentos e limiares definidos no plano. [Plano de avaliação](../../../docs/PLANO-Y-IA.md)

## Força relativa

| Ensaio | Vitórias do N5 | Primeiro lugar | Segundo lugar | IC 95% | IC 98,34% | Resultado |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| [N4, orçamento normal](n5-n4-normal.json) | 75/100 | 39/50 | 36/50 | 68%–82% | 67%–83% | Passou |
| [N4, orçamento reduzido](n5-n4-reduced.json) | 89/100 | 45/50 | 44/50 | 82%–95% | 80%–97% | Passou |
| [N4, tabuleiro vazio](n5-n4-empty.json) | 42/50 | 21/25 | 21/25 | 72%–94% | 68%–96% | Passou |
| [Referência UCT/RAVE](reference.json) | 62/100 | 28/50 | 34/50 | 53%–71% | 51%–73% | Passou |

Cada lote de prefixos teve 17 pares do canto, 17 do bordo e 16 do interior. Cada par repetiu o prefixo com a ordem dos níveis invertida. Usei 20 000 reamostragens de pares completos para ambos os intervalos. Os duelos predefinidos contra N4 exigiam 60% de vitórias e um limite inferior acima de 50% no IC decisório. A referência exigia maioria e o mesmo limiar para o intervalo. O limite inferior ficou um ponto acima do limiar. Desde o tabuleiro vazio, o N5 precisava de 13 vitórias em cada lugar.

As 50 partidas desde o tabuleiro vazio produziram 48 prefixos canónicos distintos e 40 trocas. O N5 trocou 25/25 vezes quando jogou em segundo. O N4 trocou 15/25 vezes quando jogou em segundo.

A referência foi congelada com 2 000 simulações por decisão e ganhou a qualificação contra o N2 por 100/100, com 50 vitórias em cada lugar. A força observada refere-se aos adversários testados. A equivalência a classificações humanas fica por medir. [Qualificação](../dev-n5-external/qualification.json)

Os pesos ajustados por autopartidas ganharam 30/100 contra a política inicial em pesquisa idêntica. O candidato avaliado usa a política inicial e a variante de pesquisa selecionada em desenvolvimento. [Comparação dos pesos](../dev-n5/weights-summary.json) · [Candidato](../dev-n5/candidate.json)

As 250 partidas entre os níveis terminaram com 0 timeouts e 0 pesquisas interrompidas pelo teto. As 100 partidas contra a referência registaram 0 timeouts e 0 partidas inválidas. A reprodução verificou a legalidade e a conclusão de cada partida, as sementes das decisões e o vencedor por participante. A partida com troca conserva o lugar de cada participante ao mudar a cor.

| Ensaio no i5 | N4 p50 / p95 / máx. (ms) | N5 p50 / p95 / máx. (ms) | Referência p50 / p95 / máx. (ms) |
| --- | ---: | ---: | ---: |
| N4, orçamento normal | 39,2 / 49,3 / 70,8 | 146,0 / 185,9 / 230,6 | |
| N4, orçamento reduzido | 5,3 / 7,7 / 23,2 | 37,2 / 47,3 / 72,0 | |
| N4, tabuleiro vazio | 40,6 / 64,0 / 121,6 | 145,0 / 194,7 / 254,8 | |
| Referência UCT/RAVE | | 149,6 / 187,5 / 312,5 | 18,9 / 29,4 / 49,1 |

Os limites por decisão foram 450 ms no N4 e 800 ms no N5. O critério admitia mais 100 ms no p95 e no máximo. A referência usou um número fixo de simulações em cada decisão.

## Respostas à primeira peça

O ensaio das 93 intersecções usou a semente de desenvolvimento `198731`, a mesma do ensaio do N4. O N5 trocou nas 93 respostas, incluindo 3/3 no canto, 21/21 no bordo e 69/69 no interior. [Ensaio de troca](swap-sweep.json)

Com abertura em `A1` e semente de decisão `144107061`, o N5 trocou. Na partida do par `3871782200`, o N4 respondeu à abertura `I9` com uma colocação em `A9`, com semente de decisão `409553800`. A reprodução verificou o efeito de ambas as jogadas e o participante a seguir.

A varredura usou uma semente por intersecção. O exemplo de colocação documenta a recusa pelo N4. A demonstração da recusa pelo N5 fica para a candidatura seguinte. [Rasto desde o tabuleiro vazio](n5-n4-empty.json)

Após a avaliação, repetimos as 24 aberturas de bordo e canto com 16 sementes por abertura e o orçamento de produção da A1. O N5 escolheu trocar nas 384 decisões e completou todas antes do teto temporal. Para reproduzir no motor A1, correr `flock /tmp/crjm-y-benchmark.lock bun artifacts/y-arena/n5-a1/perimeter-sweep.ts`. [Decisões, sementes e trabalho concluído](perimeter-sweep.json)

## Tática reservada

| Ensaio | Escolhas corretas | Resultado |
| --- | ---: | --- |
| [Arena normal](tactics.json) | 25/25 | Passou |
| [Arena reduzida](tactics-reduced.json) | 25/25 | Passou |
| [Worker real sob quota](mobile-tactics.json) | 25/25 | Passou |
| [Arquivo Boardspace](archive.json) | 3/3 | Passou |

A suite sintética tem cinco posições de vitória imediata, cinco de bloqueio único, cinco de ameaça dupla, cinco de recuperação de ponte e cinco de canto ao lado oposto. [Recibo tático](tactical-receipt.json)

### Táticas nas partidas de arquivo

Os três casos são prefixos das partidas SGF. A tabela mostra a jogada registada e o resultado do oráculo pelas regras públicas. Os lugares identificam o participante que joga nesse estado, mesmo quando houve troca.

| Prova | Partida e número de ações do prefixo | Lugar e participante no SGF | Jogada registada | Jogada comprovada e escolhida pelo N5 |
| --- | --- | --- | --- | --- |
| Bloqueio único | [guest–Dumbot, 11/07/2026](boardspace-sources/YY-guest-Dumbot-2026-07-11-0100.sgf), 50 | Primeiro, guest | `E9` | `A9` |
| Vitória imediata | [guest–Dumbot, 30/01/2025](boardspace-sources/YY-guest-Dumbot-2025-01-30-1154.sgf), 29 | Segundo, Dumbot | `K2` | `K2` |
| Vitória forçada na segunda jogada | [randywu–Dumbot, 10/03/2024](boardspace-sources/YY-randywu-Dumbot-2024-03-10-1117.sgf), 32 | Primeiro, randywu | `L1` | `L1` |

No primeiro caso, cada alternativa a `A9` deixa uma vitória imediata ao adversário. No segundo, `K2` liga os três lados. No terceiro, verifiquei as 61 respostas legais a `L1`. À defesa em `H4` segue-se vitória em `H5`. À defesa em `H5` segue-se vitória em `H4`. [Recibo do arquivo](archive-receipt.json) · [Rasto de decisões](archive-run.json.gz)

A conversão mapeou 93 intersecções por distâncias aos cantos e confirmou as 252 arestas e os lados. Reproduzi também as duas partidas Stieglitz–aardman até ao resultado registado. Aardman venceu no segundo lugar em 36 colocações e no primeiro lugar em 29. [Partida de 36 colocações](boardspace-sources/YY-Stieglitz-aardman-2025-06-05-0338.sgf) · [Partida de 29 colocações](boardspace-sources/YY-aardman-Stieglitz-2025-06-05-0329.sgf)

## Tempo e quota móvel

O Chromium 158.0.8127.88 correu num i5-12600K com viewport de 390 × 844. A quota inicial de 25% de um CPU produziu um abrandamento superior a 8× no microensaio do worker. A calibração ajustou a quota para 38,75%, dentro do intervalo de abrandamento pretendido de 3,5× a 4,5×. Cada linha mede 24 pedidos em posições ativas, oito por fase, incluindo a criação do worker e a ida e volta da mensagem.

| Ensaio no Chromium | Abrandamento | p50 (ms) | p95 (ms) | Máx. (ms) | Interrupções pelo teto de tempo |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Desenvolvimento N4](mobile-n4.json) | 4,28× | 519,3 | 596,2 | 598,7 | 16/24 |
| [Desenvolvimento N5](mobile-n5.json) | 4,42× | 883,0 | 966,7 | 999,6 | 19/24 |
| [Sessão da prova reservada N5](mobile-tactics.json) | 4,45× | 888,0 | 901,8 | 902,8 | 18/24 |

A página continuou a executar o temporizador de responsividade em todos os pedidos acima de 200 ms. O p95 ficou abaixo de 2 s nos três ensaios. A sessão reservada mediu mais 25 pedidos táticos. O worker devolveu 25 ações legais e corretas, com máximo de 187,5 ms e zero pesquisas interrompidas pelo teto nesses 25 pedidos.

| Nível | Limites normais por fase | Limites reduzidos por fase |
| --- | --- | --- |
| N4 | 9 500, 4 300, 3 400 | 445, 704, 1 102 |
| N5 | 11 500, 9 000, 7 200 | 2 332, 2 580, 2 166 |

As fases são abertura, meio e final. As amostras usaram 0–2, 12–24 e 32–46 colocações. Os limites reduzidos são os percentis 10 das observações prévias à abertura dos lotes. Com oito pedidos por fase, o percentil 10 corresponde ao menor valor observado. Na abertura do N5, uma pesquisa que terminou antes do teto fixou esse limite. Nas outras cinco combinações de nível e fase, houve pelo menos uma pesquisa interrompida pelo teto no décimo inferior. O duelo reduzido aplica limites determinísticos aos dois motores no i5. A sessão com quota mede desempenho do worker no Chromium deste computador e aproxima um aparelho mais lento.

## Proveniência e reprodução

O motor candidato vem de `26abe1895f7de4400de71363566d6919ff4959cd`. O congelamento de 2 de dezembro de 2026 às 16:07:13,407 UTC tem SHA-256 `2cdd9cb5196f121507a19b51ce1d4bfc8aac5ab011bce5738df1410972000262`. Verifiquei o selo no diretório privado e comuniquei o hash antes da primeira abertura, às 16:15:56,625 UTC. O mesmo congelamento vincula os dois relatórios de calibração, os limites reduzidos, o motor, o worker, a arena e os seis lotes A1. [Congelamento](freeze.json) · [Cronologia dos recibos](claim-times.json) · [Manifesto da arena](../commitments/n3-ready.json) · [Manifesto externo](../commitments/n5-external-ready.json)

| Artefacto | SHA-256 |
| --- | --- |
| Motor | `9fbdc859eee4cecd6c81c3ec4d90fae79e74d233aa682a93cb8707a48310b5fe` |
| Worker | `82d67dcca60d68489cdf4f671cf7cb8181c8aa315a47810ca920b0b3ca372c06` |
| Arena | `f231737aedafe160eb742ca291125a24d3a3c4ab9456402f10f51de2110919ea` |
| Referência UCT/RAVE | `8e3eb0e1577d16d36bceda1d009f55009e2fe27aaf0570a5455a81399e9edad8` |

O checkout limpo do candidato passou os 709 testes automatizados. O build com WASM passou, os cinco módulos da CI compilaram em WebAssembly e o worker resultante reproduziu o hash congelado. A consulta ao GitHub Actions devolveu zero execuções por push ou pull request para o SHA do candidato durante a avaliação. [Registo local dos testes](candidate-tests.log)

Use Bun 1.3.14 e os ficheiros do candidato. Se precisar de gerar o worker local, execute `bun run build -- --skip-wasm`. Na raiz do repositório, corra a reprodução.

```bash
bash artifacts/y-arena/n5-a1/replay.sh
```

A reprodução liga os recibos A1 aos compromissos públicos, verifica as 350 partidas e as 78 decisões táticas e calcula de novo os intervalos emparelhados. Confere a separação de 178 posições canónicas e 209 sementes nos seis lotes A1. Usa os rastos e a telemetria arquivados para verificar os resultados medidos. Os dois rastos externos comprimidos preservam os bytes originais e os seus hashes. [Receita](replay.sh) · [Verificações](replay-evidence.mjs) · [Saída da reprodução](replay.log) · [Códigos de saída](exit-codes.tsv)
