# Desenvolvimento do N5 de Y

As partidas usaram o grafo oficial de 93 pontos e as regras do portal. Cada
confronto partiu de prefixos legais de três colocações, com as duas configurações
a jogar nos dois lugares e a receber as mesmas sementes. O ensaio de tabuleiro
vazio descartou o par se uma das partidas chegasse à terceira colocação na
metade canónica reservada. Os relatórios guardam as ações, as sementes e o
trabalho concluído.

## Treino da política

O gerador recolheu a distribuição de visitas na raiz da pesquisa em 120
autopartidas de treino e 36 de validação. Recolheu 4 799 posições no treino e
1 473 na validação. Os jogos de treino terminaram com 66 vitórias do primeiro
participante e 54 do segundo. Nos jogos de validação houve 18 vitórias para cada
lugar.

Os três ensaios da política usam prefixos canónicos e sementes separados. Os
primeiros bytes do SHA-256 do prefixo ficam entre 0 e 63 para treino, 64 e 95 para
validação e 96 e 127 para a comparação entre pesos. O motor gerador recebe
3 200 unidades de trabalho por decisão. Cada alvo é a distribuição de visitas na
raiz, após aplicar a raiz quadrada às contagens e normalizar a soma.

O ajuste usa uma política linear de dez atributos, gradiente por lotes e
regularização para os pesos iniciais. A validação selecionou a época 25. A
entropia cruzada na validação passou de 2,1635 para 1,8499. Os pesos ajustados
ganharam 30 de 100 partidas com a mesma pesquisa e os mesmos limites de
trabalho. O intervalo emparelhado de 95% foi de 21% a 39%. A variante de produção
usa a inicialização manual. Os dois vetores e a curva estão em [weights.json](weights.json).
As partidas com todas as decisões do confronto estão em [weights-games.json.zst](weights-games.json.zst).

## Triagem estratificada contra N4

A triagem usou 18 pares comuns. Os intervalos reamostram pares completos
20 000 vezes com semente fixa.

| Configuração | Vitórias | IC 95% | IC 98,34% |
| --- | ---: | ---: | ---: |
| `initial` | 11 de 36 | 16,7%–44,4% | 13,9%–47,2% |
| `fast` | 21 de 36 | 41,7%–75,0% | 38,9%–77,8% |
| `strong` | 24 de 36 | 50,0%–80,6% | 47,2%–83,3% |
| `deep` | 26 de 36 | 55,6%–86,1% | 52,8%–88,9% |
| `wide` | 29 de 36 | 69,4%–91,7% | 66,7%–94,4% |

`deep` conserva a pesquisa de N4 e dá-lhe mais trabalho. `wide` usa a
política inicial, mais exploração e uma prioridade menor para a avaliação estática.
A pesquisa verifica vitórias e bloqueios ao expandir respostas. Uma prova
concluída pode subir pela árvore quando cobre todas as respostas legais.

## Confirmação de `wide`

| Ensaio | Lugar 1 | Lugar 2 | Total | IC 95% | IC 98,34% |
| --- | ---: | ---: | ---: | ---: | ---: |
| Prefixo de três colocações | 38 de 50 | 33 de 50 | 71 de 100 | 63%–79% | 61%–81% |
| Tabuleiro vazio | 22 de 25 | 22 de 25 | 44 de 50 | 78%–96% | 74%–98% |
| Um terço do trabalho em ambos os níveis | 38 de 50 | 34 de 50 | 72 de 100 | 64%–80% | 62%–82% |

No ensaio normal houve 27 vitórias em 34 partidas que começaram no canto,
24 em 34 no bordo e 20 em 32 no interior. No ensaio reduzido foram 24 em 34,
22 em 34 e 26 em 32, respetivamente. O ensaio de tabuleiro vazio registou 40
prefixos canónicos distintos e 44 trocas. O gerador descartou 84 pares em que
uma terceira colocação espontânea caiu na metade reservada. A taxa de vitória
do ensaio vazio descreve os pares incluídos após esse filtro.

O N5 dispõe de 11 500 unidades de trabalho na abertura, 9 000 no meio e 7 200
no final, com teto de 800 ms. Uma inspeção tática, uma colocação avaliada ou
uma simulação concluída consome uma unidade. A decisão é válida mesmo quando o
teto impede a pesquisa de começar. No i5-12600K, oito decisões por fase
tiveram máximos de 353,3 ms na abertura, 302,5 ms no meio e 192,5 ms no final.
As 24 decisões terminaram dentro do teto. Os estados, as ações e os tempos
constam de [desktop.json](desktop.json). Os parâmetros e os hashes do motor e
do worker congelados constam de [candidate.json](candidate.json).

## Reproduzir o treino

Execute os comandos na raiz do repositório, com Bun e Zstandard. Use o lock
comum para evitar que as autopartidas concorram com medições cronometradas.

```bash
n5_dev_dir=artifacts/y-arena/dev-n5
n5_temp_dir=$(mktemp -d)
flock -s /tmp/crjm-y-benchmark.lock bun "$n5_dev_dir/experiment.ts" \
  --mode selfplay --candidate initial --split train --pairs 120 --teacher-work 3200 \
  --seed y-n5-dev-train-v1 --out "$n5_temp_dir/train.json"
flock -s /tmp/crjm-y-benchmark.lock bun "$n5_dev_dir/experiment.ts" \
  --mode selfplay --candidate initial --split validation --pairs 36 --teacher-work 3200 \
  --seed y-n5-dev-valid-v1 --out "$n5_temp_dir/validation.json"
bun "$n5_dev_dir/fit-policy.ts" --train "$n5_temp_dir/train.json" \
  --validation "$n5_temp_dir/validation.json" --out "$n5_temp_dir/weights.json"
flock -s /tmp/crjm-y-benchmark.lock bun "$n5_dev_dir/experiment.ts" \
  --mode weights --candidate trained --pairs 50 --seed y-n5-dev-weights-v1 \
  --weights "$n5_temp_dir/weights.json" --out "$n5_temp_dir/weights-games.json"
```

Para repetir apenas o ajuste, descomprima os dados já gerados e use os mesmos
argumentos de `fit-policy.ts`.

```bash
zstd -dc "$n5_dev_dir/train.json.zst" > "$n5_temp_dir/train.json"
zstd -dc "$n5_dev_dir/validation.json.zst" > "$n5_temp_dir/validation.json"
```

Para repetir a triagem, execute `experiment.ts` com `--mode match`,
`--pairs 18`, `--seed y-n5-dev-screen-v1` e uma configuração da tabela.
Os ficheiros com o sufixo `-summary.json` incluem os parâmetros completos
e as contagens por lugar e classe da primeira peça.

Para repetir a confirmação de `wide`, use as opções de cada ensaio.

| Ensaio | `--mode` | `--pairs` | `--seed` |
| --- | --- | ---: | --- |
| Prefixo de três colocações | `match` | 50 | `y-n5-dev-confirm-v1` |
| Tabuleiro vazio | `empty` | 25 | `y-n5-dev-empty-v1` |
| Trabalho reduzido | `reduced` | 50 | `y-n5-dev-reduced-v1` |
