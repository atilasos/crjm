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
