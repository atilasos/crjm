# Oracle táctico independente do Atari Go (crjm-2027)

Solver exacto C++ (`solver/atari_cert.cpp`), regras de referência Python (`rules_ref.py`: lenta pela
definição + rápida em bitboards), definição executável dos motivos (`motifs.py`), verificador de
certificados independente (`verify_certs.py`), geradores de propostas (`proposals.py`), avaliação
(`evaluate.py`), gerador de partições (`generate_corpus.py`), validação (`validate_corpus.py`,
`selftest.py`, `mutation_test.py`, `mutation_targeted.py`), consulta a motores (`query-engines.mjs`) e
a posições (`oracle.py`). Prova do Lema R em `LEMA-R.md`.

```bash
solver/build.sh                                  # compila atari_cert (g++ >= 11)
python3 scripts/atari-go-certificates/selftest.py             # DRE + diferencial + certificados (≈3 min)
python3 scripts/atari-go-certificates/generate_corpus.py --partition dev|pilot|test|reserve
python3 scripts/atari-go-certificates/verify_certs.py --dir artifacts/atari-go-2027/corpus/pilot --jobs 14
python3 scripts/atari-go-certificates/validate_corpus.py --differential --out artifacts/atari-go-2027/corpus/validation.json
python3 scripts/atari-go-certificates/report_stats.py          # → corpus/PILOT-REPORT.md
python3 scripts/atari-go-certificates/oracle.py classify --history "E5 E4 D5" --hmax 5 --motif ladder
node scripts/atari-go-certificates/query-engines.mjs --items .../pilot/items.jsonl --engine "id=h,kind=wasm,pkg=...,core5=4" --out out.json
```

## Semântica
Ply 1 = lance da raiz. `sig[h-1]` por lance legal da raiz: `W` o jogador força captura em ≤h meios-lances contra
todas as respostas legais; `L` o adversário força captura em ≤h; `O` nenhuma; `U` desconhecido (teto de nós) —
invalida o item. Empate (sem lance legal ou reserva de 40 esgotada em crjm-2027) não é captura. TT exacta por
(tabuleiro, jogador, h); Lema R opcional (`ATARI_CERT_NOLEMMA=1`, `ATARI_CERT_NOCLOSED=1` desligam poda/atalho).
**Nós** = chamadas de procura com h≥3 que não acertam na TT (nem captura imediata); as avaliações de folha
(`evals`) são reportadas à parte. Teto: 200 000 nós por posição (todas as fases/horizontes).

## Motivos (IDs do arena) e definição (ver `motifs.py`)
`immediate-capture` (N1), `immediate-defense` (N2: atari próprio, sem captura), `quiet-safety` (N3: sem atari próprio,
≥3 lances que oferecem captura), `atari-chain` (N4: defesa PREVENTIVA única que sobrevive ao 4.º meio-lance; ≥2
alternativas no crivo de 2 meios-lances, restantes perdem por atari seguido de captura), `double-threat` (N5: 1.º
lance prepara, variante com atari duplo no 3.º meio-lance, captura no 5.º), `ladder` (N5: 1.º lance atari, fuga
forçada, novo atari ao grupo da fuga; alternativa atacante em atari refutada), `atari-choice` (N6: exactamente um
lance força captura em 7 meios-lances, nenhum em ≤5, ≥1 atari alternativo que falha, crivo ≥2).
Items N4–N6 rejeitados se houver captura imediata ou vitória forçada antes do horizonte; `correctMoves` são TODOS os
lances correctos (guardados por lance com assinatura completa). Os motivos de nível inferior herdam: cada item guarda
`inherited.captureMoves` e `inherited.safeMoves` (lances sem perda imediata).

## Itens (JSONL) — campos para o runner/arena
`id, split, level, motif, family (molde), seqKey, rulesVersion, board (81 .XO, linha 0 = rank 9), boardArray (0/1/2),
toMove (B|W), toPlay (1|2), lastMove, history (lances 0..80, legal, sem capturas), moves[{m,cap,sig}], correctMoves ≡
solutions, solutionLabels, wrongMoves, sieve, inherited, stones, freeIntersections, phase, zone, colour, witnesses,
decoys, solver{nodes,evals,lemmaHits,certNodes,nodeCap}, proposal{seed,index,requestedPhase}, quotaFill, commitment`.
Certificados em `certs.jsonl.gz` (`{id, certificate:{nodes,claims}}`); o verificador recalcula assinaturas e a definição do motivo.

