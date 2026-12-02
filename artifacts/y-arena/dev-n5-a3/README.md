# Desenvolvimento de N5-A3 para Y

O N5 mantém a abertura e a decisão de troca de A2. Depois de duas colocações, conserva as prioridades da árvore e as verificações táticas. As simulações nas folhas passam a jogar ao acaso com reparação imediata de pontes. Isso permite subir de 9 000 para 22 000 unidades no meio-jogo e de 7 200 para 18 000 no final. O teto mantém-se em 800 ms. A árvore começa com até 42 candidatas em vez de 30, usa exploração 0,32 e reduz a equivalência AMAF de 32 para 28. Os pesos da política e a ablação continuam no [desenvolvimento inicial](../dev-n5/README.md).

## Diagnóstico em partidas de desenvolvimento

A2 perdeu seis partidas na triagem. Em cada uma, a sonda recuperou a primeira divergência entre A2 e UCT/RAVE entre 10 e 16 colocações que passou pela árvore do N5. Reproduziu a ação de A2 com o trabalho registado. Depois, para cada uma das duas jogadas, UCT/RAVE jogou pelos dois lugares em oito continuações semeadas e emparelhadas.

- Após 13 colocações e uma troca, K3 tinha 59,3% em AMAF global para as vermelhas e 46,3% nas visitas diretas. A2 preferiu K5, com 49,1% nas visitas diretas. Nas oito continuações, K3 ganhou zero e K5 ganhou uma. Uma pedra vermelha colocada mais tarde na simulação pode beneficiar de ligações que ainda não existem quando essa pedra abre a linha.
- Numa segunda posição para as vermelhas, J7 recebeu apenas nove visitas diretas e ganhou duas. I7 recebeu 4 971 e ganhou 2 209. Nas continuações independentes, ambas ganharam quatro de oito. A amostra de visitas diretas de J7 era pequena face à diferença de trabalho atribuída pela árvore.
- Numa posição para as azuis, a alternativa E8 ficou fora das 30 candidatas de A2. Ganhou duas das oito continuações e C7, a ação do N5, ganhou três. A exclusão foi observável. A sonda tem poucas partidas para estabelecer a ordem das ações.

Os seis contrastes acabaram em 18/48 vitórias para as ações de A2 e 17/48 para as alternativas. A análise verificou também a hipótese de uma ligação virtual adversária evitável a um lance nas derrotas de A2. Nenhuma das seis teve uma defesa desse tipo no meio-jogo. [Raízes, sementes e continuações](probe.json.zst) · [Verificação de ameaças virtuais](diagnosis.json.zst)

## Triagem

Seis configurações jogaram nos dois lugares nos mesmos nove prefixos de três colocações. Os prefixos canónicos e as sementes de par pertencem à metade de desenvolvimento. Todas usaram a referência congelada, com 2 000 simulações, e o teto de 800 ms do N5.

| Variante | Vitórias lugar 1 | Vitórias lugar 2 | Total | p95 N5 |
| --- | ---: | ---: | ---: | ---: |
| A2 | 6 | 6 | 12/18 | 228 ms |
| AMAF local, 60 candidatas, política mista e provas na árvore | 9 | 3 | 12/18 | 341 ms |
| Variante anterior com defesa de ligações virtuais na raiz | 9 | 2 | 11/18 | 350 ms |
| AMAF local, provas nas simulações e menor peso das rotas antigas | 8 | 6 | 14/18 | 455 ms |
| AMAF global com 42 candidatas e 16 000 unidades no meio-jogo | 6 | 7 | 13/18 | 560 ms |
| Simulações com reparação de pontes e 22 000 unidades no meio-jogo | 8 | 8 | 16/18 | 475 ms |

As duas melhores repetiram os nove pares com o mesmo limite de 2 580 unidades no meio-jogo e 2 166 no final. A variante que usa simulações com reparação de pontes ganhou 12/18, repartidas por 5 e 7 vitórias. A variante com AMAF local e provas nas simulações ganhou 9/18, repartidas por 7 e 2. A escolha para confirmação foi a variante com reparação de pontes. Os ensaios medem as configurações completas e não isolam o efeito de cada parâmetro. O [arquivo da triagem](screen-tools.tar.zst) inclui o código das variantes e os comandos.

## Worker móvel

O worker real foi servido localmente e verificado por SHA-256. O Chrome do Agent Browser Hub correu num scope dedicado com viewport 390 × 844. A quota de 38,75% produziu um abrandamento medido de 4,24×. Em 24 pedidos com arranque do worker, p50 foi 884,7 ms, p95 foi 908,1 ms e o máximo foi 974,3 ms. Foi possível manter o heartbeat ativo durante as decisões demoradas.

O percentil 10 produziu limites determinísticos de 6 185 unidades na abertura, 5 997 no meio-jogo e 1 372 no final. O mínimo do final veio de uma pesquisa que terminou por prova abaixo do teto. O ensaio reduzido aplica esse valor conservador. [Medições e ações do worker](mobile.json)

O N4 correu no mesmo build e foi calibrado separadamente a 4,25×. O seu p95 foi 592,6 ms. O trabalho reduzido ficou em 1 421, 656 e 1 635 unidades nas três fases. As 48 decisões dos dois workers reproduziram a ação, as unidades e as simulações no Bun, incluindo 32 decisões interrompidas pelo relógio. [Medições de N4](mobile-n4.json) · [Configuração reduzida](reduced-config.json) · [Reprodução dos workers](mobile-verified.json)

