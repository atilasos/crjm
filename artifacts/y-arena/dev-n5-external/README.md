# Referência independente do N5

A referência UCT/RAVE venceu 100 de 100 partidas contra o N2 Antecipar em 2 de dezembro de 2026. Venceu os 50 jogos de cada lugar, com zero timeouts e zero partidas ilegais ou inacabadas. O critério 5 exigia 60 vitórias. A latência da referência no i5-12600K teve p50 de 20,20 ms e p95 de 24,81 ms. [Plano de avaliação](../../../docs/PLANO-Y-IA.md) · [Relatório de qualificação](qualification.json)

## Agente de referência

O agente usa 2.000 simulações por jogada, com uma semente por decisão. Implementa a conectividade com união de componentes e máscaras dos lados. Usa UCT com estatísticas AMAF por participante e simulações com respostas locais a pontes cortadas. Verifica vitórias imediatas, bloqueios únicos e vitórias forçadas no próximo turno antes da pesquisa. O cálculo usa o grafo do tabuleiro e a regra de troca. A troca muda a cor de cada participante, mantém a pedra colocada e passa o turno. [Implementação](../../../scripts/y-external-reference.ts) · [Código e configuração congelados](reference-freeze.json)

Cada par de desenvolvimento usa o mesmo prefixo legal de três colocações com a ordem dos participantes invertida. O ensaio correu sob o mesmo bloqueio de ficheiro que a arena. A reprodução independente das 100 trajetórias com as regras públicas confirmou as sementes, os vencedores, as 1.589 jogadas da referência com 2.000 simulações e as 1.539 jogadas do N2. Os testes de regras compararam 10.890 estados em 128 trajetórias completas e verificaram os dois vencedores do arquivo. O relatório identifica por SHA-256 o lote de desenvolvimento e o registo completo de decisões, guardados no diretório do avaliador.

## Lotes reservados

O manifesto de 2 de dezembro de 2026 contém seis lotes, dois por tentativa. Cada confronto tem 50 pares com 17 aberturas no canto, 17 no bordo e 16 no interior. Cada lote tático contém uma vitória imediata única, um bloqueio único e uma posição com vitória forçada na segunda jogada do atacante. Os nove casos são posições de partidas reais. O oráculo verifica o bloqueio contra todas as alternativas e verifica uma vitória do atacante após cada defesa legal da ameaça. [Manifesto externo](../commitments/n5-external-ready.json) · [Oráculo](../../../scripts/y-arena-oracle.ts)

O selamento conferiu as assinaturas dos 42 lotes originais e a separação de 1.425 posições canónicas não vazias e 1.692 sementes originais. A seleção externa usa a mesma partição canónica e exclui repetições em todos os lotes, incluindo os de desenvolvimento. As partidas originais com início no tabuleiro vazio partilham a posição inicial por definição. [Gerador dos lotes externos](../../../scripts/y-external-seal.ts)

Os triplos de distâncias aos cantos definem uma bijeção dos 93 pontos do Boardspace. A conversão verificou as 252 arestas e os lados correspondentes. A reprodução completa confirmou os vencedores das duas partidas Stieglitz–aardman, com 29 e 36 colocações. No total, 41 partidas terminaram com a vitória por ligação registada no arquivo. Sete registos ficaram fora do conjunto verificado por falta de vencedor inequívoco ou por comandos fora do subconjunto reconhecido pelo conversor. [Conversor](../../../scripts/y-external-archive.ts) · [Arquivo Boardspace](https://boardspace.net/y/ygames/) · [Grafo do Boardspace](https://github.com/ddyer0/boardspace.net/blob/main/client/boardspace-java/boardspace-games/ygame/YConstants.java) · [Lados no código do Boardspace](https://github.com/ddyer0/boardspace.net/blob/main/client/boardspace-java/boardspace-games/ygame/YBoard.java)

## Comandos do avaliador

Confirme os compromissos com `bun scripts/y-external-seal.ts "$evaluator_dir"`. O diretório contém o manifesto privado original e o subdiretório `boardspace-sources`, com `YConstants.java` e os SGFs arquivados. O comando recusa substituir um lote existente com bytes diferentes.

Para avaliar uma candidatura congelada, indique a tentativa, o manifesto do candidato e o lote. O comando valida o manifesto partilhado antes de reclamar a utilização do lote. Escreve o registo completo no diretório do avaliador e devolve um resumo sem as posições ou sementes reservadas.

```bash
bun scripts/y-external-play.ts held-out --private-dir "$evaluator_dir" \
	--attempt n5-a1 --freeze "$candidate_freeze" --lot reference
bun scripts/y-external-play.ts held-out --private-dir "$evaluator_dir" \
	--attempt n5-a1 --freeze "$candidate_freeze" --lot archive
```