## Partições e selagem

`dev` e `pilot` são públicas e conservam as sementes `20270101` e `20270202`, os ficheiros
originais e os respectivos hashes. O gerador v1 incluía também as sementes de `test` e
`reserve`. O molde dos itens selados era, portanto, reproduzível a partir do código.
Os dados v1 e uma cópia exacta desse gerador ficam no arquivo privado `corpus-sealed-v1-RETIRED`.
O manifesto v1 permanece como registo da geração pública e do piloto.

As partições v2 vivem em `~/.local/share/crjm/atari-go-2027/corpus-sealed-v2/`. O directório
privado é 0700. Cada partição lê uma semente e um sal independentes de 256 bits num ficheiro
0600 em `secrets/`. `commitments/seeds-v2.json` compromete as duas sementes e sais, as famílias
públicas e as fontes antes da primeira proposta. Para cada partição, o compromisso é
`sha256(decimal_da_semente + "|" + sal_hexadecimal)`. Os ficheiros públicos `test-v2.json`
e `reserve-v2.json` registam mais tarde os hashes dos ficheiros e dos itens. O compromisso
por item é `sha256(sal + item JSON canónico)` com chaves ordenadas e sem o campo `commitment`.
O manifesto agregado `TACTICS-MANIFEST-v2.json` liga esses três ficheiros aos relatórios.

A geração usa os mesmos sete motivos, o mesmo solver e as quotas por fase de 20%/40%/40%.
`test` tem 352 itens, com 64 capturas imediatas e 48 itens de cada outro motivo. `reserve`
tem 224 itens, com 32 de cada motivo. Os tetos mantêm-se em 200 000 nós por posição e
10 000 propostas por motivo e partição. Um molde, uma sequência causal ou um tabuleiro
canónico repetido impede a entrada da posição. O gerador verifica as famílias públicas
antes de criar `test` e inclui as famílias de `test` ao gerar `reserve`.

## Gerar e verificar as partições v2

Os comandos seguintes criam um lote uma única vez. Execute a preparação e registe o hash
público antes de executar a primeira geração. Use armazenamento privado persistente.

```bash
private="$HOME/.local/share/crjm/atari-go-2027/corpus-sealed-v2"
retired="$HOME/.local/share/crjm/atari-go-2027/corpus-sealed-v1-RETIRED"
cert=scripts/atari-go-certificates
export PYTHONDONTWRITEBYTECODE=1
install -d -m 0700 "$private"
umask 077
taskset -c 10 python3 "$cert/generate_corpus.py" --prepare-sealed --sealed-root "$private"
```

```bash
for partition in test reserve; do
  taskset -c 10,12,13,14,15 python3 "$cert/generate_corpus.py" \
    --partition "$partition" --jobs 5 --sealed-root "$private" \
    > "$private/$partition-generation.log" 2>&1
done

taskset -c 10,12,13,14,15 python3 "$cert/validate_corpus.py" --sealed-root "$private" \
  --differential --jobs 5 --out "$private/validation-v2.json" > "$private/validation-v2.log" 2>&1
taskset -c 10,12,13,14,15 python3 "$cert/verify_certs.py" \
  --dir "$private/test" --dir "$private/reserve" --jobs 5 \
  --report "$private/verify-test-reserve-v2.json" > "$private/verify-test-reserve-v2.log" 2>&1
python3 "$cert/publish_v2.py" --sealed-root "$private" --retired-root "$retired"
```

O manifesto v2 requer validação estrutural, resolução diferencial sem Lema R nem atalho de
horizonte 3 e verificação independente dos 576 certificados novos. O verificador repete os
historiais e confirma as assinaturas e os lances correctos. Os relatórios públicos têm só
contagens agregadas e hashes. A campanha adopta o manifesto v2 por hash antes da avaliação
final. Os ficheiros v1 ficam disponíveis para auditar a proveniência pública do piloto.

## Limitações de cobertura

`validation-v2.json` dá as contagens de canto, bordo e interior para cada motivo. A cobertura
interior de `double-threat` continua reduzida. No lote v2, são seis de 48 itens de teste e
seis de 32 itens de reserva. Na comparação com o arquivo v1, nenhuma posição canónica se
repete. Alguns moldes e sequências causais coincidem com os do arquivo. O relatório agregado
regista essas contagens. Os restantes limites constam de `TACTICS-MANIFEST-v2.json` e do
relatório público do piloto.
