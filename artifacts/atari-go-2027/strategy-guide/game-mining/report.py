import json
from pathlib import Path
D=Path(__file__).parent;s=json.loads((D/'stats.json').read_text());ex=json.loads((D/'examples.json').read_text());out=[]
def w(x=''):out.append(x)
def rate(n,d):return f'{n}/{d} ({100*n/d:.1f}%)' if d else '—'
def val(c,k):return c.get(k,0)
w('# Mineração de partidas: Atari Go 9×9')
w('## Método e validação')
w('Os 17 JSONL da promoção foram reproduzidos desde o tabuleiro vazio, incluindo a abertura prefixada. Implementação independente em `mine.py`: verifica legalidade, alternância, índice e posição antes de cada jogada registada, última jogada, posição final, pedras removidas, vencedor e número de jogadas. Foram reproduzidos **7 050 jogos; 0 discrepâncias**. O restante relatório agrega apenas adjacent-4/5/6 e historical-6 (1 576 partidas, todas terminadas por captura).')
w('Índices de jogada (ply) começam em 0; posição no ply p = depois de p jogadas. Quantis por interpolação linear. Pedras de um grupo podem ocupar várias zonas: a zona é canto se inclui canto, senão borda se inclui primeira linha, senão interior. As categorias são exclusivas. O total de pedras capturadas pode incluir vários grupos. Os resultados completos e distribuições detalhadas estão em `stats.json`.')
w('## Resultados e duração')
w('| Encontro | Jogos | Vitórias motores | Pretas | Brancas | Q1 / mediana / Q3 | ≥60 |')
w('|---|---:|---|---:|---:|---:|---:|')
for k in ['adjacent-6','historical-6','adjacent-5','adjacent-4']:
 m=s['matches'][k];d=m['length'];n=m['games'];eng=', '.join(f'{x}: {y}' for x,y in m['wins_engine'].items());w(f"| {k} | {n} | {eng} | {rate(m['wins_color'].get('1',0),n)} | {rate(m['wins_color'].get('2',0),n)} | {d['q1']} / {d['median']} / {d['q3']} | {rate(d['ge60'],n)} |")
w('A proporção de vitórias das pretas descreve estes emparelhamentos; não isola uma vantagem causal da cor nem controla o motor e a abertura.')
w('## Como terminam')
w('A cadeia final conta a captura e recua pelas jogadas sucessivas do vencedor enquanto cada uma deixa algum grupo adversário em atari; pode mudar de grupo e não demonstra uma escada. Duplo atari: ≥2 grupos em atari imediatamente antes da última jogada do derrotado. Sem extensão direta: existe exatamente um desses grupos e jogar na sua única liberdade é ilegal ou deixa o grupo com ≤1 liberdade, sem capturar. Não implica que outras jogadas não possam salvar; essas são examinadas separadamente.')
w('Uma resposta segura é uma jogada legal que captura de imediato ou deixa **nenhum** grupo próprio em atari. «Ignorou resposta segura» requer atari anterior, existência de resposta segura e jogada efetiva insegura; apenas verifica a última resposta. Autoatari refere-se ao grupo que inclui a pedra acabada de colocar. Zugzwang estrito aqui significa que, nessa posição, existe pelo menos uma jogada legal e todas as legais criam autoatari no grupo jogado, sem captura imediata. Estes indicadores podem sobrepor-se.')
w('| Amostra | n | 1 pedra | 2–4 pedras | ≥5 pedras | Canto | Borda sem canto | Interior | Cadeia ≥3 | Duplo | Sem extensão direta | Autoatari final | Ignorou segura | Sem resposta segura | Zugzwang estrito |')
w('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|')
for k in ['adjacent-6','historical-6','adjacent-5','adjacent-4','overall','c6_defeats_adjacent-6','c6_defeats_historical-6','c6_defeats']:
 c=s['endings'][k];n=c['captures'];sizes={int(x.split('_')[-1]):v for x,v in c.items() if x.startswith('captured_stones_')};seq={int(x.split('_')[-1]):v for x,v in c.items() if x.startswith('chain_')};nums=[sizes.get(1,0),sum(v for z,v in sizes.items() if 2<=z<=4),sum(v for z,v in sizes.items() if z>=5),val(c,'zone_corner'),val(c,'zone_edge_noncorner'),val(c,'zone_interior'),sum(v for z,v in seq.items() if z>=3),val(c,'double_atari'),val(c,'single_no_direct_escape'),val(c,'last_move_self_atari'),val(c,'ignored_available_safe_response'),val(c,'no_safe_response'),val(c,'zugzwang_self_atari_only')];w('| '+k+' | '+str(n)+' | '+' | '.join(rate(a,n) for a in nums)+' |')
w('«Sem resposta segura» refere-se apenas à posição imediatamente anterior à última jogada, quando a derrota pode já ser inevitável; não é sinónimo de zugzwang. O teste de extensão ignora capturas a distância, mas o teste de respostas seguras inclui-as. Capturas simultâneas de vários grupos: '+str(s['endings']['overall'].get('captured_groups_2',0))+'; o tamanho indicado é o total de pedras.')
w('## Derrotas do candidato N6')
for k in ['adjacent-6','historical-6','overall']:
 d=s['c6_defeat_lengths'][k];c=s['endings']['c6_defeats' if k=='overall' else 'c6_defeats_'+k];n=c['captures'];w(f"- {k}: {n} derrotas; N6 pretas {rate(val(c,'loser_color_1'),n)}, brancas {rate(val(c,'loser_color_2'),n)}; duração Q1/mediana/Q3 {d['q1']}/{d['median']}/{d['q3']}, ≥60 {rate(d['ge60'],n)}.")
