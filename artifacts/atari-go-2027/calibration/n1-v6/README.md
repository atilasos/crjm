# N1 V6 de contingência

O bot principiante marcou **44,2%** (IC 95% de 40,6–47,8%) contra o V6 em desenvolvimento.
O V6 marcou **62,1%** (57,8–66,2%) contra o N1 histórico. Na mesma amostra, o bot tinha
32,7% contra o V5. O ganho pareado de acessibilidade foi de 11,5 pontos percentuais
(6,5–16,4). Contra o histórico, o V6 perdeu 7,0 pontos face ao V5 (2,0–12,1 de perda).

## Política

O N1 captura de imediato e responde a um atari com um lance seguro sempre que pode. A
abertura vazia continua uniforme. No jogo tranquilo, cada jogada segura recebe três
bilhetes no sorteio. Recebe mais dois se o grupo que colocou ou estendeu ficar com pelo
menos três liberdades. Recebe mais quatro se assim recuperar um grupo que tinha duas
liberdades, e mais um se também criar um atari adversário. Todas as jogadas seguras
continuam possíveis. A política recompensa contar as liberdades do grupo que o aluno
tocou, cuidar de um grupo frágil e reconhecer pressão local.

## Seleção e confirmação

O primeiro rastreio usou 96 famílias públicas de desenvolvimento. A primeira variante
escolhida facilitava o jogo ao principiante, mas marcou 58,3% contra o N1 histórico na
primeira confirmação. Os seus resultados foram usados para afinar novas variantes. A
política final foi escolhida nas famílias 112–255, onde o principiante marcou 43,2% e o
V6 marcou 61,6% contra o histórico. Entre as políticas que atingiram os dois alvos de
estimativa nessa amostra, esta deu mais espaço ao principiante.

A política final foi fixada antes da comparação nas famílias 0–111, disjuntas das 144
usadas para a sua afinação. Os dois conjuntos pertencem ao desenvolvimento público, e
algumas famílias do segundo já tinham sido usadas para explorar variantes anteriores.
Cada família da confirmação teve quatro sequências de sementes, com as cores trocadas
em cada sequência. Os intervalos reamostram famílias, mantendo juntos todos os jogos
da mesma família. A confirmação teve 896 jogos por confronto. A latência e os resultados
do piloto oficial ficam fora destas medições a relógio fixo.

| Confronto | Pontuação do primeiro | IC 95% | Pretas | Brancas |
| --- | ---: | ---: | ---: | ---: |
| Principiante–V6 | 44,2% | 40,6–47,8% | 44,6% | 43,8% |
| V6–N1 histórico | 62,1% | 57,8–66,2% | 64,3% | 59,8% |
| N2–V6 | 98,8% | 97,9–99,6% | 98,7% | 98,9% |
| Principiante–V5 | 32,7% | 29,9–35,5% | 33,3% | 32,1% |
| V5–N1 histórico | 69,1% | 65,6–72,5% | 70,1% | 68,1% |
| Principiante–N1 histórico | 63,2% | 59,5–66,9% | 61,4% | 65,0% |

## Verificações

- O V6 fez 320/320 capturas certificadas no corpus público. Nos jogos da confirmação,
  fez 1.067/1.067 capturas imediatas. Em 44.495 turnos do V6, nenhuma jogada ofereceu
  captura imediata quando existia uma alternativa segura.
- As 20 sementes fixas de diversidade deram 11 classes de simetria, o mesmo que o V5.
  O N1 histórico deu duas classes. As escolhas repetiram-se com a mesma semente.
- Compararam-se os lances e contadores de N2–N5 com os do V5 em 8.576 decisões fixas,
  com duas sementes por posição e em ambas as versões de regras. Todas coincidiram.
  Os 14 testes Rust passaram.
- A reconstrução em scratch a partir do patch reproduziu os bytes do WASM e do glue.
  O pacote V5 conserva o SHA-256 `3d0fff851d0d5e855d0eeffdf5baf3855f67c28077efae72730bd22f3a60b628`.

## Reproduzir

O pacote de trabalho está em `.tmp/atari-n1-v6/pkg-v6`. O WASM tem SHA-256
`9fc2c9632935c86ac5b24c8e08d540a60b32f7cdc3c45f3973ed64fc49b89efc`.
O patch parte da revisão `212e6298`. Use Rust 1.97.1, wasm-bindgen 0.2.126, Node 24 e
os pacotes congelados do V5 e da versão histórica.

```bash
report=artifacts/atari-go-2027/calibration/n1-v6
scratch=.tmp/atari-n1-v6-repro
mkdir -p "$scratch"
git archive 212e6298 wasm/atari_go_ai | tar -xf - -C "$scratch"
patch -d "$scratch" -p1 < "$report/n1-v6.patch"
CARGO_TARGET_DIR="$PWD/$scratch/target" taskset -c 12 cargo build --offline --locked \
  --manifest-path "$scratch/wasm/atari_go_ai/Cargo.toml" --release --target wasm32-unknown-unknown
taskset -c 12 wasm-bindgen "$scratch/target/wasm32-unknown-unknown/release/atari_go_ai.wasm" \
  --out-dir "$scratch/pkg" --target web --omit-default-module-path
taskset -c 13 node "$report/duels.mjs" "$scratch/pkg" .tmp/atari-advanced/v5-pkg \
  0 112 4 "$scratch/confirm-v6.json"
taskset -c 14 node "$report/parity.mjs" "$scratch/pkg" .tmp/atari-advanced/v5-pkg "$scratch/parity.json"
```

[Patch](n1-v6.patch) · [Resultados e hashes](results.json) · [Pontuações por família, cor e semente](paired-scores.json.gz)