## Confirmação independente

Cada confronto estratificado usou 50 pares novos de três colocações, com 17 cantos, 17 bordos e 16 interiores. Os quatro lotes foram disjuntos entre si e da triagem. A semente de par usa a metade inferior do espaço e gera, por HMAC-SHA-256, as mesmas sementes de decisão nos dois lugares. UCT/RAVE manteve 2 000 simulações também no confronto reduzido.

| Adversário e trabalho | Lugar 1 | Lugar 2 | Total | IC 95% | IC 98,34% |
| --- | ---: | ---: | ---: | ---: | ---: |
| [UCT/RAVE normal](reference-normal.json.zst) | 37/50 | 38/50 | 75/100 | 67%–83% | 65%–84% |
| [N4 normal](n4-normal.json.zst) | 44/50 | 48/50 | 92/100 | 87%–97% | 85%–98% |
| [UCT/RAVE reduzido](reference-reduced.json.zst) | 29/50 | 34/50 | 63/100 | 53%–72% | 51%–74% |
| [N4 reduzido](n4-reduced.json.zst) | 41/50 | 37/50 | 78/100 | 68%–87% | 66%–88% |
| [N4 desde o vazio](n4-empty.json.zst) | 24/25 | 24/25 | 48/50 | 90%–100% | 88%–100% |

O intervalo decisório reduzido contra UCT/RAVE ficou um ponto acima de 50% na extremidade inferior. Os intervalos reamostram pares completos 20 000 vezes. Nos cinco confrontos não houve timeouts, partidas ilegais ou partidas inacabadas. O p95 do N5 no trabalho normal foi de 257 ms contra UCT/RAVE e de 255 ms contra N4, com máximos de 563 e 585 ms, respetivamente. Os traços registam as ações e o trabalho por decisão, os hashes do motor e da referência e os compromissos de cada lista de pares.

No tabuleiro vazio, os motores escolheram as primeiras peças e aceitaram ou recusaram a troca. O ensaio descartou 65 pares em que uma das partidas chegou à terceira colocação na metade reservada. Os 25 pares incluídos registaram 43 prefixos canónicos distintos e 31 trocas. A taxa de vitória refere-se a esses pares.

O verificador conferiu 20 429 decisões, incluindo as sementes, os limites de trabalho, as regras de troca, as vitórias e a reprodução de uma amostra de decisões com o trabalho registado. [Resumo dos ensaios](summary.json) · [Replay](replay.json) · [Impressões digitais](fingerprints.json)

## Validação do motor

A comparação com `f38689e9` reproduziu as ações e o trabalho em 475 decisões, das quais 75 foram primeiras peças ou decisões de troca do N5. O oráculo independente confirmou 25 posições táticas novas, cinco por categoria. O N5 acertou as 25 com trabalho normal e com trabalho reduzido. O build completo gerou os cinco WASM, o TypeScript ficou a zero diagnósticos e passaram 711 testes e a verificação de i18n. [Ações preservadas](preservation.json.zst) · [Posições e decisões táticas](tactics.json.zst) · [Verificações](checks.json)

## Reproduzir

Use Bun, jq, Zstandard e o lock `/tmp/crjm-y-benchmark.lock`. Os ensaios de força corridos neste ficheiro usaram `Y_ARENA_CPU=2` no i5-12600K. O programa emparelha os dois lugares, regista todas as ações e rejeita ações ilegais ou partidas inacabadas. A reprodução verifica os lances, os vencedores, as sementes e uma amostra de decisões com o trabalho efetivamente concluído.

Para repetir a triagem e o diagnóstico num diretório temporário:

```bash
a3=artifacts/y-arena/dev-n5-a3
a3_screen=$(mktemp -d)
a3_out=$(mktemp -d)
git archive f38689e9 | tar -x -C "$a3_screen"
zstd -dc "$a3/screen-tools.tar.zst" | tar -x -C "$a3_screen"
(
  cd "$a3_screen"
  git apply engine.patch
  Y_ARENA_CPU=2 bash "$a3/screen.sh" "$a3_out"
)
```

Para repetir a confirmação, use a revisão da candidatura. O ensaio móvel pede uma sessão Agent Browser Hub do perfil `research` e abre um worker local. Feche cada sessão após a medição.

```bash
abh open about:blank --profile research --session crjm-y-mobile-a3
flock -x /tmp/crjm-y-benchmark.lock bash "$a3/mobile.sh" "$a3_out/mobile.json"
abh close --session crjm-y-mobile-a3

abh open about:blank --profile research --session crjm-y-mobile-a3-n4
flock -x /tmp/crjm-y-benchmark.lock bash "$a3/mobile.sh" "$a3_out/mobile-n4.json" crjm-y-mobile-a3-n4 4
abh close --session crjm-y-mobile-a3-n4

zstd -dc "$a3/baseline.json.zst" > "$a3_out/baseline.json"
Y_ARENA_CPU=2 bash "$a3/confirm.sh" "$a3_out"
flock -x /tmp/crjm-y-benchmark.lock bun "$a3/verify.ts" "$a3_out"/{reference-normal,n4-normal,reference-reduced,n4-reduced,n4-empty}.json
flock -x /tmp/crjm-y-benchmark.lock bun "$a3/verify-mobile.ts" "$a3_out"/{mobile,mobile-n4}.json
bash "$a3/validate.sh" "$a3_out"
bun scripts/y-arena.ts fingerprints
```
