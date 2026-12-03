# Corpus táctico Atari Go (crjm-2027): medições do piloto de geração

Validação estrutural/diferencial: **OK**; re-resolução sem Lema R nem atalho h=3: {'ok': 1136}.

Tetos pré-registados: 200 000 nós/posição, 10 000 propostas por motivo e partição. Fases por nº de pedras: abertura 8–11, meio-jogo 12–27, final 28–44; quotas 20%/40%/40%.


## Partição `dev`

| motivo | itens | propostas | aceitação | nós médios | nós máx | interrompidas | tempo (s) | B/W | corner/edge/interior | abertura/meio/final |
|---|---|---|---|---|---|---|---|---|---|---|
| immediate-capture | 40 | 256 | 15.6% | 0 | 0 | 0 | 0.2 | 17/23 | 15/10/15 | 8/16/16 |
| immediate-defense | 40 | 256 | 15.6% | 0 | 0 | 0 | 0.1 | 24/16 | 13/10/17 | 8/16/16 |
| quiet-safety | 40 | 512 | 7.8% | 0 | 0 | 0 | 0.3 | 19/21 | 34/6/0 | 8/16/16 |
| atari-chain | 40 | 1792 | 2.2% | 35 | 73 | 0 | 1.4 | 24/16 | 17/18/5 | 8/16/16 |
| double-threat | 40 | 3584 | 1.1% | 117 | 624 | 0 | 40.0 | 19/21 | 31/6/3 | 8/16/16 |
| ladder | 40 | 512 | 7.8% | 89 | 539 | 0 | 5.2 | 17/23 | 13/13/14 | 8/16/16 |
| atari-choice | 40 | 2560 | 1.6% | 1437 | 43776 | 0 | 9.8 | 29/11 | 13/10/17 | 8/16/16 |

Histograma de nós (por fase e estado; bins log10):

| fase | estado | 0 | 1e0 | 1e1 | 1e2 | 1e3 | 1e4 | 1e5 |
|---|---|---|---|---|---|---|---|---|
| late | accepted | 154 | 0 | 20 | 37 | 26 | 1 | 0 |
| late | excluded | 751 | 94 | 381 | 804 | 66 | 9 | 0 |
| middle | accepted | 175 | 0 | 10 | 29 | 5 | 11 | 0 |
| middle | excluded | 621 | 81 | 194 | 763 | 25 | 53 | 0 |
| opening | accepted | 108 | 0 | 42 | 32 | 1 | 17 | 0 |
| opening | excluded | 1167 | 110 | 661 | 1285 | 5 | 50 | 0 |

Interseções livres (por fase e estado; bins de 10):

| fase | estado | 30-39 | 40-49 | 50-59 | 60-69 | 70-79 |
|---|---|---|---|---|---|---|
| late | accepted | 47 | 141 | 50 | 0 | 0 |
| late | excluded | 625 | 1747 | 624 | 0 | 0 |
| middle | accepted | 0 | 0 | 97 | 133 | 0 |
| middle | excluded | 0 | 0 | 857 | 1182 | 0 |
| opening | accepted | 0 | 0 | 5 | 94 | 101 |
| opening | excluded | 0 | 0 | 28 | 1640 | 2101 |

Principais exclusões: double-threat:early-win=1531; atari-choice:early-win=1411; double-threat:motif:no-win-at-5=1385; atari-chain:early-win=585; atari-choice:few-ataris=562; atari-choice:motif:correct-count-0=460; double-threat:motif:no-classification=374; quiet-safety:motif:few-offers=315; ladder:early-win=223; double-threat:motif:classified-ladder=214; atari-chain:motif:own-atari-at-root=187; ladder:motif:no-win-at-5=179; atari-chain:motif:correct-count-3=166; atari-chain:motif:correct-count-5=136


## Partição `pilot`

| motivo | itens | propostas | aceitação | nós médios | nós máx | interrompidas | tempo (s) | B/W | corner/edge/interior | abertura/meio/final |
|---|---|---|---|---|---|---|---|---|---|---|
| immediate-capture | 40 | 256 | 15.6% | 0 | 0 | 0 | 0.2 | 17/23 | 16/14/10 | 8/16/16 |
| immediate-defense | 40 | 256 | 15.6% | 0 | 0 | 0 | 0.1 | 21/19 | 15/11/14 | 8/16/16 |
| quiet-safety | 40 | 1024 | 3.9% | 0 | 0 | 0 | 0.4 | 19/21 | 37/3/0 | 8/16/16 |
| atari-chain | 40 | 2304 | 1.7% | 31 | 73 | 0 | 2.2 | 22/18 | 23/11/6 | 8/16/16 |
| double-threat | 40 | 3584 | 1.1% | 118 | 569 | 0 | 40.3 | 18/22 | 25/11/4 | 8/16/16 |
| ladder | 40 | 768 | 5.2% | 95 | 508 | 0 | 7.0 | 15/25 | 14/9/17 | 8/16/16 |
| atari-choice | 40 | 3328 | 1.2% | 1952 | 57950 | 0 | 14.4 | 20/20 | 10/13/17 | 8/16/16 |

