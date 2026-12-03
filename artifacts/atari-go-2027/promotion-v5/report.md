# Resultado da prova reservada do Atari Go V5

**Promoção V5 reprovada pelo critério de acessibilidade do N1.** O bot de referência marcou **21,88%** contra N1 V5 em 64 pares (IC 95% de 14,84% a 28,91%), abaixo dos **25%** exigidos na estimativa pontual. Contra N1 histórico marcou 62,50% (IC 95% de 54,69% a 70,31%). Aplicou-se a via geral fixada no piloto. [Pré-registo](preregistration.md) · [Aprovação do plano](plan-approval.json)

A unidade concluiu os 17 confrontos e os dois perfis táticos em **5 h 04 min 49 s**. O árbitro revalidou 5.466 jogos e 2.160 decisões táticas, com zero erros de motor. Houve 167 jogos com pelo menos 70 meios-lances e zero empates por reserva esgotada. Passaram os restantes critérios da arena.

## Força por nível

Os scores contam um ponto por vitória e meio ponto por empate. Entre parênteses está o IC bilateral de 95% por bootstrap de famílias emparelhadas. Os critérios de superioridade exigem pelo menos 60% e limite inferior acima de 50%. No perfil lento exige-se uma estimativa pontual acima de 50%.

| Nível | Contra o nível anterior | Contra o histórico | Contra o anterior no perfil lento |
| --- | --- | --- | --- |
| N1 | — | 66,41% (62,81% a 70,00%), 320 pares | — |
| N2 | 96,94% (95,71% a 98,04%), 408 pares | 99,63% (99,14% a 100,00%), 408 pares | 95,83% (91,67% a 98,96%), 48 pares |
| N3 | 91,13% (88,71% a 93,55%), 248 pares | 74,40% (70,54% a 78,27%), 168 pares | 90,63% (84,38% a 95,83%), 48 pares |
| N4 | 67,71% (63,54% a 71,88%), 144 pares | 80,21% (76,04% a 84,38%), 144 pares | 67,19% (59,38% a 75,00%), 32 pares |
| N5 | 64,29% (60,71% a 67,86%), 168 pares | 82,14% (78,57% a 85,71%), 168 pares | 57,81% (50,00% a 65,63%), 32 pares |
| N6 | 73,44% (69,14% a 77,73%), 128 pares | 64,84% (60,94% a 69,14%), 128 pares | — |

Os saltos N1 → N2 e N2 → N3 superaram 85%. O relatório vinculou os exercícios já verificados no portal em computador e telemóvel. [Exercícios por transição](transition-exercises.md)

## Táticas por nível

Passaram os **39 grupos**. Cada grupo usa 24 famílias. Captura imediata (C), defesa imediata (D) e segurança sem atari próprio (S) exigem 24/24. Cadeia de ataris (A), ameaça dupla (T), escada (E) e escolha de atari a sete meios-lances (M) exigem 18/24. O perfil lento abrange os motores locais N1–N5.

| Nível | Acertos no perfil normal | Acertos no perfil lento |
| --- | --- | --- |
| N1 | C 24/24 | C 24/24 |
| N2 | C 24/24 · D 24/24 | C 24/24 · D 24/24 |
| N3 | C 24/24 · D 24/24 · S 24/24 | C 24/24 · D 24/24 · S 24/24 |
| N4 | C 24/24 · D 24/24 · S 24/24 · A 24/24 | C 24/24 · D 24/24 · S 24/24 · A 24/24 |
| N5 | C 24/24 · D 24/24 · S 24/24 · A 24/24 · T 24/24 · E 24/24 | C 24/24 · D 24/24 · S 24/24 · A 24/24 · T 24/24 · E 24/24 |
| N6 | C 24/24 · D 24/24 · S 24/24 · A 24/24 · T 21/24 · E 24/24 · M 24/24 | — |

Os perfis de recurso TypeScript passaram a verificação de competência dos níveis N1–N3. O worker passou os cinco limites de p95 nos dois perfis e o ensaio de trabalho idêntico mediu uma redução de 18,49× em 1.006.912 nós. A diversidade de N1 foi de 11 classes de simetria.

## Reprodução a partir dos diários protegidos

Plano SHA-256 `e071512a1e86c833dce21bb8437cea39ff0274a8bb4fd538d48e5f8f4102becf`. Relatório de arena SHA-256 `02a4a3cfd4f513f31e88b32e011b671ea91b78562765355d742af4053c460f6a`. O diário de acessibilidade do candidato tem SHA-256 `6561781bfa76e4bdc2dd41898b586e92c2a51bd763d6083d931f2dc8a0f51309`. O relatório regista os hashes dos diários de todos os confrontos. O resumo tático tem SHA-256 `f12586c7c4153c0c489519c4423c3554f359008c50f9c8135c133eb49a7432e4`.

Na fase tática lenta, o worker Python dos certificados v2 correu isolado no CPU13 e o avaliador ficou parado no CPU4 no cgroup original. O recibo de 352 certificados sem falhas coincidiu integralmente com o do perfil normal. O avaliador retomou com 2 ms de CPU por período de 10 ms depois de terminar o verificador. SHA-256 do recibo `28a4f8db4ed4860d5d3c0cb12f15498c6e0adee7fd1ac47e3e5342ebb1a9bc1b` e do diário de isolamento `aa3065541923dc6df1bba7d6c5fc0fe0832d61c0c821ee771c0ae9d19a549f25`.

O checkout partilhado recebeu alterações ao invólucro `study.mjs` para suportar outros estudos. A comparação em modo de ensaio confirmou os mesmos quatro conjuntos de trabalhos V5 e o mesmo resultado de verificação do worker. O invólucro do commit `79688bb6`, em vigor quando o relatório foi gravado, tem SHA-256 `cbdef592592dc387f22064a1440c82109fe423afe9b8f0a9ed842208257fe574`.

Na máquina com `study-v5` e os diários originais, o comando abaixo revalida o mesmo lote e grava o relatório. O estado de saída 1 corresponde a `arenaEligible: false`.

```sh
study="$HOME/.local/share/crjm/atari-go-2027/study-v5"
taskset -c 13 node scripts/atari-go-study/study.mjs report --study "$study" \
  --plan-sha256 e071512a1e86c833dce21bb8437cea39ff0274a8bb4fd538d48e5f8f4102becf \
  --transitions "$study/transitions.json"
```
