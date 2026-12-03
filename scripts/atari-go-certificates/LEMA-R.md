# Lema R — poda por limite de liberdades (provada e verificada)

Referido em `solver/atari_cert.cpp` (`lemmaApplies`) e reimplementado no verificador (`Verifier.lemma`).

**Enunciado.** Seja Q uma posição com o atacante A a mover e r lances de A disponíveis (h = 2r−1 meios-lances,
r ∈ {2,3,4}). Se (a) todo o grupo do defensor D tem ≥ r+1 liberdades e (b) para cada j = 1..r−1 existem pelo
menos 5(2j−1)+1 *pontos livres* com grau ≥ r−j+1 (ponto livre = vazio, sem nenhuma pedra vizinha; grau = nº de
vizinhos no tabuleiro), então A **não** força captura em h meios-lances.

**Prova.** Estratégia σ de D: no seu j-ésimo lance (depois do j-ésimo lance de A) joga num ponto livre de grau
≥ r−j+1. Existe sempre: antes desse lance foram colocadas 2j−1 pedras e cada pedra destrói no máximo 5 pontos
livres (o próprio e os ≤4 vizinhos); logo sobram ≥ 1 do conjunto exigido em (b). O lance é legal (a pedra nova tem ≥2
liberdades, não captura) e cria um grupo isolado (sem vizinhos) que nunca se funde com outro. Sob σ: (i) nenhum grupo
original de D muda de liberdades por lances de D (os pontos livres não são vizinhos de pedras de D), e cada lance de A
retira-lhe no máximo 1: após k ≤ r lances de A restam ≥ r+1−k ≥ 1 > 0 — sem captura; (ii) a pedra do j-ésimo tenuki
tem ≥ r−j+1 liberdades e A dispõe de r−j lances depois dela: restam ≥ 1 — sem captura. Como D nunca é capturado
em ≤ r lances de A, A não força a captura. ∎ (r ≤ 4 garante que o grau 4 de um ponto interior chega para j ≥ 1.)

**Validação empírica.** `selftest.py` (diferencial 300 posições aleatórias: com/sem Lema R e com/sem atalho h=3) e
`validate_corpus.py --differential` (todos os itens do corpus re-resolvidos sem Lema R nem atalho: 1136/1136 iguais).
No certificado o Lema aparece como nó `[3]`; o verificador recalcula as condições (a) e (b) por si.
