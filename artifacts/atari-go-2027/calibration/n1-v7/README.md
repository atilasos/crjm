# N1 V7 com pressão tática

Em 144 famílias públicas de desenvolvimento, o V7 marcou **71,2% contra o N1 histórico**
(IC 95% de 67,8–74,6%) e o bot principiante marcou **40,8% contra o V7** (38,2–43,4%).
Cada confronto teve 1.152 jogos a trabalho fixo. O V7 dá mais oportunidades do que a
variante que preferia ataris em um de cada oito sorteios, mantendo a diferença de força
procurada face ao histórico. No confronto com o histórico, a melhoria pareada face ao V6
foi de 8,8 pontos percentuais (5,2–12,3). A pontuação do principiante desceu 1,4 pontos
(IC para a diferença de −5,0 a +2,2 pontos).

## Política

A primeira captura continua a ter prioridade e a abertura vazia mantém o sorteio
uniforme. Com um grupo em atari, o N1 responde com um lance seguro quando existe. Nos
outros turnos, quando há um atari seguro, um em cada doze sorteios tenta dar-lhe
prioridade. Para entrar nesse sorteio, o atari tem de deixar o grupo que joga com pelo
menos três liberdades. Nos restantes turnos o N1 sorteia entre todos os lances seguros.
A procura termina nas ameaças imediatas e deixa espaço para o adversário explorar
ligações ou ameaças no lance seguinte.

## Seleção e confirmação

O rastreio usou as famílias 0–111 do lote público `development`. A pressão de 25%
obteve 79,2% contra o histórico, mas deixou o principiante em 27,9%. A proteção graduada
por fase, baseada na variante V5, deixou o principiante em 31,3%. As duas variantes
com pressão mais leve passaram os alvos no rastreio. A de um em oito obteve 74,1% contra
o histórico e 37,5% para o principiante. A de um em doze obteve 69,6% e 38,8%.

As famílias 112–255 foram reservadas para comparar as duas variantes finalistas,
com quatro sequências de sementes por família e ambas as cores. A variante de um em oito
ficou em 34,98% para o principiante e 73,4% contra o histórico. A de um em doze cumpriu
os dois alvos e foi escolhida. As duas variantes estavam implementadas antes dessa
comparação. Os intervalos reamostram famílias inteiras e descrevem o desenvolvimento
com seleção entre estas duas alternativas.

O duelo direto a 100 ms reais ficou por executar. O lock partilhado da arena esteve
ocupado durante as duas tentativas. Estes resultados medem o comportamento com relógio
fixo. O piloto oficial pode confirmar se o relógio real altera a diferença para o histórico.

| Confronto | Pontuação do primeiro | IC 95% | Pretas | Brancas |
| --- | ---: | ---: | ---: | ---: |
| Principiante–V7 | 40,8% | 38,2–43,4% | 41,5% | 40,1% |
| V7–N1 histórico | 71,2% | 67,8–74,6% | 71,5% | 70,8% |
| N2–V7 | 97,1% | 95,7–98,3% | 97,7% | 96,5% |
| Principiante–V6 | 42,2% | 39,5–44,9% | 43,6% | 40,8% |
| V6–N1 histórico | 62,4% | 58,7–66,2% | 65,1% | 59,7% |

## Verificações

- O V7 fez 320/320 capturas certificadas e 1.535/1.535 capturas imediatas nos jogos.
  Em 47.776 turnos do V7, o árbitro não encontrou uma oferta de captura imediata
  quando havia outra jogada segura.
- As 20 sementes de abertura produziram 11 classes de simetria, tanto no V7 como no V6.
  O N1 histórico produziu duas. As escolhas repetiram-se com a mesma semente.
- Em 992 decisões nas 31 aberturas de desenvolvimento com uma ameaça estável disponível,
  o V7 criou 89 ataris seguros com três ou mais liberdades no próprio grupo. O V6 criou 23.
- Os lances e contadores de N2–N5 coincidiram com os do V6 nas 8.576 decisões verificadas,
  com trabalho fixo e em ambas as versões de regras. Os 14 testes Rust passaram.
- O patch recompilado a partir da revisão V6 `de97dc33` reproduziu os bytes do WASM e do
  glue. O pacote V6 conserva o seu SHA-256 `9fc2c9632935c86ac5b24c8e08d540a60b32f7cdc3c45f3973ed64fc49b89efc`.

## Reproduzir

O WASM candidato fica em `.tmp/atari-n1-v7/pkg-v7` e tem SHA-256
`029b40afecd0d7dc773591c21bd8f136f968ef1fb81406a0ed98c63b342f8fc9`.
Use Rust 1.97.1, wasm-bindgen 0.2.126, Node 24 e os pacotes congelados do V6 e do N1
histórico. Os comandos seguintes usam apenas o corpus e as aberturas de desenvolvimento.

```bash
report=artifacts/atari-go-2027/calibration/n1-v7
scratch=.tmp/atari-n1-v7-repro
mkdir -p "$scratch"
git archive de97dc33 wasm/atari_go_ai | tar -xf - -C "$scratch"
patch -d "$scratch" -p1 < "$report/n1-v7.patch"
CARGO_TARGET_DIR="$PWD/$scratch/target" taskset -c 12 cargo build --offline --locked \
  --manifest-path "$scratch/wasm/atari_go_ai/Cargo.toml" --release --target wasm32-unknown-unknown
taskset -c 12 wasm-bindgen "$scratch/target/wasm32-unknown-unknown/release/atari_go_ai.wasm" \
  --out-dir "$scratch/pkg" --target web --omit-default-module-path
taskset -c 12 node "$report/duels.mjs" "$scratch/pkg" .tmp/atari-n1-v6/pkg-v6 \
  112 144 4 "$scratch/confirm-v7.json"
taskset -c 14 node "$report/parity.mjs" "$scratch/pkg" .tmp/atari-n1-v6/pkg-v6 "$scratch/parity.json"
flock -w 120 --close "/tmp/crjm-atari-go-arena-$(id -u).lock" taskset -c 4 \
  node "$report/duels.mjs" "$scratch/pkg" .tmp/atari-n1-v6/pkg-v6 \
  112 144 1 "$scratch/confirm-h1-timed.json" timed
```

[Patch](n1-v7.patch) · [Resultados e hashes](results.json) · [Pontuações por família, cor e semente](paired-scores.json.gz)
