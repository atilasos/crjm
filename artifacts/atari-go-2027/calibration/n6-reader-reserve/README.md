# Contingência do leitor tático N6

O patch de reserva resolveu os 280 itens públicos de desenvolvimento aos limites fixos de
1.500, 3.000 e 12.000 visitas. Nas ameaças duplas, devolveu 40 vitórias provadas em cinco
meios-lances. Nas escolhas N6, devolveu 40 vitórias provadas em sete meios-lances. Este
resultado serve para decidir se vale a pena testar a contingência caso a prova pública do
candidato congelado falhe ou seja inconclusiva.

## Ordem da procura

O leitor conserva os ataris diretos de três e cinco meios-lances. Uma refutação adversária
provada em três retira o lance da procura seguinte e do conjunto entregue à rede. O leitor
procura então preparações quietas de cinco antes de passar aos ataris de sete. Se os ataris
consecutivos não bastarem, tenta uma preparação quieta no segundo turno do atacante,
depois do atari inicial. Cada prova cobre todas as respostas legais relevantes dentro do
mesmo orçamento. A ordenação testa contra-ataris e extensões de grupos com duas liberdades
antes das outras respostas.

A troca simples de ordem já corrigia as sete ameaças duplas a 3.000 visitas, mas deixava
oito escolhas N6 dependentes da rede. A possibilidade de uma preparação no segundo turno
resolveu as oito escolhas. Ordenar as respostas defensivas conservou as escolhas anteriores
mesmo a 1.500 visitas.

## Resultados e trabalho

| Limite por posição | Leitor congelado | Leitor de reserva | Ameaças duplas congelado / reserva | Escolhas N6 congelado / reserva |
| ---: | ---: | ---: | ---: | ---: |
| 12.000 | 265/280 | 280/280 | 33/40 · 40/40 | 32/40 · 40/40 |
| 3.000 | 265/280 | 280/280 | 33/40 · 40/40 | 32/40 · 40/40 |
| 1.500 | 264/280 | 280/280 | 32/40 · 40/40 | 32/40 · 40/40 |

As sete escolhas antigas em `double-threat` tinham uma vitória real em sete meios-lances,
mas o objetivo desse motivo exigia cinco. Em `atari-choice`, oito posições ainda deixavam
a escolha à rede. O patch conservou todas as decisões anteriormente garantidas em cada
limite. O oráculo C++ confirmou as assinaturas das provas e voltou a resolver as escolhas
alteradas. Passaram ainda três posições sintéticas e quatro testes da leitura de folha do
serviço. O verificador executou a função de folha a partir do seu código, em CPU e sem
importar o servidor ou carregar o modelo.

A 12.000 visitas, o total nos 280 itens subiu de 57.593 para 62.232, cerca de 8%. O p95
baixou de 966 para 748 e o máximo baixou de 1.713 para 1.346. A contagem inclui cada chamada
à prova, mesmo quando a tabela já tem a resposta. O trabalho interno de cada chamada varia.
O teste mediu visitas fixas em CPU 14. A latência de inferência e a força em jogo requerem
as suas próprias provas.

## Reproduzir

O patch aplica-se a `training/atari_go/tactics.py` com SHA-256
`4133dc707ac01eca3ec9d14e9ed209a841ca56e4c82291d870034bd3f891ddbb`.
O módulo depois do patch tem SHA-256
`fee38ccaf76c561f3a0eb583de6711c056a5153a9755e4f70c09d5b6ac208d19`.
Use o solver C++ já compilado e uma instalação local de NumPy 2.5.5.

```bash
report=artifacts/atari-go-2027/calibration/n6-reader-reserve
scratch=.tmp/atari-n6-reader-repro
mkdir -p "$scratch/training/atari_go"
cp training/atari_go/tactics.py "$scratch/baseline.py"
cp "$scratch/baseline.py" "$scratch/training/atari_go/tactics.py"
patch -d "$scratch" -p1 < "$report/reserve.patch"
OPENBLAS_NUM_THREADS=1 PYTHONDONTWRITEBYTECODE=1 taskset -c 14 \
  uv run --offline --no-project --with numpy==2.5.5 python "$report/screen.py" \
  "baseline=$scratch/baseline.py" "reserve=$scratch/training/atari_go/tactics.py"
```

[Resultados, recontagens do oráculo e hashes](results.json) · [Patch de reserva](reserve.patch)