Histograma de nós (por fase e estado; bins log10):

| fase | estado | 0 | 1e0 | 1e1 | 1e2 | 1e3 | 1e4 | 1e5 |
|---|---|---|---|---|---|---|---|---|
| late | accepted | 155 | 0 | 30 | 35 | 24 | 3 | 0 |
| late | excluded | 847 | 121 | 545 | 754 | 72 | 6 | 0 |
| middle | accepted | 186 | 0 | 12 | 36 | 5 | 16 | 0 |
| middle | excluded | 660 | 65 | 223 | 757 | 27 | 57 | 0 |
| opening | accepted | 114 | 0 | 36 | 50 | 2 | 31 | 0 |
| opening | excluded | 1811 | 146 | 690 | 1732 | 17 | 152 | 0 |

Interseções livres (por fase e estado; bins de 10):

| fase | estado | 30-39 | 40-49 | 50-59 | 60-69 | 70-79 |
|---|---|---|---|---|---|---|
| late | accepted | 44 | 148 | 55 | 0 | 0 |
| late | excluded | 682 | 2031 | 693 | 0 | 0 |
| middle | accepted | 0 | 0 | 118 | 137 | 0 |
| middle | excluded | 0 | 0 | 895 | 1250 | 0 |
| opening | accepted | 0 | 0 | 3 | 99 | 131 |
| opening | excluded | 0 | 0 | 41 | 2285 | 2908 |

Principais exclusões: atari-choice:early-win=1782; double-threat:early-win=1544; double-threat:motif:no-win-at-5=1370; atari-chain:early-win=790; atari-choice:few-ataris=760; quiet-safety:motif:few-offers=710; atari-choice:motif:correct-count-0=622; double-threat:motif:no-classification=349; ladder:early-win=326; atari-chain:motif:own-atari-at-root=279; ladder:motif:no-win-at-5=279; double-threat:motif:classified-ladder=214; atari-chain:motif:correct-count-3=193; quiet-safety:early-win=192


## Partição `test` (selada: só agregados)

| motivo | itens | propostas | aceitação | nós médios | nós máx | interrompidas | tempo (s) | B/W | corner/edge/interior | abertura/meio/final |
|---|---|---|---|---|---|---|---|---|---|---|
| immediate-capture | 64 | 256 | 25.0% | 0 | 0 | 0 | 0.2 | 33/31 | 26/22/16 | 13/26/25 |
| immediate-defense | 48 | 512 | 9.4% | 0 | 0 | 0 | 0.4 | 21/27 | 13/18/17 | 10/19/19 |
| quiet-safety | 48 | 1536 | 3.1% | 0 | 0 | 0 | 0.5 | 16/32 | 42/6/0 | 10/19/19 |
| atari-chain | 48 | 3328 | 1.4% | 35 | 73 | 0 | 2.5 | 24/24 | 24/17/7 | 10/19/19 |
| double-threat | 48 | 7680 | 0.6% | 126 | 563 | 0 | 85.2 | 22/26 | 21/17/10 | 10/19/19 |
| ladder | 48 | 768 | 6.2% | 94 | 493 | 0 | 10.6 | 23/25 | 19/15/14 | 10/19/19 |
| atari-choice | 48 | 5888 | 0.8% | 2191 | 56029 | 0 | 32.0 | 28/20 | 11/8/29 | 10/19/19 |

Histograma de nós (por fase e estado; bins log10):

| fase | estado | 0 | 1e0 | 1e1 | 1e2 | 1e3 | 1e4 | 1e5 |
|---|---|---|---|---|---|---|---|---|
| late | accepted | 278 | 0 | 41 | 41 | 37 | 7 | 0 |
| late | excluded | 1304 | 171 | 687 | 1227 | 138 | 29 | 0 |
| middle | accepted | 192 | 0 | 22 | 39 | 5 | 27 | 0 |
| middle | excluded | 987 | 87 | 301 | 1083 | 43 | 84 | 0 |
| opening | accepted | 122 | 0 | 64 | 79 | 5 | 65 | 0 |
| opening | excluded | 3433 | 298 | 1359 | 3890 | 40 | 320 | 0 |

