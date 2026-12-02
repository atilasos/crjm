# Abertura do N5 A2

Quando o segundo participante troca, fica com a peça azul e o adversário
coloca uma peça vermelha. Se ficar com as vermelhas, pode escolher essa
colocação. A pesquisa estima a probabilidade de as azuis vencerem depois de
cada resposta vermelha. Se a melhor resposta vermelha levar a estimativa
das azuis a 50% ou menos, o motor joga essa resposta. Acima de 50%, troca.

A1 usava a política guiada da árvore também nas simulações da abertura.
Nesse ponto, os atributos de caminho recebem valores zero porque ainda
faltam as avaliações da raiz. A configuração combinava essa política com as
16 respostas mais bem classificadas pela avaliação estática. Nos 72 casos
da triagem, as simulações levaram sempre à troca.

## Triagem

A triagem usou as 24 primeiras colocações do lado de desenvolvimento da
partição canónica e três sementes de desenvolvimento. Todas as variantes
receberam os mesmos casos e o limite normal de 11 500 unidades, sem cortes
por relógio. A coluna «Respostas» indica quantas avançaram da classificação
estática para a primeira ronda de simulações. [Ações, sementes e trabalho da triagem](opening-comparison.json)

| Política da abertura | Respostas | Trocas no canto | Trocas no bordo | Trocas no interior | Total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Guiada A1 | 16 | 9/9 | 9/9 | 54/54 | 72/72 |
| Pontes | 16 | 7/9 | 6/9 | 53/54 | 66/72 |
| Pontes | 32 | 8/9 | 2/9 | 46/54 | 56/72 |
| Pontes | 48 | 3/9 | 1/9 | 32/54 | 36/72 |
| Pontes A2 | 64 | 5/9 | 2/9 | 33/54 | 40/72 |
| Guiada | 92 | 9/9 | 6/9 | 54/54 | 69/72 |
| Pontes | 92 | 0/9 | 0/9 | 6/54 | 6/72 |

O A2 usa a política de pontes já usada pelo N4 para simular a abertura.
Quando se pode trocar, avalia 92 respostas e simula as 64 com menor
pontuação para as azuis. As seis rondas reduzem a lista pela metade. As
duas finalistas recebem 1 056 simulações cada, num total de 7 936
simulações e 8 028 unidades de trabalho. Com 92 candidatas, o limite atual
interrompe a última ronda. Com 16 candidatas, só 16 respostas recebem
simulações. O limiar continua a ser 50%. O resultado estima a força da
primeira peça segundo esta política de simulação. A melhor resposta e a
decisão podem variar com a semente.

Com o tabuleiro vazio, o motor continua a procurar uma primeira peça
equilibrada e a simular três respostas por candidata. A árvore do A1, os
pesos, os limites de trabalho e o teto de 800 ms mantêm-se. A ablação dos
pesos ajustados continua documentada no desenvolvimento do A1. [Ablação do A1](../dev-n5/README.md#treino-da-política)

## Confirmação da abertura

O motor de produção recebeu as 24 posições com seis sementes novas.
Trocou 71 vezes e respondeu 73 vezes. Em cada semente houve pelo menos uma
troca e uma resposta. Trocou em 6/18 cantos, 0/18 bordos e 65/108 interiores.
As 144 decisões foram legais, completaram 8 028 unidades dentro dos 800 ms
e reproduziram a ação ao reaplicar o trabalho registado. [Decisões de confirmação](opening-verification.json)

## Partidas de desenvolvimento

As duas partidas de cada par começaram com o tabuleiro vazio. Os motores
tomaram todas as decisões desde a primeira jogada. O N5 ganhou 20/25 no
primeiro lugar e 23/25 no segundo. Como segundo participante, ganhou 12/13
depois de trocar e 11/12 depois de ficar com as vermelhas. O verificador
independente confirmou as 50 partidas e os respetivos vencedores. [Traços do tabuleiro vazio](empty.json.zst)

O ensaio normal começou em 50 prefixos de três colocações, com 17 de
canto, 17 de bordo e 16 de interior. O N5 ganhou 78/100, com 37/50 no
primeiro lugar e 41/50 no segundo. O intervalo emparelhado de 98,34% foi
de 69% a 87%. O verificador confirmou as 100 partidas. [Traços estratificados](normal.json.zst)

O ensaio reduzido usou os limites já publicados para o A1. O N5 ganhou
77/100, com 41/50 no primeiro lugar e 36/50 no segundo. O intervalo
emparelhado de 98,34% foi de 67% a 86%. O verificador confirmou as 100
partidas. [Traços com trabalho reduzido](reduced.json.zst)

Nenhum nível atingiu o teto de tempo da pesquisa nas 250 partidas. A
decisão mais lenta do N5 levou 276 ms no ensaio vazio, 267 ms no normal e
83 ms no reduzido, arredondados ao milissegundo.

A comparação com a base A1 devolveu as mesmas ações e o mesmo trabalho em
175 decisões. Cobre os níveis 1 a 4 no tabuleiro vazio, após a primeira peça
e em posições de três, 16 e 36 colocações. Cobre o N5 nos três últimos grupos.
[Decisões de preservação](preservation.json)

## Repetir os ensaios

Os traços registam a revisão de base em `gitHead`, pois as partidas correram
com o candidato ainda na árvore de trabalho. Os hashes identificam os
bundles testados. [Impressões digitais](fingerprints.json)

Execute a partir da raiz com Bun e Zstandard. Use o lock comum para
serializar as medições com os restantes ensaios de Y.

```bash
a2_dir=artifacts/y-arena/dev-n5-a2
a2_output=$(mktemp -d)
flock /tmp/crjm-y-benchmark.lock bun "$a2_dir/opening-comparison.ts" > "$a2_output/opening-comparison.json"
flock /tmp/crjm-y-benchmark.lock bun "$a2_dir/opening-verification.ts" > "$a2_output/opening-verification.json"
bash "$a2_dir/run-arenas.sh" "$a2_output"
bun scripts/y-arena.ts fingerprints
```

Para comparar as ações e o trabalho com A1, extraia o código da base
`03282b5f` para uma pasta temporária e execute o mesmo gerador nas duas
versões. O relatório omite a latência para permitir uma comparação byte a byte.

```bash
a1_base=$(mktemp -d)
git archive 03282b5f src scripts/y-arena-data.ts | tar -x -C "$a1_base"
mkdir -p "$a1_base/$a2_dir"
cp "$a2_dir/preservation.ts" "$a1_base/$a2_dir/"
flock /tmp/crjm-y-benchmark.lock bun "$a1_base/$a2_dir/preservation.ts" > "$a2_output/preservation-a1.json"
flock /tmp/crjm-y-benchmark.lock bun "$a2_dir/preservation.ts" > "$a2_output/preservation-a2.json"
cmp "$a2_output/preservation-a1.json" "$a2_output/preservation-a2.json"
```
