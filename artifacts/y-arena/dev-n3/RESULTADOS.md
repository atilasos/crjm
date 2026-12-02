# Calibração de desenvolvimento do N3

Os ensaios compararam o N3 com o N2 num Intel Core i5-12600K com Bun 1.3.14. Cada variante jogou 50 pares de aberturas predefinidas e 25 pares desde o tabuleiro vazio. Em cada par, os níveis trocaram de lugar. As aberturas predefinidas têm três colocações e pertencem à partição de desenvolvimento por hash canónico.

| Variante | Vitórias com abertura predefinida | Lugar 1 desde vazio | Lugar 2 desde vazio | p95 com abertura predefinida | p95 desde vazio |
| --- | ---: | ---: | ---: | ---: | ---: |
| `distance` com abertura inicial | 93 de 100 | 22 de 25 | 24 de 25 | 14,20 ms | 14,69 ms |
| `bridges` com abertura inicial | 94 de 100 | 24 de 25 | 25 de 25 | 15,35 ms | 15,10 ms |
| `bridges` com abertura revista | 94 de 100 | 25 de 25 | 23 de 25 | 15,28 ms | 16,31 ms |

A variante selecionada usa pontes intactas com custo de 7, uma colocação livre com custo de 16 e até sete candidatos na pesquisa adversarial. A outra variante dá às pontes custo de 12 e pesquisa até quatro candidatos. Ambas usam os custos de ligação aos três lados e dão peso à reparação de pontes cortadas.

A primeira avaliação de abertura recusava a troca em todas as primeiras peças. A revisão acrescentou a distância média a todos os pontos do grafo e um bónus para a cor que joga a seguir. A pesquisa continua a comparar a melhor resposta de colocação com a troca. O N3 troca após `F4` e coloca após `A1`, com a semente 33. A série selecionada desde vazio teve 40 prefixos canónicos e zero trocas.

O motor selecionado não atingiu o teto de 250 ms nestes ensaios. A decisão mais demorada foi de 42,37 ms. Os máximos observados do trabalho foram 1 135 unidades na abertura, 619 no meio da partida e 419 no final. Os limites normais são 1 850 até duas colocações, 720 de três a 31 e 640 a partir de 32.

Cada ficheiro NDJSON começa com os hashes das fontes e os dados da execução. Os registos das partidas incluem as jogadas, as sementes, a latência e o trabalho por pedido. Os resultados medem a força em desenvolvimento. A certificação depende dos lotes reservados e da medição no worker sob quota móvel.

- [Distância](distance.ndjson)
- [Pontes com abertura inicial](bridges.ndjson)
- [Pontes com abertura revista](bridges-balanced.ndjson)
- [Script de calibração](calibrate.ts)

## Reproduzir os ensaios

A partir da raiz do projeto, use um nome novo para preservar o registo original.

```bash
flock /tmp/crjm-y-benchmark.lock bun artifacts/y-arena/dev-n3/calibrate.ts bridges bridges-repeat
```

Para reproduzir os hashes de fonte registados, aplique `recorded-runner.patch` numa cópia da árvore. Para reproduzir as duas variantes iniciais, aplique também `initial-opening.patch` nessa cópia e use `distance` ou `bridges` como primeiro argumento.
