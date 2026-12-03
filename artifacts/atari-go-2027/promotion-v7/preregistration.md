# Pré-registo da prova de reserva do Atari Go V7

Plano SHA-256 `93a708e978c523b7d7a9034ad104daaa126d9a27a8f7801922d5020cd01c7d1b`. Revisão do dimensionamento SHA-256 `2954441481cb639c3db1e8ddd6d82ca8f0c2c759039c22f37bee9f80d87ce46a`. O limite inferior de potência conjunta é 86,17% para os 16 confrontos inferenciais. A previsão é 4 h 54 min para jogos, com tempo adicional para táticas e verificação. [Protocolo da arena](../../../docs/research/atari-go-11crjm.md) · [Procedimento V7](../../../scripts/atari-go-study/README.md#v7-public-n1-pilot-preregistration)

V5 terminou com uma falha de acessibilidade no N1, 21,88% para o bot principiante face ao limiar de 25%. O plano V7 vincula o plano executado da V5, SHA-256 `e071512a1e86c833dce21bb8437cea39ff0274a8bb4fd538d48e5f8f4102becf`, e a melhoria de N1 em desenvolvimento, SHA-256 `2801eb554b5c6139cf3c6d7d199bb9a9d9d64186f4c96a45e2b27bf4a3df204e`. [Relatório da V5](../promotion-v5/report.md) · [Desenvolvimento do N1 V7](../calibration/n1-v7/README.md)

## Piloto público

O piloto completou 1.312 jogos em 17 confrontos. O N1 usou 96 pares por confronto, os outros confrontos normais 24 e os lentos 32. Houve zero jogos inválidos. Nos pares de N1, o principiante marcou 47,92% contra a V7 (IC 95% de 41,15% a 54,69%) e 64,58% contra a referência histórica (57,81% a 70,83%). A V7 marcou 78,13% contra o N1 histórico (71,88% a 84,38%). Aplica-se a via geral com limiar de acessibilidade de 25% na estimativa pontual. Os tempos de ida e volta p95 do N1 foram 0,073 ms na acessibilidade e 0,070 ms no confronto histórico. O protocolo usa 100 ms por lance.

A revisão R1 do motivo N6 exige dois lances que ponham um grupo adversário em atari e passem os primeiros seis meios-lances. Um força a captura no sétimo e o outro continua sem captura forçada nesse horizonte. A triagem encontrou 38 famílias públicas elegíveis e selecionou as primeiras 24 pela ordem comprometida. O N6 acertou 23/24. A revalidação dos perfis recuperou 2.158 decisões verificadas e recolheu duas decisões nas novas posições selecionadas. Passaram os 39 grupos do candidato, os 12 grupos de recurso TypeScript e 280 certificados em cada perfil. O agregado tático público tem SHA-256 `8be51e1eb5a76785652dfdad8fd6040c377a0cb3b3237ead1a6b683474a7a5ca`. [Verificador R1](../../../scripts/atari-go-tactical-evaluation/atari-choice.mjs) · [Critério de recurso R2](../../../scripts/atari-go-tactical-evaluation/fallback-r2.mjs) · [Recibo R2 dos perfis originais](fallback-r2-pilot.json)

O worker Node passou os cinco limites de p95 em ambos os perfis e o N1 apresentou 11 classes de simetria. A medição de trabalho idêntico em 938.176 nós registou redução de 24,15× no perfil lento da arena. O Chromium confirmou 4,29× em 3.708.032 nós, com quota de 4.800 µs por período de 20.000 µs e 400 respostas de latência válidas. A confirmação formal tem SHA-256 `3dd5fe1c47c10f71dbed2be530d18aba2d0d14b7e570d45d2f8cf05d4124591c`. [Confirmação Chromium](../browser/results-v7-formal-24-percent.json)

## Identidade e compromissos

- Configuração SHA-256 `3803568eb31eec79dc98dc45877226e15c5d751e2224f34f222af336f812260a`.
- Revisão do worker `bf6de7ff07faedf35d0431170d928f9425facd060d8efab9c5bb773bfa4bc7c0`. WASM SHA-256 `029b40afecd0d7dc773591c21bd8f136f968ef1fb81406a0ed98c63b342f8fc9`. Manifesto do pacote SHA-256 `e8e00720c375edc2fe8eafee52665fa00d545ef6e4b9d9783711f7f1d0700b23`.
- N6 candidato em loopback na porta 18101, CPU8, CUDA, 2.000 simulações, imagem `sha256:b9d06f94a01ed6d560c5d827a8f884778797b767cc0f873163a0646a8ce45d4c` e modelo SHA-256 `ae6b816ed59ff4658d2b9b7d1c0b931c052e15472dbec4bd96365e7eada91d23`.
- Compromisso das aberturas de reserva SHA-256 `46f7ba32ac16d0233c4e1ba747a8c03146aee5132ce5927d5278093b451a12ad` para 2.048 famílias. O plano delimita 600 famílias elegíveis no perfil normal e 48 no estrato lento, em índices disjuntos.
- Manifesto tático público v2 SHA-256 `50e2e89119e03692237cef9d86f2c5e0c610844ad6961a4f4e2afb585d4325a7`. Compromisso do corpus de reserva SHA-256 `32ba4f9a796ff7b61f30330bd79cb74a28a475fa20bd78f6b4e0149ca26994ff`. [Manifesto v2](../corpus/TACTICS-MANIFEST-v2.json)
- Avaliador R1 SHA-256 `3abde15a191a4227c3623da67215b0567b9c5d27d7cf94b5deb2d7fb688dacd8`. Classificador N6 SHA-256 `bc1dc08f27eb4d17ba64871790a728f62e3d068fe2ffaf0a3f001e4097440922`. Verificador de recurso R2 SHA-256 `9e3c6a13d17920e40a820897a865afbc2eb6c45afd95cd4133912ec9e31ac638`.

## Confrontos e critérios

Cada par usa a mesma abertura com as cores trocadas. A estimativa usa um ponto por vitória e meio ponto por empate. O IC bilateral de 95% reamostra famílias emparelhadas. A abertura regulamentar vazia acrescenta dois jogos por confronto normal, publicados como estrato suplementar. Estão previstos 3.512 pares e 26 jogos suplementares.

| Confronto | Pares | Critério |
| --- | ---: | --- |
| adjacent-2 | 528 | ≥60% e limite inferior acima de 50% |
| adjacent-3 | 528 | ≥60% e limite inferior acima de 50% |
| adjacent-4 | 248 | ≥60% e limite inferior acima de 50% |
| adjacent-5 | 216 | ≥60% e limite inferior acima de 50% |
| adjacent-6 | 192 | ≥60% e limite inferior acima de 50% |
| historical-1 | 320 | ≥60% e limite inferior acima de 50% |
| historical-2 | 600 | ≥60% e limite inferior acima de 50% |
| historical-3 | 168 | ≥60% e limite inferior acima de 50% |
| historical-4 | 168 | ≥60% e limite inferior acima de 50% |
| historical-5 | 144 | ≥60% e limite inferior acima de 50% |
| historical-6 | 128 | ≥60% e limite inferior acima de 50% |
| access-candidate | 64 | Principiante ≥25% |
| access-historical | 64 | Referência histórica de acessibilidade |
| slow-2 | 48 | Estimativa pontual acima de 50% |
| slow-3 | 32 | Estimativa pontual acima de 50% |
| slow-4 | 32 | Estimativa pontual acima de 50% |
| slow-5 | 32 | Estimativa pontual acima de 50% |

Cada grupo tático usa 24 famílias. Captura imediata, defesa imediata e segurança exigem 24 acertos. Cadeias de ataris, ameaças duplas, escadas e escolha de atari exigem 18 acertos. Cada nível mantém os critérios herdados. O recurso TypeScript tem seis grupos por perfil e exige 24 acertos em cada grupo. Um salto adjacente acima de 85% exige a verificação do exercício correspondente. [Exercícios por transição](transition-exercises.md)

A unidade corre os jogos normais, os jogos lentos, as táticas normais, as táticas lentas e o relatório em série sob o bloqueio da arena. As decisões correm no CPU4. O perfil lento tem 2.000 µs por período de 10.000 µs. A verificação determinística dos certificados corre nos CPUs 10, 11, 14 e 15 enquanto o avaliador aguarda. O relatório revalida os diários e inclui a decisão por confronto, motivo e grupo de recurso.

## Autorização e aceitação do portal

O orquestrador autorizou a única execução para o SHA integral do plano e da revisão do dimensionamento. O portal aprovado tem commit `3da12ea7de05f08a8445e5261a13cab799e5c9d7`. O percurso com N6 real passou em computador e telemóvel, com p95 quente de 1.546,5 ms e 1.621,4 ms, respetivamente. O ensaio de ativação e rollback passou em loopback. A prova de transições verifica o exercício N4 revisto, que pede o lance que força a resposta em B6. [Aceitação com GPU real](student-journey-3da12ea7-real-n6.json) · [Ensaio de rollback](release-rehearsal-3da12ea7.json) · [Simulação de turma](classroom-s3-3da12ea7-empty-board.json) · [Autorização](plan-approval.json)

O commit de R1 e R2 é `f775d3185b8a753e1d2c9b08ce7624c91601d02b`. O invólucro da arena tem SHA-256 `61890853274a60494c37b2af974aed447b778353fe4cbf677a8b7d44ed2a78bc`, o script da unidade tem SHA-256 `66457f8df82fd410f48dcdffde9c8e5287f59b3ab0c98165bdfde2c6848c1a9d` e a unidade tem SHA-256 `e52c069c83a6a30c39b29f3154425f9594c345989f57118c911b5eb02e6f9ec3`. A evidência de transições tem SHA-256 `3825b59879b552b83feb08593bb9cd424c78b266836014f450fce7d800bb6544`. A unidade regista o SHA do plano antes de qualificar as posições privadas de N6 e grava a prova de qualificação antes da primeira decisão. Os totais e hashes dessa qualificação entram no relatório.
