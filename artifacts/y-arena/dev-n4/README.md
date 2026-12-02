# Calibração de desenvolvimento do N4

O ensaio compara o N4 com o N3 publicado. Cada par conserva o mesmo prefixo e inverte os lugares. O script usa a partição canónica de desenvolvimento e sementes de partida e de pedido inferiores a 2³¹. Na modalidade de tabuleiro vazio, abandona o par logo após as três primeiras colocações se um dos jogos cair na outra partição. O relatório conta esses pares excluídos. O cálculo dos intervalos reamostra pares completos 20 000 vezes.

A confirmação usa 50 pares estratificados e 25 pares desde o tabuleiro vazio. A meta de desenvolvimento é 75% de vitórias em cada modalidade, maioria em cada lugar e limite inferior do IC bilateral de 98,34% acima de 50%. O plano de entrega exige pelo menos 60% no estratificado, além dos ensaios reservados por um avaliador independente.

## Configurações

| Série | Política de abertura | Trabalho por fase | Simulação |
| --- | --- | --- | --- |
| `trial` | Minimax estático do N3 | 3600, 3600, 2600 | Uniforme ou com resposta ao corte de pontes |
| `trial2` | Minimax com simulações | 12000, 8000, 6000 | Uniforme ou com resposta ao corte de pontes |
| `trial3` | Minimax com simulações | 9500, 4300, 3400 | Após prova de ligação virtual, simulação uniforme ou guiada com respostas a cortes e análise de vitórias e bloqueios perto do fim |

Cada relatório JSON contém a impressão digital do motor, as sementes, os resultados por lugar e as latências. O ficheiro JSONL comprimido contém um par por linha, com a sequência de ações, os lugares, as sementes e o trabalho por pedido. O perfil `distance` usa simulações uniformes. O perfil `bridges` preserva pontes durante as simulações e, na terceira série, dá preferência aos pontos que a avaliação do grafo favorece.

## Confirmação

| Modalidade | N4 no primeiro lugar | N4 no segundo lugar | Total | IC de 98,34% | IC de 95% |
| --- | ---: | ---: | ---: | --- | --- |
| Estratificada | 42/50 | 38/50 | 80/100 | 71–89% | 72–87% |
| Tabuleiro vazio | 21/25 | 17/25 | 38/50 | 58–92% | 62–88% |

O candidato usa `bridges`, com 9500, 4300 e 3400 unidades por fase e teto de 450 ms. Cada unidade corresponde a uma sondagem tática, uma avaliação de colocação ou uma simulação concluída. A decisão conserva o último resultado disponível quando o teto interrompe a pesquisa.

Nas 150 partidas de confirmação, o N4 registou p95 de 49,49 ms no estratificado e 97,78 ms desde o tabuleiro vazio. A latência máxima foi 124,84 ms e nenhum pedido atingiu o teto. As 50 partidas desde o tabuleiro vazio passaram por 32 prefixos canónicos e tiveram 29 trocas. O filtro excluiu 53 pares antes de os disputar até ao fim.

O SHA-256 do motor é `789e48a4c5327d88bae102f04193a25808185a3c55bd8d6f4c80faffa7dbab7e`. O N3 reproduziu 142 decisões, incluindo as contagens de trabalho, em comparação direta com o motor da entrega `0ae96221`. O ensaio móvel e a certificação reservada pertencem à etapa de aceitação.

## Reprodução

Na raiz do repositório, reproduza as ações registadas pelas regras públicas e confira o SHA-256 do registo.

```sh
bun artifacts/y-arena/dev-n4/run.ts replay confirm-stratified
bun artifacts/y-arena/dev-n4/run.ts replay confirm-empty
```

Para repetir a medição do candidato com novos ficheiros de saída, use o mesmo bloqueio dos ensaios da arena.

```sh
flock /tmp/crjm-y-benchmark.lock bun artifacts/y-arena/dev-n4/run.ts repeat-stratified bridges stratified 50 n4-dev-confirm-strat-v1
flock /tmp/crjm-y-benchmark.lock bun artifacts/y-arena/dev-n4/run.ts repeat-empty bridges empty 160 n4-dev-confirm-empty-v1 default 25
```
