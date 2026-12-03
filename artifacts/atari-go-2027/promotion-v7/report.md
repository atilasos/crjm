# Resultado da prova de reserva do Atari Go V7

**A V7 passou a prova de arena.** O bot principiante marcou **35,16%** contra o N1 em 64 pares (IC 95% de 26,56% a 43,75%), acima do limiar pontual de 25%. A V5 tinha marcado 21,88% no confronto de acessibilidade do seu lote, com o mesmo limiar. A V7 manteve a via geral fixada no piloto. [Pré-registo V7](preregistration.md) · [Relatório da V5](../promotion-v5/report.md)

A unidade concluiu os 17 confrontos e ambos os perfis táticos em **5 h 10 min 53 s**, com saída 0. O árbitro revalidou 7.050 partidas e 2.160 decisões táticas. Passaram os 39 grupos dos motores candidatos e os 12 grupos de recurso TypeScript. O veredito canónico é `arenaEligible: true`.

## Força e acessibilidade

A pontuação atribui um ponto por vitória e meio ponto por empate. O IC bilateral de 95% reamostra famílias emparelhadas. Os confrontos de superioridade exigem pelo menos 60% e limite inferior acima de 50%. No perfil lento exige-se uma estimativa pontual acima de 50%. Nos confrontos de acessibilidade, o sujeito é o bot principiante. Nas outras linhas, o sujeito é o nível indicado. As partidas do tabuleiro vazio aparecem à parte, por cor do sujeito, com V para vitória, E para empate e D para derrota. [Critérios da prova](../../../docs/research/atari-go-11crjm.md#prova-de-força-e-calibração)

O N6 marcou **60,94%** contra a versão histórica (IC 95% de 57,03% a 64,84%) e **69,27%** contra N5 (65,63% a 72,92%). O N1 marcou **72,66%** contra o histórico (69,06% a 76,25%). Os saltos N1 → N2 e N2 → N3 superaram 85% e passaram a revisão dos exercícios no portal. [Exercícios por transição, verificados na revisão 3da12ea7](transition-exercises.md)

Foram válidas as 7.050 partidas. Houve 105 com pelo menos 70 meios-lances e zero empates por reserva esgotada.

| Confronto | Pares | Estimativa e IC 95% | Pretas | Brancas | Vazio (P/B) | Critério |
| --- | --- | --- | --- | --- | --- | --- |
| adjacent-2 | 528 | 97,63% (96,69% a 98,48%) | 97,92% | 97,35% | V em 35 / V em 36 | Passou |
| adjacent-3 | 528 | 92,99% (91,48% a 94,41%) | 94,89% | 91,10% | V em 37 / V em 40 | Passou |
| adjacent-4 | 248 | 67,14% (64,11% a 70,36%) | 75,40% | 58,87% | D em 24 / V em 20 | Passou |
| adjacent-5 | 216 | 64,12% (61,11% a 67,36%) | 72,22% | 56,02% | V em 31 / D em 39 | Passou |
| adjacent-6 | 192 | 69,27% (65,62% a 72,92%) | 73,44% | 65,10% | V em 35 / V em 46 | Passou |
| historical-1 | 320 | 72,66% (69,06% a 76,25%) | 75,00% | 70,31% | D em 74 / V em 48 | Passou |
| historical-2 | 600 | 100,00% (100,00% a 100,00%) | 100,00% | 100,00% | V em 17 / V em 20 | Passou |
| historical-3 | 168 | 72,32% (68,15% a 76,19%) | 77,38% | 67,26% | V em 15 / D em 19 | Passou |
| historical-4 | 168 | 78,27% (74,40% a 82,14%) | 82,74% | 73,81% | V em 11 / V em 14 | Passou |
| historical-5 | 144 | 79,86% (75,69% a 84,03%) | 83,33% | 76,39% | V em 17 / V em 24 | Passou |
| historical-6 | 128 | 60,94% (57,03% a 64,84%) | 65,62% | 56,25% | V em 71 / V em 24 | Passou |
| access-candidate | 64 | 35,16% (26,56% a 43,75%) | 40,62% | 29,69% | V em 37 / D em 35 | Passou |
| access-historical | 64 | 65,62% (57,81% a 73,44%) | 70,31% | 60,94% | D em 66 / V em 56 | Referência |
| slow-2 | 48 | 98,96% (96,88% a 100,00%) | 97,92% | 100,00% | — | Passou |
| slow-3 | 32 | 92,19% (85,94% a 98,44%) | 90,62% | 93,75% | — | Passou |
| slow-4 | 32 | 60,94% (51,56% a 70,31%) | 68,75% | 53,12% | — | Passou |
| slow-5 | 32 | 59,38% (51,56% a 67,19%) | 68,75% | 50,00% | — | Passou |

### Latência das partidas e diários

| Confronto | P95 sujeito (ms) | P95 adversário (ms) | Jogos previstos | Jogos registados | Inválidos | Diário SHA-256 |
| --- | --- | --- | --- | --- | --- | --- |
| adjacent-2 | 0,04 | 0,04 | 1058 | 1058 | 0 | `b07046bcc6ba6c23cafdce3807bc0f9fe5342d45faa88f33147d598ec1db4500` |
| adjacent-3 | 6,53 | 0,06 | 1058 | 1058 | 0 | `46e0d3f68e730fe9ea3eac94ab04b360feca2a6de08a578fb4fcaced644952aa` |
| adjacent-4 | 51,69 | 6,63 | 498 | 498 | 0 | `c1e070e07088d32ce001069d71c5213b718e0b098a1c934d7aef00261d4c3612` |
| adjacent-5 | 459,73 | 54,19 | 434 | 434 | 0 | `97c2928773a6b6f2431b94a7c35c71bbfa783380f25594529671609ac072c467` |
| adjacent-6 | 1539,47 | 516,03 | 386 | 386 | 0 | `35a63970e0276b6739574711b5e4a66e370f4b04590e0febdb4b9eafceffb4b3` |
| historical-1 | 0,05 | 0,49 | 642 | 642 | 0 | `7877c0ec0fbfe4d2795fd8800dc367c34a8cbcfbe71b34e2479368c5957b165c` |
| historical-2 | 0,08 | 105,40 | 1202 | 1202 | 0 | `4e7159a54704d71be0fe54603feb90cdbdabc37470d8b22ebfcf413cbbfb421f` |
| historical-3 | 6,41 | 500,08 | 338 | 338 | 0 | `e0b11bcfe23e931b8e2bb7ddc476035a8d7ca8801eab90128fc1fa07cb475a82` |
| historical-4 | 50,72 | 1000,10 | 338 | 338 | 0 | `35b02a954be0a5e9022223529236d4eb610d52aaa9456a5f11d825bf52fdde17` |
| historical-5 | 469,77 | 2000,09 | 290 | 290 | 0 | `5113b78563763811f9507b9d78f3a48f1861039b93337dbefcbf8627ec5e8713` |
| historical-6 | 1486,11 | 320,62 | 258 | 258 | 0 | `34980cb9849fc63a89f0727630a81cf1592652b84c1a4ff87feeabb6c94b80f1` |
| access-candidate | 0,28 | 0,08 | 130 | 130 | 0 | `3263c13c4b5a279ec151dc74318ca11950f442465b51c504fe2e906b3747d624` |
| access-historical | 0,24 | 0,55 | 130 | 130 | 0 | `fc6cdd2b1ab3a5618470632e8daaf2f42eec9ca6cdfd4515033e91bfe74b1bf6` |
| slow-2 | 8,95 | 8,79 | 96 | 96 | 0 | `62b4722a4147674c57743c62fcca136c1ea97399758e191e599a75bfe6c4f059` |
| slow-3 | 210,77 | 9,37 | 64 | 64 | 0 | `c9d7ae97c2b38b79fe697046a7e0ac89c743c42d474ff40b15f82d98c7d179e6` |
| slow-4 | 1009,01 | 199,79 | 64 | 64 | 0 | `49d247921db31f8c8b32284fe609aebc08a92b7928eed3ced1037ba959406b27` |
| slow-5 | 2009,36 | 1009,02 | 64 | 64 | 0 | `bc5748db8d27cda47f01f84a6667a233f7ef11d40bd7699dfe9fd2cd55bf1e59` |

## Táticas

Os critérios de captura imediata, defesa imediata e segurança exigem 24 acertos. Cadeias de ataris, ameaças duplas, escadas e escolha de atari exigem 18 acertos. A ameaça dupla de N6 ficou no limiar com 18/24. Na escolha de atari a sete meios-lances, acertou 24/24.

| Perfil | Nível | Motivo | Acertos | Estimativa e IC 95% | Mínimo | Critério |
| --- | --- | --- | --- | --- | --- | --- |
| normal | 1 | immediate-capture | 24/24 | 100,00% (100,00% a 100,00%) | 100,00% | Passou |
| normal | 2 | immediate-capture | 24/24 | 100,00% (100,00% a 100,00%) | 100,00% | Passou |
| normal | 2 | immediate-defense | 24/24 | 100,00% (100,00% a 100,00%) | 100,00% | Passou |
| normal | 3 | immediate-capture | 24/24 | 100,00% (100,00% a 100,00%) | 100,00% | Passou |
| normal | 3 | immediate-defense | 24/24 | 100,00% (100,00% a 100,00%) | 100,00% | Passou |
| normal | 3 | quiet-safety | 24/24 | 100,00% (100,00% a 100,00%) | 100,00% | Passou |
| normal | 4 | immediate-capture | 24/24 | 100,00% (100,00% a 100,00%) | 100,00% | Passou |
| normal | 4 | immediate-defense | 24/24 | 100,00% (100,00% a 100,00%) | 100,00% | Passou |
| normal | 4 | quiet-safety | 24/24 | 100,00% (100,00% a 100,00%) | 100,00% | Passou |
| normal | 4 | atari-chain | 24/24 | 100,00% (100,00% a 100,00%) | 75,00% | Passou |
| normal | 5 | immediate-capture | 24/24 | 100,00% (100,00% a 100,00%) | 100,00% | Passou |
| normal | 5 | immediate-defense | 24/24 | 100,00% (100,00% a 100,00%) | 100,00% | Passou |
| normal | 5 | quiet-safety | 24/24 | 100,00% (100,00% a 100,00%) | 100,00% | Passou |
| normal | 5 | atari-chain | 24/24 | 100,00% (100,00% a 100,00%) | 75,00% | Passou |
| normal | 5 | double-threat | 24/24 | 100,00% (100,00% a 100,00%) | 75,00% | Passou |
| normal | 5 | ladder | 24/24 | 100,00% (100,00% a 100,00%) | 75,00% | Passou |
| normal | 6 | immediate-capture | 24/24 | 100,00% (100,00% a 100,00%) | 100,00% | Passou |
| normal | 6 | immediate-defense | 24/24 | 100,00% (100,00% a 100,00%) | 100,00% | Passou |
| normal | 6 | quiet-safety | 24/24 | 100,00% (100,00% a 100,00%) | 100,00% | Passou |
| normal | 6 | atari-chain | 24/24 | 100,00% (100,00% a 100,00%) | 75,00% | Passou |
| normal | 6 | double-threat | 18/24 | 75,00% (58,33% a 91,67%) | 75,00% | Passou |
| normal | 6 | ladder | 24/24 | 100,00% (100,00% a 100,00%) | 75,00% | Passou |
| normal | 6 | atari-choice | 24/24 | 100,00% (100,00% a 100,00%) | 75,00% | Passou |
| slow | 1 | immediate-capture | 24/24 | 100,00% (100,00% a 100,00%) | 100,00% | Passou |
| slow | 2 | immediate-capture | 24/24 | 100,00% (100,00% a 100,00%) | 100,00% | Passou |
| slow | 2 | immediate-defense | 24/24 | 100,00% (100,00% a 100,00%) | 100,00% | Passou |
| slow | 3 | immediate-capture | 24/24 | 100,00% (100,00% a 100,00%) | 100,00% | Passou |
| slow | 3 | immediate-defense | 24/24 | 100,00% (100,00% a 100,00%) | 100,00% | Passou |
| slow | 3 | quiet-safety | 24/24 | 100,00% (100,00% a 100,00%) | 100,00% | Passou |
| slow | 4 | immediate-capture | 24/24 | 100,00% (100,00% a 100,00%) | 100,00% | Passou |
| slow | 4 | immediate-defense | 24/24 | 100,00% (100,00% a 100,00%) | 100,00% | Passou |
| slow | 4 | quiet-safety | 24/24 | 100,00% (100,00% a 100,00%) | 100,00% | Passou |
| slow | 4 | atari-chain | 24/24 | 100,00% (100,00% a 100,00%) | 75,00% | Passou |
| slow | 5 | immediate-capture | 24/24 | 100,00% (100,00% a 100,00%) | 100,00% | Passou |
| slow | 5 | immediate-defense | 24/24 | 100,00% (100,00% a 100,00%) | 100,00% | Passou |
| slow | 5 | quiet-safety | 24/24 | 100,00% (100,00% a 100,00%) | 100,00% | Passou |
| slow | 5 | atari-chain | 24/24 | 100,00% (100,00% a 100,00%) | 75,00% | Passou |
| slow | 5 | double-threat | 24/24 | 100,00% (100,00% a 100,00%) | 75,00% | Passou |
| slow | 5 | ladder | 24/24 | 100,00% (100,00% a 100,00%) | 75,00% | Passou |

### Recurso TypeScript

Cada grupo precisava de 24/24. O veredito R2 verificou 288 decisões nos dois perfis.

| Perfil | Nível TypeScript | Motivo | Acertos | Critério |
| --- | --- | --- | --- | --- |
| normal | 1 | immediate-capture | 24/24 | Passou |
| normal | 2 | immediate-capture | 24/24 | Passou |
| normal | 2 | immediate-defense | 24/24 | Passou |
| normal | 3 | immediate-capture | 24/24 | Passou |
| normal | 3 | immediate-defense | 24/24 | Passou |
| normal | 3 | quiet-safety | 24/24 | Passou |
| slow | 1 | immediate-capture | 24/24 | Passou |
| slow | 2 | immediate-capture | 24/24 | Passou |
| slow | 2 | immediate-defense | 24/24 | Passou |
| slow | 3 | immediate-capture | 24/24 | Passou |
| slow | 3 | immediate-defense | 24/24 | Passou |
| slow | 3 | quiet-safety | 24/24 | Passou |

## Latência no worker e no portal

| Nível | Worker p95 normal (ms) | Worker p95 lento (ms) | Critério |
| --- | --- | --- | --- |
| 1 | 0,47 | 19,32 | Passou |
| 2 | 0,39 | 18,86 | Passou |
| 3 | 8,71 | 309,36 | Passou |
| 4 | 53,16 | 1009,43 | Passou |
| 5 | 528,55 | 2009,50 | Passou |

| Nível | Chromium p95 normal (ms) | Chromium p95 lento (ms) | Critério nos dois perfis |
| --- | --- | --- | --- |
| 1 | 0,80 | 0,30 | Passou |
| 2 | 0,70 | 0,60 | Passou |
| 3 | 6,80 | 37,20 | Passou |
| 4 | 62,20 | 261,00 | Passou |
| 5 | 537,40 | 2014,20 | Passou |

O N1 apresentou 11 classes de simetria nas 20 sementes fixas. No worker Node, a redução de throughput foi de 24,15× em 938.176 nós idênticos. No Chromium, foi de 4,29× em 3.708.032 nós. As quatro falhas induzidas passaram nos dois perfis: WASM ausente, exceção em execução WASM, cancelamento por tempo e HTTP 503 do N6. Neste último cenário, o recuo para N5 WASM demorou 309,2 ms no perfil normal e 1.258,5 ms no lento. [Confirmação Chromium](../browser/results-v7-formal-24-percent.json)

O N6 real teve p95 quente de 1.546,5 ms em computador e 1.621,4 ms em telemóvel, com 19 pedidos medidos em cada vista e limiar de 2.300 ms. O primeiro pedido de aquecimento demorou 1.494,1 ms. No ensaio de recuo com HTTP 503, o progresso atribuiu as duas partidas ao N5, o nível efetivamente enfrentado. [Percurso com GPU real](student-journey-3da12ea7-real-n6.json) · [Ensaio de rollback](release-rehearsal-3da12ea7.json)

## Proveniência

| Ficheiro ou registo | SHA-256 |
| --- | --- |
| Plano dimensionado | `93a708e978c523b7d7a9034ad104daaa126d9a27a8f7801922d5020cd01c7d1b` |
| Revisão do dimensionamento | `2954441481cb639c3db1e8ddd6d82ca8f0c2c759039c22f37bee9f80d87ce46a` |
| Pré-registo | `5232e511a7ccb0c02bf71aa792ea66e334a84fab187bc496581c803d3e0175a1` |
| Relatório canónico de arena | `0f9a443f25b9c77bd419b8af65b797fb4e345645de22ad4b151a711f44605f88` |
| Qualificação R1 do corpus de reserva | `9a392bf4aaa61aaa8a2388d4231b3ec83356625db77287f5b6ede129b5c89a51` |
| Resumo tático dos dois perfis | `81c769db7141dcecfeecff2e59dbca02d95c3f4d1a2582c8f3f35281cb0d52a9` |
| Diário tático normal | `ca727f898846f8b4abe59446854feec3480b05f8af1304284202bdf7feb9e02a` |
| Diário tático lento | `62a1b63760530b0827147f24db9b8c1f679557809ad849e936f1a26dd564dc8d` |
| Verificador de recurso R2 | `9e3c6a13d17920e40a820897a865afbc2eb6c45afd95cd4133912ec9e31ac638` |
| Recibo de transições da arena | `062f20a7b76a2e932314af3f7f951881c426173abc69058d04e88c3d97d12d7a` |
| Aceitação do portal com GPU real | `010601a47737222b7b04aa1d094bdc19635e5a47f5658e1e95140674c18e2974` |
| Confirmação Chromium | `3dd5fe1c47c10f71dbed2be530d18aba2d0d14b7e570d45d2f8cf05d4124591c` |

A unidade gravou o plano às 11:43:03,642 UTC e a qualificação às 11:43:03,664 UTC, antes da primeira decisão. A qualificação encontrou 32 famílias elegíveis para o motivo N6 e selecionou as primeiras 24 pela ordem comprometida. Em cada perfil, o verificador independente confirmou os mesmos 224 certificados, com zero falhas e 117.408 nós de prova. O avaliador lento retomou no CPU4 com `cpu.max = 2000 10000`. A execução foi concluída em 3 de dezembro de 2026 às 16:53:56 UTC. [Autorização](plan-approval.json)

Os diários e as posições comprometidas ficam no diretório protegido `study-v7`. O comando abaixo revalida o mesmo lote a partir dos registos originais.

```bash
study="$HOME/.local/share/crjm/atari-go-2027/study-v7"
taskset -c 13 node scripts/atari-go-study/study.mjs report --study "$study" \
  --plan-sha256 93a708e978c523b7d7a9034ad104daaa126d9a27a8f7801922d5020cd01c7d1b \
  --transitions "$study/transitions.json"
```
