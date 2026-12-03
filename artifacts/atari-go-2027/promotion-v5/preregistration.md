# Pré-registo da promoção do Atari Go V5

Plano aprovado SHA-256 `e071512a1e86c833dce21bb8437cea39ff0274a8bb4fd538d48e5f8f4102becf`. Registado antes de abrir o lote `heldout`. [Aprovação do orquestrador](plan-approval.json) · [Procedimento de execução](../../../scripts/atari-go-study/README.md)

Potência conjunta mínima estimada de **86,49%**, acima de 80%, sob os efeitos pré-especificados no plano. O dimensionamento usou 24 famílias emparelhadas do piloto por confronto. A amostra reservada fixa **2.720 pares de jogos**, mais um par suplementar sem abertura em cada um dos 13 confrontos normais. Os pares suplementares ficam fora da estimativa de força. A partição tem 2048 famílias comprometidas. O plano ocupa até 408 no perfil normal e até 48 famílias disjuntas no lento.

A estimativa do plano é **3 h 27 min de confrontos**. A janela inicial para a execução completa é de **cerca de 4–5 horas**, incluindo os testes táticos e a verificação de certificados, se esta última puder ser isolada em CPU13 antes das decisões. Se a verificação dos certificados ficar sob a quota lenta, pode acrescentar várias horas. O piloto levou 8 min 14 s a verificar 280 certificados no perfil normal. A partição final tem 352 certificados.

## Configuração fixa

- Regras `crjm-2027`. N1–N5 usam WASM V5 `3d0fff851d0d5e855d0eeffdf5baf3855f67c28077efae72730bd22f3a60b628`, glue `a980e0968a86f108e6095fcfbc533108b9719aa3430a70831f8367b739aabae0` e worker `bbd3dfe808c1f7e7e0634902b50db72566cf28e8f085716ed5868fb9f91335dd`. Orçamentos da UI de 100, 250, 500, 1.000, 2.000 e 2.000 ms em N1 a N6.
- N6 candidato em loopback `18101`, CPU8, CUDA, teto de 2.000 simulações e `leafTactics` desativado. Imagem `sha256:b9d06f94a01ed6d560c5d827a8f884778797b767cc0f873163a0646a8ce45d4c` e checkpoint `ae6b816ed59ff4658d2b9b7d1c0b931c052e15472dbec4bd96365e7eada91d23`.
- Referência publicada do commit `7ec367c7`. N6 histórico em loopback `18100`, CPU6 e CUDA. Imagem `sha256:1687cc4594b6874e51bbbab4dcbec01f926af5a911d383d1530fd5e9279ef35e` e checkpoint `a27901ef01499da222ebe4ef5b4b4323bb5711088e8bcb6a63ac6dc3ce17d651`. Ambos os serviços coincidiram com os manifestos congelados na verificação antes da prova.
- Arena serial na CPU4. No perfil lento, o cgroup limita a CPU a 2 ms em cada período de 10 ms. O worker passou os cinco limites de p95 nos dois perfis e o ensaio de trabalho idêntico mediu 1.006.912 nós com redução de capacidade de 18,49×. N1 apresentou 11 classes de simetria. No percurso real do portal, o p95 quente do Mestre foi 1.550,5 ms em computador e 1.572 ms em telemóvel. [Percurso no portal](../student-journey-real-n6.json)
- Na fase lenta do piloto, a verificação determinística dos certificados foi isolada das decisões cronometradas. Os 280 certificados produziram o mesmo recibo nos dois perfis, com zero falhas. As 912 decisões lentas foram recolhidas na CPU4 sob a quota fixada. A avaliação tática dos dois perfis totalizou 2.160 decisões válidas e os 39 grupos passaram.

## Confrontos e rotas

A via histórica é A (superioridade) nos seis níveis. A acessibilidade segue a regra geral de 25% para o bot de referência frente a N1. No piloto, o bot marcou 35,42% frente ao candidato e 60,42% frente ao histórico. O piloto de N5 contra N4 em CPU limitada deu 52,08%, a margem mais curta acima do limite pontual de 50%.

