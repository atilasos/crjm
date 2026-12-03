# Mineração de partidas: Atari Go 9×9
## Método e validação
Os 17 JSONL da promoção foram reproduzidos desde o tabuleiro vazio, incluindo a abertura prefixada. Implementação independente em `mine.py`: verifica legalidade, alternância, índice e posição antes de cada jogada registada, última jogada, posição final, pedras removidas, vencedor e número de jogadas. Foram reproduzidos **7 050 jogos; 0 discrepâncias**. O restante relatório agrega apenas adjacent-4/5/6 e historical-6 (1 576 partidas, todas terminadas por captura).
Índices de jogada (ply) começam em 0; posição no ply p = depois de p jogadas. Quantis por interpolação linear. Pedras de um grupo podem ocupar várias zonas: a zona é canto se inclui canto, senão borda se inclui primeira linha, senão interior. As categorias são exclusivas. O total de pedras capturadas pode incluir vários grupos. Os resultados completos e distribuições detalhadas estão em `stats.json`.
## Resultados e duração
| Encontro | Jogos | Vitórias motores | Pretas | Brancas | Q1 / mediana / Q3 | ≥60 |
|---|---:|---|---:|---:|---:|---:|
| adjacent-6 | 386 | c6: 268, c5: 118 | 209/386 (54.1%) | 177/386 (45.9%) | 17.0 / 26.0 / 37.75 | 24/386 (6.2%) |
| historical-6 | 258 | c6: 158, h6: 100 | 141/258 (54.7%) | 117/258 (45.3%) | 17.0 / 28.0 / 50.75 | 48/258 (18.6%) |
| adjacent-5 | 434 | c5: 278, c4: 156 | 253/434 (58.3%) | 181/434 (41.7%) | 17.0 / 26.0 / 34.0 | 7/434 (1.6%) |
| adjacent-4 | 498 | c4: 334, c3: 164 | 289/498 (58.0%) | 209/498 (42.0%) | 17.0 / 23.0 / 31.0 | 4/498 (0.8%) |
A proporção de vitórias das pretas descreve estes emparelhamentos; não isola uma vantagem causal da cor nem controla o motor e a abertura.
## Como terminam
A cadeia final conta a captura e recua pelas jogadas sucessivas do vencedor enquanto cada uma deixa algum grupo adversário em atari; pode mudar de grupo e não demonstra uma escada. Duplo atari: ≥2 grupos em atari imediatamente antes da última jogada do derrotado. Sem extensão direta: existe exatamente um desses grupos e jogar na sua única liberdade é ilegal ou deixa o grupo com ≤1 liberdade, sem capturar. Não implica que outras jogadas não possam salvar; essas são examinadas separadamente.
Uma resposta segura é uma jogada legal que captura de imediato ou deixa **nenhum** grupo próprio em atari. «Ignorou resposta segura» requer atari anterior, existência de resposta segura e jogada efetiva insegura; apenas verifica a última resposta. Autoatari refere-se ao grupo que inclui a pedra acabada de colocar. Zugzwang estrito aqui significa que, nessa posição, existe pelo menos uma jogada legal e todas as legais criam autoatari no grupo jogado, sem captura imediata. Estes indicadores podem sobrepor-se.
| Amostra | n | 1 pedra | 2–4 pedras | ≥5 pedras | Canto | Borda sem canto | Interior | Cadeia ≥3 | Duplo | Sem extensão direta | Autoatari final | Ignorou segura | Sem resposta segura | Zugzwang estrito |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| adjacent-6 | 386 | 50/386 (13.0%) | 214/386 (55.4%) | 122/386 (31.6%) | 74/386 (19.2%) | 259/386 (67.1%) | 53/386 (13.7%) | 133/386 (34.5%) | 5/386 (1.3%) | 380/386 (98.4%) | 112/386 (29.0%) | 0/386 (0.0%) | 386/386 (100.0%) | 3/386 (0.8%) |
| historical-6 | 258 | 41/258 (15.9%) | 102/258 (39.5%) | 115/258 (44.6%) | 72/258 (27.9%) | 163/258 (63.2%) | 23/258 (8.9%) | 90/258 (34.9%) | 7/258 (2.7%) | 224/258 (86.8%) | 128/258 (49.6%) | 0/258 (0.0%) | 258/258 (100.0%) | 34/258 (13.2%) |
| adjacent-5 | 434 | 46/434 (10.6%) | 222/434 (51.2%) | 166/434 (38.2%) | 71/434 (16.4%) | 294/434 (67.7%) | 69/434 (15.9%) | 158/434 (36.4%) | 0/434 (0.0%) | 432/434 (99.5%) | 66/434 (15.2%) | 0/434 (0.0%) | 434/434 (100.0%) | 2/434 (0.5%) |
| adjacent-4 | 498 | 43/498 (8.6%) | 316/498 (63.5%) | 139/498 (27.9%) | 84/498 (16.9%) | 346/498 (69.5%) | 68/498 (13.7%) | 215/498 (43.2%) | 2/498 (0.4%) | 496/498 (99.6%) | 70/498 (14.1%) | 0/498 (0.0%) | 498/498 (100.0%) | 0/498 (0.0%) |
| overall | 1576 | 180/1576 (11.4%) | 854/1576 (54.2%) | 542/1576 (34.4%) | 301/1576 (19.1%) | 1062/1576 (67.4%) | 213/1576 (13.5%) | 596/1576 (37.8%) | 14/1576 (0.9%) | 1532/1576 (97.2%) | 376/1576 (23.9%) | 0/1576 (0.0%) | 1576/1576 (100.0%) | 39/1576 (2.5%) |
| c6_defeats_adjacent-6 | 118 | 22/118 (18.6%) | 68/118 (57.6%) | 28/118 (23.7%) | 37/118 (31.4%) | 68/118 (57.6%) | 13/118 (11.0%) | 55/118 (46.6%) | 1/118 (0.8%) | 117/118 (99.2%) | 54/118 (45.8%) | 0/118 (0.0%) | 118/118 (100.0%) | 0/118 (0.0%) |
| c6_defeats_historical-6 | 100 | 11/100 (11.0%) | 40/100 (40.0%) | 49/100 (49.0%) | 29/100 (29.0%) | 66/100 (66.0%) | 5/100 (5.0%) | 42/100 (42.0%) | 2/100 (2.0%) | 88/100 (88.0%) | 48/100 (48.0%) | 0/100 (0.0%) | 100/100 (100.0%) | 12/100 (12.0%) |
| c6_defeats | 218 | 33/218 (15.1%) | 108/218 (49.5%) | 77/218 (35.3%) | 66/218 (30.3%) | 134/218 (61.5%) | 18/218 (8.3%) | 97/218 (44.5%) | 3/218 (1.4%) | 205/218 (94.0%) | 102/218 (46.8%) | 0/218 (0.0%) | 218/218 (100.0%) | 12/218 (5.5%) |
«Sem resposta segura» refere-se apenas à posição imediatamente anterior à última jogada, quando a derrota pode já ser inevitável; não é sinónimo de zugzwang. O teste de extensão ignora capturas a distância, mas o teste de respostas seguras inclui-as. Capturas simultâneas de vários grupos: 4; o tamanho indicado é o total de pedras.
## Derrotas do candidato N6
- adjacent-6: 118 derrotas; N6 pretas 51/118 (43.2%), brancas 67/118 (56.8%); duração Q1/mediana/Q3 14.0/18.0/25.0, ≥60 0/118 (0.0%).
- historical-6: 100 derrotas; N6 pretas 44/100 (44.0%), brancas 56/100 (56.0%); duração Q1/mediana/Q3 17.0/32.5/52.25, ≥60 20/100 (20.0%).
- overall: 218 derrotas; N6 pretas 95/218 (43.6%), brancas 123/218 (56.4%); duração Q1/mediana/Q3 15.0/21.0/34.0, ≥60 20/218 (9.2%).
Predominam capturas de grupos que tocam a primeira linha e falta de extensão direta. Os dados não distinguem automaticamente escadas genuínas de redes, nem demonstram uma corrida ganha por exatamente uma liberdade; não atribuímos esses nomes sem análise de variantes.
## Indicadores de forma
Em cada posição sobrevivente, compara-se cada lado com o adversário; para «mais» e «menos» há uma observação por jogo sem empate, e o numerador é a vitória desse lado. Nos empates contam-se ambos os lados, logo 50% por construção. Liberdades totais são distintas por cor; uma interseção pode ser liberdade de ambas. As partidas terminadas antes da posição são excluídas, criando viés de sobrevivência. O conjunto mistura forças e cores.
| Depois de p jogadas | Grupo mais fraco: mais liberdades | Menos grupos | Mais pedras 1.ª linha | Mais pedras 2.ª linha | Mais liberdades distintas |
|---:|---:|---:|---:|---:|---:|
| 8 | 574/874 (65.7%) | 416/851 (48.9%) | 317/1037 (30.6%) | 687/1104 (62.2%) | 705/1282 (55.0%) |
| 12 | 581/905 (64.2%) | 398/916 (43.4%) | 317/1074 (29.5%) | 699/1124 (62.2%) | 738/1263 (58.4%) |
| 16 | 475/744 (63.8%) | 338/859 (39.3%) | 267/878 (30.4%) | 624/983 (63.5%) | 661/1051 (62.9%) |
| 20 | 358/581 (61.6%) | 269/769 (35.0%) | 251/740 (33.9%) | 496/828 (59.9%) | 568/883 (64.3%) |
| 30 | 183/332 (55.1%) | 169/449 (37.6%) | 184/440 (41.8%) | 271/462 (58.7%) | 313/488 (64.1%) |
O jogador que deu o primeiro atari ganhou em 1137/1576 (72.1%). Entre 2776 jogadas de atari que não integram a cadeia contínua que termina na captura, quem as jogou perdeu em 1966/2776 (70.8%). A unidade é jogada, não partida; a mesma partida contribui várias vezes, e atari não terminal não equivale a erro: pode forçar uma boa resposta.
## Onde jogam N5 e N6 no início
Jogadas registadas nos índices 4–12 inclusive, depois das aberturas predefinidas. Relação com pedras adversárias: prioridade contacto ortogonal, diagonal, salto ortogonal de uma casa, mais longe. As percentagens usam jogadas, não partidas; o resultado é conhecido apenas a posteriori.
| Motor / resultado | n jogadas | 1.ª | 2.ª | 3.ª | 4.ª | 5.ª | Contacto | Diagonal | Salto | Mais longe |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| c5_all | 2014 | 19.5% | 37.5% | 24.1% | 16.4% | 2.4% | 63.5% | 29.0% | 2.5% | 5.0% |
| c5_winner | 968 | 16.6% | 45.6% | 23.2% | 12.6% | 2.0% | 70.7% | 25.0% | 1.7% | 2.7% |
| c5_loser | 1046 | 22.2% | 30.0% | 25.0% | 20.0% | 2.9% | 56.9% | 32.8% | 3.3% | 7.1% |
| c6_all | 1590 | 21.8% | 41.9% | 26.7% | 8.4% | 1.3% | 63.4% | 27.5% | 2.6% | 6.4% |
| c6_winner | 1132 | 15.4% | 44.1% | 29.9% | 9.2% | 1.4% | 67.6% | 23.1% | 2.6% | 6.8% |
| c6_loser | 458 | 37.6% | 36.5% | 18.8% | 6.3% | 0.9% | 53.1% | 38.6% | 2.8% | 5.5% |
## Exemplos: derrotas de N6
Cada diagrama mostra a posição imediatamente antes do ply indicado; X = pretas, O = brancas. «Sequência» começa nesse ply, com a cor indicada; a lista completa inclui a abertura. Os nomes de ficheiro e chaves identificam a partida de origem. A ausência de resposta segura é verificada apenas antes da penúltima jogada, não no diagrama inicial.
### 1. adjacent-6.jsonl — `5fa7fb82805bcbf447a002e5c71538ab679812f4cacf8b844742abf05fb58972:2` — ply 11, jogam brancas, double_atari, cadeia 3
```
  A B C D E F G H I
9 . . . O X X O . .
8 . . X . O X . . .
7 . . . . . . X . .
6 . . X . . O . . .
5 . O . . . . . . .
4 . . . . . . . . .
3 . . . . . . . . .
2 . . . . . . . . .
1 . . . . . . . . .
```
Posição 81: `000211200001021000000000100001002000020000000000000000000000000000000000000000000` — partida completa: E9, G9, F8, D9, F9, E8, C8, F6, C6, B5, G7, F7, G8, H9, D8, E7, C9
Sequência: F7, G8, H9, D8, E7, C9.
Na última resposta, os grupos em atari ocupavam D9; E8; a captura final remove D9. No momento anterior à última resposta, há 2 grupo(s) do lado derrotado em atari; nenhuma jogada legal elimina todos os ataris nem captura. A continuação mostra a captura efetiva; não prova por si só que todas as alternativas anteriores perdem.
### 2. historical-6.jsonl — `d3ac7954deb3e7a8e2b5a7c74b3465aebef6b2797a1a4346f42af7e0e6522dd1:1` — ply 66, jogam pretas, zugzwang_self_atari_only, cadeia 1
```
  A B C D E F G H I
9 . O X X . . X X .
8 . O O X X X X X X
7 . O O O X . X O X
6 . O O O X X X O O
5 . O . O X X O O .
4 O O . O X X O O .
3 O X O O X X X O O
2 X X X O O X X X O
1 . . X O O O O X X
```
Posição 81: `021100110022111111022210121022211122020211220220211220212211122111221112001222211` — partida completa: E3, E2, H9, C8, I8, D3, F3, D4, F2, D2, F8, D6, F6, D7, E8, H3, H2, G4, F4, G5, G3, H4, E5, H6, I7, I6, D8, D5, G7, H7, H8, I2, G6, F1, H1, I3, F5, C7, B3, B4, I1, H5, C2, C3, B2, A3, A2, A4, C1, D1, C9, B9, D9, B8, E7, G1, G2, E1, E6, B7, E4, B5, G8, B6, G9, C6, I9, A6, F9, A8, C4, C5
Sequência: I9, A6, F9, A8, C4, C5.
Na última resposta, os grupos em atari ocupavam nenhum; a captura final remove C4. No momento anterior à última resposta, há 0 grupo(s) do lado derrotado em atari; nenhuma jogada legal elimina todos os ataris nem captura. A continuação mostra a captura efetiva; não prova por si só que todas as alternativas anteriores perdem. Nessa posição, todas as jogadas legais criam autoatari no grupo jogado, sem captura imediata.
### 3. historical-6.jsonl — `7dcdcd4a3fbc4e2892c5186a77e259c41147b7f2e19a994d01f89ee1728137d5:2` — ply 55, jogam brancas, single_no_direct_escape, cadeia 2
```
  A B C D E F G H I
9 . . . . . X O O .
8 . . . . . . X O .
7 . X X X X X X X .
6 X X X O O X X X X
5 X O O . O O O X O
4 X X O O O O . O O
3 X X X X X X O . .
2 X O X O O O O . .
1 O O O O . . . . .
```
Posição 81: `000001220000000120011111110111221111122022212112222022111111200121222200222200000` — partida completa: A3, B2, B4, A1, A4, C4, A5, C5, A2, B1, C3, D2, C2, C1, D3, E2, B3, D1, E3, F2, C6, D6, C7, E5, F3, G2, F6, F5, G6, G3, D7, E6, E7, G5, H6, B5, B6, D4, H5, H4, F7, E4, A6, F4, G7, I5, I6, I4, B7, H8, G8, G9, F9, H9, H7, E9, F8, I8, I7, F1, I9
Sequência: E9, F8, I8, I7, F1, I9.
Na última resposta, os grupos em atari ocupavam G9, H9, H8, I8; a captura final remove G9, H9, H8, I8. No momento anterior à última resposta, há 1 grupo(s) do lado derrotado em atari; nenhuma jogada legal elimina todos os ataris nem captura. A continuação mostra a captura efetiva; não prova por si só que todas as alternativas anteriores perdem.
### 4. adjacent-6.jsonl — `146637b7d422a7b523d48d9d4dcca55a6616267a370d8e031fe9b278d146899e:2` — ply 3, jogam brancas, single_no_direct_escape, cadeia 2
```
  A B C D E F G H I
9 . . . . . . . . .
8 . . . . . . . . .
7 . . X . . . . . .
6 . . . . . . . . .
5 . . O . . . . . .
4 . . . . . . . . .
3 . . . . . . . . .
2 . . . . . . . . .
1 . . X . . . . . .
```
Posição 81: `000000000000000000001000000000000000002000000000000000000000000000000000001000000` — partida completa: C1, C5, C7, I9, H8, C2, H9, B1, I8
Sequência: I9, H8, C2, H9, B1, I8.
Na última resposta, os grupos em atari ocupavam I9; a captura final remove I9. No momento anterior à última resposta, há 1 grupo(s) do lado derrotado em atari; nenhuma jogada legal elimina todos os ataris nem captura. A continuação mostra a captura efetiva; não prova por si só que todas as alternativas anteriores perdem.
### 5. adjacent-6.jsonl — `52e46e1ba30ad93dafbd4d9183908b7a106cea20a0286480fc4374a7c144904f:2` — ply 3, jogam brancas, single_no_direct_escape, cadeia 3
```
  A B C D E F G H I
9 . . . . . . . . .
8 . O . . . . X . .
7 . . . . . . . . .
6 . . . . . . . . .
5 . . . . . . . . .
4 . . . . . . . . .
3 X . . . . . . . .
2 . . . . . . . . .
1 . . . . . . . . .
```
Posição 81: `000000000020000100000000000000000000000000000000000000100000000000000000000000000` — partida completa: G8, B8, A3, G9, F9, H9, H8, I9, I8
Sequência: G9, F9, H9, H8, I9, I8.
Na última resposta, os grupos em atari ocupavam G9, H9; a captura final remove G9, H9, I9. No momento anterior à última resposta, há 1 grupo(s) do lado derrotado em atari; nenhuma jogada legal elimina todos os ataris nem captura. A continuação mostra a captura efetiva; não prova por si só que todas as alternativas anteriores perdem.
### 6. adjacent-6.jsonl — `7f74e5c4b530d8de5c2ba91fb79e62a5fa5dea419ebc176dd2aa1a097a031860:2` — ply 5, jogam brancas, single_no_direct_escape, cadeia 3
```
  A B C D E F G H I
9 . . . . X O . . .
8 . . . . . . . . .
7 . . . . X X . . .
6 . . . . . . . . .
5 . . . . . O . . .
4 . . . . . . . . .
3 . . . . . . . . .
2 . . . . . . . . .
1 . . . . . . . . .
```
Posição 81: `000012000000000000000011000000000000000002000000000000000000000000000000000000000` — partida completa: E9, F9, F7, F5, E7, H7, G9, F8, G8, E8, D8
Sequência: H7, G9, F8, G8, E8, D8.
Na última resposta, os grupos em atari ocupavam F9, F8; a captura final remove F9, E8, F8. No momento anterior à última resposta, há 1 grupo(s) do lado derrotado em atari; nenhuma jogada legal elimina todos os ataris nem captura. A continuação mostra a captura efetiva; não prova por si só que todas as alternativas anteriores perdem.
### 7. adjacent-6.jsonl — `87b4904e5adbdc715cf2f4e11499ac1bc7ba306f21ed9d6a38f6d06f5e5d702b:2` — ply 11, jogam brancas, single_no_direct_escape, cadeia 2
```
  A B C D E F G H I
9 . . . . . X . O O
8 . . X . O X . . .
7 . . . O X O . . .
6 . . . . . . X . .
5 . . . . X . . . .
4 . . . . . . . . .
3 . . . . . . . . .
2 . . . . . . . . .
1 . . . . . . . . .
```
Posição 81: `000001022001021000000212000000000100000010000000000000000000000000000000000000000` — partida completa: F8, F7, F9, D7, E7, H9, C8, I9, G6, E8, E5, H5, E6, D8, G7, C7, F6
Sequência: H5, E6, D8, G7, C7, F6.
Na última resposta, os grupos em atari ocupavam F7; a captura final remove F7. No momento anterior à última resposta, há 1 grupo(s) do lado derrotado em atari; nenhuma jogada legal elimina todos os ataris nem captura. A continuação mostra a captura efetiva; não prova por si só que todas as alternativas anteriores perdem.
### 8. adjacent-6.jsonl — `b7e96af947ca2f617fb330dd98bca3aa6905453d7489d2075115d6b14ed3df5a:1` — ply 4, jogam pretas, single_no_direct_escape, cadeia 2
```
  A B C D E F G H I
9 . . . . . . . . X
8 . . . . . . . . .
7 . . . . . . . . .
6 . . . . . . . . .
5 . . . . . . . . .
4 . . . X . . . . O
3 . . . . . . . . .
2 . . . . . . . . .
1 . . . . . O . . .
```
Posição 81: `000000001000000000000000000000000000000000000000100002000000000000000000000002000` — partida completa: I9, F1, D4, I4, A2, H8, F2, H9, G1, I8
Sequência: A2, H8, F2, H9, G1, I8.
Na última resposta, os grupos em atari ocupavam I9; a captura final remove I9. No momento anterior à última resposta, há 1 grupo(s) do lado derrotado em atari; nenhuma jogada legal elimina todos os ataris nem captura. A continuação mostra a captura efetiva; não prova por si só que todas as alternativas anteriores perdem.
### 9. adjacent-6.jsonl — `b18bc9a9ad18e9ce25903692f3ca382d7c2a7ed708ed738194375a6f51d295ee:2` — ply 5, jogam brancas, single_no_direct_escape, cadeia 3
```
  A B C D E F G H I
9 . . . . . . O . .
8 . . . . . . . . .
7 . . . . . . . . .
6 . . . . . . . . .
5 . . . . . X . . .
4 . . . . . . . . .
3 . . . . . . . . .
2 . . . . . . . . .
1 X . . . . X . . O
```
Posição 81: `000000200000000000000000000000000000000001000000000000000000000000000000100001002` — partida completa: F1, G9, A1, I1, F5, H6, I2, H1, H2, B1, G1
Sequência: H6, I2, H1, H2, B1, G1.
Na última resposta, os grupos em atari ocupavam H1, I1; a captura final remove H1, I1. No momento anterior à última resposta, há 1 grupo(s) do lado derrotado em atari; nenhuma jogada legal elimina todos os ataris nem captura. A continuação mostra a captura efetiva; não prova por si só que todas as alternativas anteriores perdem.
### 10. adjacent-6.jsonl — `30bd34568ed3b3b446ac92d808d9e653005e5c49eae3eeb98a118d3732a1d62d:2` — ply 5, jogam brancas, single_no_direct_escape, cadeia 4
```
  A B C D E F G H I
9 . . . . . . . . .
8 . . . . . . . . .
7 . . . . . . . . .
6 . . . . . O . . .
5 . . . . . . . . .
4 X . . . . . . . .
3 O X . . . . . . .
2 . . . . X . . . .
1 . . . . . . . . .
```
Posição 81: `000000000000000000000000000000002000000000000100000000210000000000010000000000000` — partida completa: E2, A3, A4, F6, B3, C2, G9, A2, B2, B1, A1
Sequência: C2, G9, A2, B2, B1, A1.
Na última resposta, os grupos em atari ocupavam A3, A2; a captura final remove A3, A2. No momento anterior à última resposta, há 1 grupo(s) do lado derrotado em atari; nenhuma jogada legal elimina todos os ataris nem captura. A continuação mostra a captura efetiva; não prova por si só que todas as alternativas anteriores perdem.
### 11. adjacent-6.jsonl — `f7c53e7ff65e8f8b66c064de7fe77ea9a017b1398ba27482a2a6164bac2899de:2` — ply 5, jogam brancas, single_no_direct_escape, cadeia 2
```
  A B C D E F G H I
9 . . . . . . . . .
8 . . . . . . . . .
7 . . . . . . . . .
6 . . . . . . . . .
5 . . . . . . . . .
4 . . . . . . . . .
3 . . . . . . . . .
2 . . . . . X . X O
1 . . . . . . . X O
```
Posição 81: `000000000000000000000000000000000000000000000000000000000000000000001012000000012` — partida completa: H1, I1, H2, I2, F2, I3, H4, H3, G3, I4, I5
Sequência: I3, H4, H3, G3, I4, I5.
Na última resposta, os grupos em atari ocupavam H3, I3, I2, I1; a captura final remove I4, H3, I3, I2, I1. No momento anterior à última resposta, há 1 grupo(s) do lado derrotado em atari; nenhuma jogada legal elimina todos os ataris nem captura. A continuação mostra a captura efetiva; não prova por si só que todas as alternativas anteriores perdem.
### 12. adjacent-6.jsonl — `ac9006b78aac897a20b1b9550532bd32baf8d463d27b6b7d6e87b5dadd8af9dc:2` — ply 13, jogam brancas, single_no_direct_escape, cadeia 2
```
  A B C D E F G H I
9 . . . . . . . . .
8 . . . . . . . . .
7 . . O . . O O X .
6 . . . . . . X O .
5 . . . . . . X . X
4 . . . . . . . . X
3 . . . . . . X . .
2 . . . O . . . X .
1 . . . . O . . . .
```
Posição 81: `000000000000000000002002210000000120000000101000000001000000100000200010000020000` — partida completa: I5, E1, H2, F7, G3, H6, I4, D2, G6, G7, G5, C7, H7, H8, I7, I8, I6, H5, H4
Sequência: H8, I7, I8, I6, H5, H4.
Na última resposta, os grupos em atari ocupavam H6; a captura final remove H6, H5. No momento anterior à última resposta, há 1 grupo(s) do lado derrotado em atari; nenhuma jogada legal elimina todos os ataris nem captura. A continuação mostra a captura efetiva; não prova por si só que todas as alternativas anteriores perdem.
## Rules of thumb supported by the data
- Vigia todos os grupos: ter mais liberdades no grupo mais fraco ao fim de 20 jogadas acompanhou vitória em 358/581 (61.6%).
- Atenção às pedras na margem: 1363/1576 (86.5%) das capturas atingem um grupo com pedra na primeira linha.
- Considera ataris múltiplos e capturas imediatas antes de responder: duplo atari ocorreu em 14/1576 (0.9%) finais; é raro neste conjunto, não uma estimativa geral.
- Evita interpretar qualquer atari como bom: 1966/2776 (70.8%) dos ataris fora da cadeia terminal foram feitos pelo futuro derrotado, contados por jogada.
## Caveats
Motores contra motores, aberturas prefixadas e repetidas, forças diferentes e possíveis correlações entre jogos não representam diretamente humanos. São associações descritivas, não causalidade ou prova de vantagem estratégica. A posição crítica escolhida é ilustrativa; nenhuma pesquisa exaustiva de variantes é efetuada antes dela. A classificação de linhas e relações usa prioridades explícitas; não equivale a análise tática profunda. Resultados não controlam cor, abertura, motor ou dependência entre jogadas; n de jogadas não é n de partidas independentes.