Interseções livres (por fase e estado; bins de 10):

| fase | estado | 30-39 | 40-49 | 50-59 | 60-69 | 70-79 |
|---|---|---|---|---|---|---|
| late | accepted | 78 | 243 | 83 | 0 | 0 |
| late | excluded | 1049 | 3054 | 1098 | 0 | 0 |
| middle | accepted | 0 | 0 | 113 | 172 | 0 |
| middle | excluded | 0 | 0 | 1255 | 1824 | 0 |
| opening | accepted | 0 | 0 | 4 | 156 | 175 |
| opening | excluded | 0 | 2 | 97 | 4620 | 5945 |

Principais exclusões: double-threat:early-win=3190; atari-choice:early-win=3099; double-threat:motif:no-win-at-5=3042; atari-choice:few-ataris=1372; atari-choice:motif:correct-count-0=1118; atari-chain:early-win=1072; quiet-safety:motif:few-offers=1071; double-threat:motif:no-classification=783; double-threat:motif:classified-ladder=482; atari-chain:motif:own-atari-at-root=344; ladder:early-win=337; quiet-safety:early-win=304; ladder:motif:no-win-at-5=284; atari-chain:motif:correct-count-3=280


## Partição `reserve` (selada: só agregados)

| motivo | itens | propostas | aceitação | nós médios | nós máx | interrompidas | tempo (s) | B/W | corner/edge/interior | abertura/meio/final |
|---|---|---|---|---|---|---|---|---|---|---|
| immediate-capture | 32 | 256 | 12.5% | 0 | 0 | 0 | 0.2 | 13/19 | 20/7/5 | 6/13/13 |
| immediate-defense | 32 | 512 | 6.2% | 0 | 0 | 0 | 0.4 | 21/11 | 11/6/15 | 6/13/13 |
| quiet-safety | 32 | 1024 | 3.1% | 0 | 0 | 0 | 0.3 | 19/13 | 29/3/0 | 6/13/13 |
| atari-chain | 32 | 2304 | 1.4% | 33 | 73 | 0 | 1.6 | 14/18 | 12/13/7 | 6/13/13 |
| double-threat | 32 | 3072 | 1.0% | 105 | 596 | 0 | 32.4 | 14/18 | 17/9/6 | 6/13/13 |
| ladder | 32 | 768 | 4.2% | 74 | 475 | 0 | 5.5 | 20/12 | 12/8/12 | 6/13/13 |
| atari-choice | 32 | 3072 | 1.0% | 1547 | 39195 | 0 | 16.8 | 18/14 | 6/14/12 | 6/13/13 |

Histograma de nós (por fase e estado; bins log10):

| fase | estado | 0 | 1e0 | 1e1 | 1e2 | 1e3 | 1e4 | 1e5 |
|---|---|---|---|---|---|---|---|---|
| late | accepted | 301 | 0 | 26 | 47 | 27 | 3 | 0 |
| late | excluded | 1070 | 147 | 519 | 990 | 95 | 8 | 0 |
| middle | accepted | 192 | 0 | 21 | 35 | 2 | 17 | 0 |
| middle | excluded | 828 | 89 | 373 | 734 | 19 | 52 | 0 |
| opening | accepted | 97 | 0 | 48 | 25 | 1 | 23 | 0 |
| opening | excluded | 1207 | 101 | 651 | 921 | 9 | 88 | 0 |

Interseções livres (por fase e estado; bins de 10):

| fase | estado | 30-39 | 40-49 | 50-59 | 60-69 | 70-79 |
|---|---|---|---|---|---|---|
| late | accepted | 77 | 246 | 81 | 0 | 0 |
| late | excluded | 839 | 2416 | 854 | 0 | 0 |
| middle | accepted | 0 | 0 | 109 | 158 | 0 |
| middle | excluded | 0 | 0 | 1012 | 1545 | 0 |
| opening | accepted | 0 | 0 | 2 | 81 | 111 |
| opening | excluded | 0 | 0 | 41 | 1539 | 1895 |

Principais exclusões: atari-choice:early-win=1712; double-threat:early-win=1371; double-threat:motif:no-win-at-5=1130; atari-chain:early-win=757; quiet-safety:motif:few-offers=673; atari-choice:few-ataris=669; atari-choice:motif:correct-count-0=549; ladder:early-win=366; double-threat:motif:no-classification=310; ladder:motif:no-win-at-5=272; atari-chain:motif:own-atari-at-root=261; quiet-safety:early-win=212; atari-chain:motif:correct-count-5=202; atari-chain:motif:correct-count-3=200