| Confronto | Sujeito | Adversário | Rota | Pares | Score piloto | IC 95% piloto | Tempo estimado (min) |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: |
| `adjacent-2` | `c2` | `c1` | Superioridade | 408 | 97,92% | 93,75% a 100,00% | 0,0 |
| `adjacent-3` | `c3` | `c2` | Superioridade | 248 | 91,67% | 83,33% a 97,92% | 0,3 |
| `adjacent-4` | `c4` | `c3` | Superioridade | 144 | 62,50% | 54,17% a 70,83% | 0,7 |
| `adjacent-5` | `c5` | `c4` | Superioridade | 168 | 64,58% | 54,17% a 75,00% | 5,8 |
| `adjacent-6` | `c6` | `c5` | Superioridade | 128 | 66,67% | 58,33% a 77,08% | 37,0 |
| `historical-1` | `c1` | `h1` | Superioridade | 320 | 72,92% | 60,42% a 85,42% | 0,1 |
| `historical-2` | `c2` | `h2` | Superioridade | 408 | 97,92% | 93,75% a 100,00% | 3,6 |
| `historical-3` | `c3` | `h3` | Superioridade | 168 | 64,58% | 56,25% a 75,00% | 12,6 |
| `historical-4` | `c4` | `h4` | Superioridade | 144 | 70,83% | 60,42% a 81,25% | 22,0 |
| `historical-5` | `c5` | `h5` | Superioridade | 168 | 72,92% | 62,50% a 83,33% | 58,1 |
| `historical-6` | `c6` | `h6` | Superioridade | 128 | 60,42% | 52,08% a 68,75% | 49,4 |
| `access-candidate` | `beginner` | `c1` | Acessibilidade | 64 | 35,42% | 22,92% a 47,92% | 0,0 |
| `access-historical` | `beginner` | `h1` | Referência de acessibilidade | 64 | 60,42% | 45,83% a 75,00% | 0,0 |
| `slow-2` | `c2` | `c1` | Superioridade no perfil lento | 48 | 97,92% | 93,75% a 100,00% | 0,1 |
| `slow-3` | `c3` | `c2` | Superioridade no perfil lento | 48 | 89,58% | 81,25% a 97,92% | 1,1 |
| `slow-4` | `c4` | `c3` | Superioridade no perfil lento | 32 | 60,42% | 50,00% a 70,83% | 1,3 |
| `slow-5` | `c5` | `c4` | Superioridade no perfil lento | 32 | 52,08% | 45,83% a 60,42% | 13,3 |

Cada grupo tático usa 24 famílias. Os motivos imediatos e a segurança em N3 exigem 24 acertos. As cadeias de ataris de N4, os dois motivos de N5 e a escolha de atari de N6 exigem pelo menos 18 acertos por motivo. Os níveis herdam os critérios dos anteriores. O perfil lento abrange os níveis locais N1 a N5. Para saltos adjacentes acima de 85%, os caminhos dos exercícios foram verificados em computador e telemóvel. [Exercícios por transição](transition-exercises.md) · [Limiares da prova](../../../docs/research/atari-go-11crjm.md#prova-de-força-e-calibração)

## Compromissos SHA-256

| Artefacto | SHA-256 |
| --- | --- |
| Configuração | `57dc82d013920bd961b5f3028ce58f793652863b940550cb77b70e2ced499015` |
| Recibo de dimensionamento | `7a9920320d5c92fc8aa8df68c932cb836f1cef2238e69cfdb0ae2bb3a4b63c96` |
| Runner de estudo | `24bca8fd8f516394ed7ed4e196b733c42ff9984cced56389c71fef36e30af2b3` |
| Runner da arena | `8dbb56d4266d1391df66c05e21c9bfcbb42654ad20a764d26a6b935fd8528e55` |
| Compromisso de aberturas | `26ef121f9d074170e8fa0061e35dd3f2a560b382d55475b744926b4aab7bc5f5` |
| Partição de aberturas `heldout` | `395f15d1f28329260405c26de649bc9fe96139cb5e14b006db86f21ed29507c0` |
| Envelope tático v2 | `50e2e89119e03692237cef9d86f2c5e0c610844ad6961a4f4e2afb585d4325a7` |
| Compromisso tático `test` | `e562fb72cf314b1f5081ef5468cf0f1b1ed8766b1d529d815afd6e07cb5d5191` |
| Táticas do piloto | `953e8caeff19d050b7662e44685123d74d23420023985d4fee66856e8cb7e1fb` |
| Recibo da verificação dos certificados do piloto | `eab610448986c16d67db8a08f0e57c4a17df387fa4967991f1b0fb7e9b81abc2` |
| Diário do isolamento do verificador do piloto | `bc3f24da78be27dce2a26867b13553920de3a0133aee8ada1bdbb174f4696945` |
| Seleção de evidência do worker | `6e83da0de4f8ef6687062248cdc64921c5d100ce246d6aeb2ede8ebd9becb0f9` |
| Worker normal | `d4f6c485514c1a565205a29a8980f1c43d4b0afd93c5bc28969262c4c0993c5d` |
| Worker lento | `88d77c1ab859436ba608bde9f382252c4655a5e0f2985b255737c6b6e4859274` |
| Evidência dos exercícios | `47085a6e4c02d439fe27c9279a0cda9978ec56660ed8613f28a1fa5240bf846a` |

Os hashes dos diários de cada confronto constam do plano privado aprovado. Os compromissos públicos contêm as contagens e os hashes das partições. [Aberturas](../arena/openings-commitment.json) · [Certificados táticos v2](../corpus/TACTICS-MANIFEST-v2.json)
