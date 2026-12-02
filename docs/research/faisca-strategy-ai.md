# Faísca: estratégias e IA

Pesquisa de 18 de setembro de 2026, para a variante 5×6 do 11.º CRJM. A fonte das regras é o [anexo local do campeonato](11crjm-sources/Tabuleiro_Faisca_regras-1.docx). A investigação combina esse documento, a publicação original do autor e literatura de busca em jogos. Os resultados calculados abaixo têm um programa independente de reprodução.

## Conclusão para implementação

A recomendação é procurar vitórias forçadas com **negamax, poda alfa-beta, aprofundamento progressivo e tabela de transposições**, usando as reservas exatas dos dois jogadores. Nos finais, procurar até ao fim. Nas posições que excedam o orçamento, escolher pela última pesquisa completamente terminada e identificar a avaliação como heurística. A poda alfa-beta preserva o resultado minimax da árvore pesquisada; uma avaliação de folhas não terminais continua a ser uma estimativa. [Knuth e Moore, 1975](https://www.sciencedirect.com/science/article/pii/0004370275900193)

Não foi localizada uma solução publicada da posição inicial de Faísca nas fontes consultadas. As pesquisas por “Synapse-Ice strategy”, “Synapse-Ice solved” e “Synapse-Ice winning” não forneceram um livro de aberturas demonstrado. Esta é uma limitação da pesquisa, não uma prova de inexistência. A [página do autor](https://web.archive.org/web/20080704121015id_/http://icehousegames.com/contest/icedes-3/synapse-ice/SI.htm) apresenta exemplos táticos, mas não resolve a abertura.

## Regras confirmadas

O anexo atribui o jogo a Joseph Kisenwether, 2005. Há 30 casas e cada jogador dispõe de cinco peças de cada distância, 1, 2 e 3. Só a primeira colocação permite escolher livremente a origem. Depois, a origem é o destino da seta anterior. A nova seta tem de terminar numa casa vazia. Perde quem não conseguir jogar. [Anexo, material e regras 1–4](11crjm-sources/Tabuleiro_Faisca_regras-1.docx)

A [Looney Labs](https://www.looneylabs.com/content/synapse-ice) identifica o mesmo autor, ano, tabuleiro e inventário para Synapse-Ice. O seu [resumo das regras](https://www.looneylabs.com/pyramids-rules) confirma a escolha obrigatória da casa seguinte e a distância exata de cada peça. As decisões abaixo mantêm a variante do campeonato.

As quatro direções ortogonais e a possibilidade de saltar casas ocupadas estão implementadas em [logic.ts](../../src/games/faisca/logic.ts). O anexo não contém a expressão “sem diagonais”; a interpretação ortogonal é corroborada pela enumeração de opções do primeiro exemplo do autor. A abertura também tem de apontar para uma casa vazia, expressamente no original. A [nota regulamentar existente](11crjm-2026.md#faísca) documenta a comparação dos diagramas; a fonte primária é o [original de Kisenwether](https://web.archive.org/web/20080704121015id_/http://icehousegames.com/contest/icedes-3/synapse-ice/SI.htm).

## Deduções matemáticas das regras

Estas conclusões são deduções desta investigação, baseadas no [anexo](11crjm-sources/Tabuleiro_Faisca_regras-1.docx) e verificáveis na [legalidade e transição de estado](../../src/games/faisca/logic.ts).

1. Cada jogada ocupa exatamente uma casa antes vazia e exige outra casa ainda vazia como destino. Uma partida tem, por isso, **no máximo 29 colocações**. Com `E` casas vazias, restam no máximo `E−1` colocações. Não há ciclos de estado nem empates por repetição.
2. O passado só afeta o futuro pela ocupação, casa obrigatória, reservas e jogador a mover. A cor, orientação e tamanho desenhados nas peças antigas não voltam a participar na legalidade, desde que as reservas já tenham sido calculadas. Uma máscara de 30 bits pode representar a ocupação durante a busca.
3. Uma chave de transposição precisa das seis contagens de reservas. O mesmo tabuleiro e a mesma casa obrigatória podem ter resultados diferentes quando falta uma distância. Pode guardar reservas relativas ao jogador a mover e ao adversário, trocando-as depois de cada jogada.
4. Uma reflexão horizontal, vertical ou uma rotação de 180° preserva direções ortogonais e distâncias. São simetrias válidas para verificação ou redução de estados, se transformar também a casa obrigatória e a jogada. Uma rotação de 90° não preserva este tabuleiro 5×6.
5. Depois da abertura existem no máximo 12 combinações de distância e direção, antes de excluir bordos, ocupação e reservas. As cadeias forçadas e os finais justificam tentar pesquisa exata, sem que esse limite torne toda a abertura barata.

### Porque um emparelhamento fixo não resolve imediatamente o jogo

Sem a limitação das reservas, a trajetória corresponde a *undirected vertex geography*: move-se um marcador para uma casa livre e elimina-se a casa de onde saiu. O teorema 1.1 de Fraenkel, Scheinerman e Ullman caracteriza esse jogo por emparelhamentos máximos. Essa versão não tem inventários próprios de cada jogador. [Artigo de 1993, p. 372, texto indexado](https://core.ac.uk/download/pdf/82376548.pdf), [registo dos autores no Weizmann](https://weizmann.esploro.exlibrisgroup.com/esploro/outputs/journalArticle/UNDIRECTED-EDGE-GEOGRAPHY/993267554803596)

Há uma obstrução concreta a copiar a resposta “jogar sempre para a outra casa do par”. Um emparelhamento perfeito das 30 casas contém 15 arestas. Para poder usar todas com o inventário inicial, teria de conter exatamente cinco arestas de cada distância. Isso é impossível, pela seguinte prova própria a partir do [inventário regulamentar](11crjm-sources/Tabuleiro_Faisca_regras-1.docx):

- Pinte o tabuleiro em xadrez; há 15 casas de cada cor.
- Distâncias 1 e 3 ligam cores opostas; distância 2 liga casas da mesma cor.
- Se `k` pares ligam cores opostas, sobram `15−k` casas de cada cor para emparelhar entre si. Esse número tem de ser par, logo `k` é ímpar.
- Cinco pares de distância 1 e cinco de distância 3 dariam `k=10`, contradizendo essa condição.

Isto exclui aquele certificado de emparelhamento com capacidade para todas as arestas. Não exclui estratégias adaptativas de emparelhamento, nem demonstra quem vence a abertura. Também não permite atribuir a Faísca uma classe de complexidade só porque outro jogo de Geography pertence a essa classe.

## Estratégias a usar e a testar

As duas primeiras recomendações são táticas exatas; as restantes são hipóteses de avaliação para posições cuja busca não chegou ao fim. Derivam das [regras de legalidade](../../src/games/faisca/logic.ts), não de uma alegada tabela universal de valores de casas.

| Prioridade | Estratégia | Aplicação na IA | Limite |
| --- | --- | --- | --- |
| 1 | Mandar o adversário para uma casa sem saída | Gerar respostas com as reservas dele depois de ocupar a origem; zero respostas é vitória | Vitória demonstrada de um lance |
| 2 | Recusar uma jogada que permite ao adversário ganhar já | Examinar todas as respostas adversárias; preferir uma alternativa que não ofereça esse desfecho | Não evita uma derrota forçada mais longa |
| 3 | Calcular sequências de resposta única | Continuar a busca nas cadeias forçadas e nos finais | A paridade só é conclusiva depois de provar a cadeia |
| 4 | Reduzir saídas adversárias | Ordenar destinos por mobilidade adversária crescente | Uma única saída pode ser vencedora para ele |
| 5 | Preservar distâncias úteis | Considerar as reservas restantes e a variedade de distâncias ainda utilizáveis | Guardar sempre peças de distância 3 não é uma regra vencedora |
| 6 | Manter respostas próprias após a réplica | Avaliar os destinos que o adversário pode escolher, dando peso às piores respostas | A média das respostas não substitui minimax |

“Ir para um canto” ou “ir para o centro” não é um objetivo suficiente. Os saltos atravessam peças e as reservas alteram as saídas. A decisão relevante é a resposta legal disponível naquela posição. Pela mesma razão, separar visualmente o tabuleiro em regiões não garante regiões independentes: uma seta de distância 2 ou 3 pode atravessar a separação. Deduções das [regras de destino e reservas](../../src/games/faisca/logic.ts).

Para a implementação, recomendo pré-calcular os destinos geométricos e filtrar ocupação e reservas na busca. A tabela deve distinguir valores exatos de limites inferior e superior produzidos pelos cortes alfa-beta. Uma iteração interrompida não deve substituir a melhor jogada da última iteração completa. Estas são recomendações de engenharia para aplicar a busca correta do artigo de [Knuth e Moore](https://www.sciencedirect.com/science/article/pii/0004370275900193), não resultados medidos de força.

## Resultados exatos do exemplo oficial

O exemplo do autor mostra escolhas que perdem, escolhas que forçam vitória e uma cadeia sem alternativas. Reconstruí o exemplo do anexo e resolvi os finais por enumeração recursiva sem heurística. As coordenadas seguintes usam `a–f`, `1–5`, com a linha 1 em baixo. A sequência de 20 colocações termina com `b3` ainda vazia e obrigatória. [Anexo, figura](11crjm-sources/Tabuleiro_Faisca_regras-1.docx), [original, “Sample Play”](https://web.archive.org/web/20080704121015id_/http://icehousegames.com/contest/icedes-3/synapse-ice/SI.htm)

```text
f3 c3 c1 f1 f2 c2 c5 f5 f4 c4 a4 a2 a5 b5 b4 d4 d1 e1 b1 b2 b3
```

Resultados calculados pelo programa abaixo, executado em 18-09-2026. Uma “jogada” na coluna final é a colocação de um só jogador, contando a partir da posição indicada. O vencedor encurta a vitória e o perdedor prolonga a derrota.

| Posição | Reservas de quem joga / adversário, distâncias 1,2,3 | Escolhas | Resultado com resposta perfeita |
| --- | --- | --- | --- |
| `b3` | `[2,3,0] / [1,3,1]` | `a3`; `d3` | Ambas perdem; derrota em 2 ou 6 jogadas, respetivamente |
| Após `b3→d3` | `[1,3,1] / [2,2,0]` | `d2` ou `d5` | Ambas ganham em 5 jogadas |
| Mesma posição | Mesmas reservas | `a3`; `e3` | Perdem em 2 ou 4 jogadas, respetivamente |
| Após `d3→e3` | `[2,2,0] / [0,3,1]` | `e2` ou `e5` | Ambas ganham em 3 jogadas |
| Mesma posição | Mesmas reservas | `e4` | Perde em 4 jogadas |

Estes finais demonstram por que contar somente saídas não basta. Por exemplo, em `d3` existem duas jogadas vencedoras e duas perdedoras. Também mostram que escolher `b3→d3` pode prolongar a partida sem transformar uma posição perdida numa vitória. A classificação depende de todas as respostas, como calculado abaixo.

### Reprodução independente

Executar com Python 3. O programa usa apenas a biblioteca padrão, não importa o motor de produção e guarda todos os resultados exatos em memória. A execução observada visitou 64 estados distintos.

```python
from functools import cache

path = 'f3 c3 c1 f1 f2 c2 c5 f5 f4 c4 a4 a2 a5 b5 b4 d4 d1 e1 b1 b2 b3'.split()
def cell(s): return (int(s[1]) - 1) * 6 + ord(s[0]) - ord('a')
def name(i): return chr(ord('a') + i % 6) + str(1 + i // 6)
def distance(i, j): return abs(i // 6 - j // 6) + abs(i % 6 - j % 6)
edges = {
    i: [(j, distance(i, j)) for j in range(30)
        if (i // 6 == j // 6 or i % 6 == j % 6) and 1 <= distance(i, j) <= 3]
    for i in range(30)
}
mask = 0
reserves = [[5, 5, 5], [5, 5, 5]]
for turn, (a, b) in enumerate(zip(path, path[1:])):
    a, b = cell(a), cell(b)
    reserves[turn % 2][distance(a, b) - 1] -= 1
    mask |= 1 << a

def children(mask, current, own, other):
    for target, length in edges[current]:
        if not (mask >> target) & 1 and own[length - 1]:
            remaining = list(own)
            remaining[length - 1] -= 1
            yield target, (mask | (1 << current), target, other, tuple(remaining))

@cache
def solve(mask, current, own, other):
    outcomes = []
    for _, child in children(mask, current, own, other):
        opponent_wins, plies = solve(*child)
        outcomes.append((not opponent_wins, plies + 1))
    if not outcomes:
        return False, 0
    wins = [plies for win, plies in outcomes if win]
    return (True, min(wins)) if wins else (False, max(n for _, n in outcomes))

state = (mask, cell('b3'), tuple(reserves[0]), tuple(reserves[1]))
for next_target in ['d3', 'e3', None]:
    print(name(state[1]), state[2:], solve(*state))
    options = list(children(*state))
    for target, child in options:
        win, plies = solve(*child)
        print(' ', name(target), 'wins:', not win, 'plies:', plies + 1)
    if next_target:
        state = next(child for target, child in options if target == cell(next_target))
print(solve.cache_info())
```

## Como avaliar a IA construída

Estas são condições de validação propostas, não alegações de testes já concluídos:

- Reproduzir o exemplo oficial e exigir uma das jogadas vencedoras quando existem. Em posições perdidas, não apresentar a avaliação como vitória.
- Comparar o motor com um solver independente em finais gerados por partidas legais, incluindo inventários esgotados por distância. Medir preservação da classe vitória/derrota, além de legalidade.
- Jogar contra o motor anterior com orçamento igual, aberturas fixas emparelhadas e troca dos lados. Registar número de partidas, sementes, vitórias, tempo e profundidade. Taxa contra o aleatório não demonstra vantagem contra a IA anterior.
- Verificar estado terminal, ausência de mutação da entrada, retorno de uma jogada legal quando o orçamento termina e respeito dos saltos sobre casas ocupadas.

A referência inicial observada em `f49975c` era um motor de nível 2 com orçamento normal de 120 ms, profundidade máxima 10 e `legal.length` nas folhas não terminais. O nível 1 escolhia uma jogada aleatória com semente. A cópia preservada para comparação está em [faisca-mobility.ts](../../scripts/baselines/faisca-mobility.ts); só foram ajustados os caminhos dos imports.

## Implementação e avaliação concluídas

O [motor N2](../../src/games/faisca/ai/engine.ts) aplica a pesquisa recomendada: máscara de ocupação, reservas relativas ao jogador a mover, destinos pré-calculados, tabela de transposições limitada a 100 000 entradas por pedido, alfa-beta e aprofundamento até ao limite de casas vazias. Continua cadeias de resposta única para além do horizonte nominal. Verifica vitórias imediatas mesmo nas folhas e prepara uma alternativa tática antes da pesquisa, para orçamentos muito curtos. Só publica a escolha de uma iteração completamente terminada. O motor permanece integrado no worker já utilizado pelo jogo e pelo tutor; N2 conserva o orçamento normal de 120 ms. [Implementação](../../src/games/faisca/ai/engine.ts), [worker](../../src/games/faisca/ai/faisca.worker.ts)

Nas folhas não resolvidas, a avaliação combina quantidade de jogadas, variedade de distâncias em reserva e pressão sobre as saídas do adversário. Os pesos são heurísticos. A gestão de reservas usa sobretudo a disponibilidade de cada distância; não há uma tabela aprendida de valores das peças nem livro de aberturas. Os resultados seguintes medem o conjunto das alterações, não isolam a contribuição de cada heurística. [Implementação](../../src/games/faisca/ai/engine.ts)

### Confronto com a IA anterior

Executado isoladamente em Bun 1.3.14, semente `18092026`, **50 partidas**, 25 aberturas emparelhadas, lados alternados, orçamento de **120 ms para ambos os motores**. A abertura de cada par é escolhida pelo programa e repetida com os papéis trocados. Resultado: **48 vitórias da nova IA e 2 da anterior**, sem jogadas ilegais. É uma amostra contra uma referência específica, não uma prova de jogo perfeito. [Resultados e todas as jogadas](../../artifacts/faisca-strategy-arena/seed-18092026-120ms.json), [programa de confronto](../../scripts/faisca-strategy-arena.ts)

| Medida | Nova IA | IA anterior |
| --- | ---: | ---: |
| Vitórias | 48 | 2 |
| Tempo mediano por decisão | 1,55 ms | 14,07 ms |
| Tempo p95 | 120,05 ms | 120,04 ms |
| Tempo máximo observado | 126,06 ms | 120,16 ms |
| Profundidade nominal mediana | 11 | 9 |
| Profundidade nominal máxima | 18 | 10 |

Os tempos são os medidos neste ambiente; o limite de tempo é cooperativo e pode ser ligeiramente ultrapassado por execução/GC. As cadeias forçadas podem ultrapassar a profundidade nominal. As posições efetivamente avaliadas por cada motor diferem entre partidas. A semente reproduz as aberturas e desempates, mas tempos de execução diferentes podem alterar a profundidade alcançada e as escolhas. [Dados do confronto](../../artifacts/faisca-strategy-arena/seed-18092026-120ms.json), [pesquisa](../../src/games/faisca/ai/engine.ts)

### Validação de 18 de setembro de 2026

- Os [testes do motor](../../src/games/faisca/ai/engine.test.ts) verificam as escolhas do exemplo oficial, 120 finais sintéticos com reservas assimétricas e finais obtidos em partidas legais. Um solver independente, construído apenas com as regras públicas e sem a representação ou heurística da IA, verifica a classe vitória/derrota. Também se verificam estado terminal, entrada sem mutações e orçamento mínimo.
- Suite completa: **580 testes passaram, zero falhas**, em 72 ficheiros. [Registo](../../artifacts/faisca-strategy-arena/validation.json)
- Build com `--skip-wasm`: passou, incluindo o bundle do worker e o controlo de traduções. Não há alterações aos motores WASM. [Resumo de validação](../../artifacts/faisca-strategy-arena/validation.json)
- TypeScript 5.9.3: **714 diagnósticos na base e na versão alterada**, sem diagnósticos novos por ficheiro, código e mensagem. A base foi extraída do commit `f49975c07fe5d1a1d9f0ba054da618a5e01872df` e verificada com as mesmas dependências. [Comparação](../../artifacts/faisca-strategy-arena/validation.json)
- Browser real através do Agent Browser Hub, perfil `research`: quatro partidas completas, N1/N2 × dois lados, reprodução legal do tabuleiro e zero erros de página. A sessão foi fechada no final. Isto testa a integração, não constitui uma medição de força contra humanos. [Resultado](../../artifacts/faisca-strategy-arena/browser.json), [percurso](../../scripts/faisca-strategy-browser.ts)

### Repetir

```bash
bun install --frozen-lockfile
bun test src/games/faisca
# Executar isoladamente, sem outro teste ou arena a disputar CPU:
SEED=18092026 GAMES=50 BUDGET_MS=120 bun run scripts/faisca-strategy-arena.ts
bun run build -- --skip-wasm
```

Para o teste de browser, iniciar a app local e uma sessão Agent Browser Hub; obter o CDP dessa sessão e executar o percurso abaixo. Fechar a sessão Hub no final. O percurso só liga a um browser existente.

```bash
bun build scripts/faisca-strategy-browser.ts --target=node --packages=external --outfile=node_modules/.cache/faisca-strategy-browser.mjs
HUB_CDP_URL=http://127.0.0.1:PORTA_CDP BASE_URL=http://127.0.0.1:PORTA_APP node node_modules/.cache/faisca-strategy-browser.mjs
```

## Acesso às fontes

O DOCX foi lido diretamente através de `word/document.xml`. O original do autor foi recuperado por HTTP do Internet Archive, captura de 04-07-2008; o extrator web falhou, mas o endereço com `id_` devolveu HTTP 200. Para Geography, o texto indexado do artigo permitiu ler o teorema 1.1; a tentativa de abrir diretamente a cópia CORE devolveu 404. O registo institucional confirma autoria e publicação. Não foi necessária uma sessão de browser real. Nenhuma fonte consultada fornece uma prova de jogo perfeito para a variante Faísca 5×6 com estas reservas.