w('Predominam capturas de grupos que tocam a primeira linha e falta de extensão direta. Os dados não distinguem automaticamente escadas genuínas de redes, nem demonstram uma corrida ganha por exatamente uma liberdade; não atribuímos esses nomes sem análise de variantes.')
w('## Indicadores de forma')
w('Em cada posição sobrevivente, compara-se cada lado com o adversário; para «mais» e «menos» há uma observação por jogo sem empate, e o numerador é a vitória desse lado. Nos empates contam-se ambos os lados, logo 50% por construção. Liberdades totais são distintas por cor; uma interseção pode ser liberdade de ambas. As partidas terminadas antes da posição são excluídas, criando viés de sobrevivência. O conjunto mistura forças e cores.')
w('| Depois de p jogadas | Grupo mais fraco: mais liberdades | Menos grupos | Mais pedras 1.ª linha | Mais pedras 2.ª linha | Mais liberdades distintas |')
w('|---:|---:|---:|---:|---:|---:|')
for p in ['8','12','16','20','30']:
 f=s['shape'][p];keys=['weakest_liberties_more','groups_fewer','first_line_more','second_line_more','distinct_liberties_more'];w('| '+p+' | '+' | '.join(rate(f[k]['wins'],f[k]['n']) if k in f else '—' for k in keys)+' |')
a=s['first_atari'];t=s['nonterminal_atari'];w(f"O jogador que deu o primeiro atari ganhou em {rate(a['first_atari_player_won'],a['games_with_atari'])}. Entre {t['nonterminal_atari_moves']} jogadas de atari que não integram a cadeia contínua que termina na captura, quem as jogou perdeu em {rate(t['nonterminal_atari_player_lost'],t['nonterminal_atari_moves'])}. A unidade é jogada, não partida; a mesma partida contribui várias vezes, e atari não terminal não equivale a erro: pode forçar uma boa resposta.")
w('## Onde jogam N5 e N6 no início')
w('Jogadas registadas nos índices 4–12 inclusive, depois das aberturas predefinidas. Relação com pedras adversárias: prioridade contacto ortogonal, diagonal, salto ortogonal de uma casa, mais longe. As percentagens usam jogadas, não partidas; o resultado é conhecido apenas a posteriori.')
w('| Motor / resultado | n jogadas | 1.ª | 2.ª | 3.ª | 4.ª | 5.ª | Contacto | Diagonal | Salto | Mais longe |')
w('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|')
for k in ['c5_all','c5_winner','c5_loser','c6_all','c6_winner','c6_loser']:
 c=s['opening_moves'][k];n=c['n'];keys=['line_1','line_2','line_3','line_4','line_5','contact','diagonal','one_point_gap','farther'];w('| '+k+' | '+str(n)+' | '+' | '.join(f'{100*val(c,x)/n:.1f}%' for x in keys)+' |')
w('## Exemplos: derrotas de N6')
w('Cada diagrama mostra a posição imediatamente antes do ply indicado; X = pretas, O = brancas. «Sequência» começa nesse ply, com a cor indicada; a lista completa inclui a abertura. Os nomes de ficheiro e chaves identificam a partida de origem. A ausência de resposta segura é verificada apenas antes da penúltima jogada, não no diagrama inicial.')
for no,e in enumerate(ex,1):
 w(f"### {no}. {e['source']} — `{e['key']}`")
 out[-1]+=f" — ply {e['criticalPly']}, jogam {'pretas' if e['sideToMove']==1 else 'brancas'}, {e['patternClass']}, cadeia {e['chainLength']}"
 w('```');w('  A B C D E F G H I');p=e['position81'];
 for r in range(9):w(str(9-r)+' '+' '.join({ '0':'.','1':'X','2':'O'}[c] for c in p[9*r:9*r+9]))
 w('```');w('Posição 81: `'+p+'` — partida completa: '+', '.join(e['movesHuman']));w('Sequência: '+', '.join(e['continuationHuman'])+'.')
 groups='; '.join(', '.join(g) for g in e['finalAtariGroups']) or 'nenhum';w('Na última resposta, os grupos em atari ocupavam '+groups+'; a captura final remove '+', '.join(e['capturedHuman'])+'. '+e['explanation'])
w('## Rules of thumb supported by the data')
f=s['shape']['20'];c=s['endings']['overall'];n=c['captures'];w(f"- Vigia todos os grupos: ter mais liberdades no grupo mais fraco ao fim de 20 jogadas acompanhou vitória em {rate(f['weakest_liberties_more']['wins'],f['weakest_liberties_more']['n'])}.")
w(f"- Atenção às pedras na margem: {rate(val(c,'zone_corner')+val(c,'zone_edge_noncorner'),n)} das capturas atingem um grupo com pedra na primeira linha.")
w(f"- Considera ataris múltiplos e capturas imediatas antes de responder: duplo atari ocorreu em {rate(val(c,'double_atari'),n)} finais; é raro neste conjunto, não uma estimativa geral.")
w(f"- Evita interpretar qualquer atari como bom: {rate(t['nonterminal_atari_player_lost'],t['nonterminal_atari_moves'])} dos ataris fora da cadeia terminal foram feitos pelo futuro derrotado, contados por jogada.")
w('## Caveats')
w('Motores contra motores, aberturas prefixadas e repetidas, forças diferentes e possíveis correlações entre jogos não representam diretamente humanos. São associações descritivas, não causalidade ou prova de vantagem estratégica. A posição crítica escolhida é ilustrativa; nenhuma pesquisa exaustiva de variantes é efetuada antes dela. A classificação de linhas e relações usa prioridades explícitas; não equivale a análise tática profunda. Resultados não controlam cor, abertura, motor ou dependência entre jogadas; n de jogadas não é n de partidas independentes.')
(D/'game-mining.md').write_text('\n'.join(out)+'\n')
print('lines',len(out))
