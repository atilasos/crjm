import argparse,collections,json,math
from pathlib import Path
D=Path(__file__).parent
parser = argparse.ArgumentParser(description='Reproduz e analisa os registos da promoção V7.')
parser.add_argument('journals', type=Path, help='Pasta com os registos JSONL da promoção')
FILES = sorted(parser.parse_args().journals.glob('*.jsonl'))
if not FILES:
 parser.error('A pasta indicada não contém registos JSONL.')
FOCUS={'adjacent-6','historical-6','adjacent-5','adjacent-4'}
N=[[j for j in (i-9,i+9,i-1 if i%9 else -1,i+1 if i%9<8 else -1) if 0<=j<81] for i in range(81)]
def groups(b,c):
 seen=set(); out=[]
 for i in range(81):
  if b[i]!=c or i in seen: continue
  st={i}; todo=[i]; seen.add(i); lib=set()
  while todo:
   for j in N[todo.pop()]:
    if b[j]==0: lib.add(j)
    elif b[j]==c and j not in seen: seen.add(j);st.add(j);todo.append(j)
  out.append((st,lib))
 return out
def play(b,i,c):
 if not isinstance(i,int) or not 0<=i<81 or b[i]: return None
 a=b.copy();a[i]=c; captured=set()
 for st,lib in groups(a,3-c):
  if not lib: captured.update(st)
 if captured:
  for x in captured:a[x]=0
 elif not next(lib for st,lib in groups(a,c) if i in st): return None
 return a,captured
def atari(b,c):return [(s,l) for s,l in groups(b,c) if len(l)==1]
def coord(i):return 'ABCDEFGHI'[i%9]+str(9-i//9)
def line(i):return 1+min(i//9,8-i//9,i%9,8-i%9)
def boardstr(b):return ''.join(map(str,b))
def legal_responses(b,c):
 # A safe response removes every current atari, or wins immediately.
 out=[]; safe=[]
 for i in range(81):
  if b[i]:continue
  r=play(b,i,c)
  if r:
   out.append((i,r))
   if r[1] or not atari(r[0],c):safe.append(i)
 return out,safe
def zone(st):
 if any(i in (0,8,72,80) for i in st):return 'corner'
 if any(line(i)==1 for i in st):return 'edge_noncorner'
 return 'interior'
def pct(n,d):return round(100*n/d,2) if d else None
def dist(vals):
 if not vals:return {}
 s=sorted(vals)
 def q(p):
  k=(len(s)-1)*p;lo=int(k);hi=math.ceil(k);return round(s[lo]+(s[hi]-s[lo])*(k-lo),2)
 return {'n':len(s),'min':s[0],'q1':q(.25),'median':q(.5),'q3':q(.75),'max':s[-1],'ge60':sum(x>=60 for x in s)}
def addcounter(d,k):d[k]=d.get(k,0)+1
matches={}; total=0;mismatch=[]; games=[]
for path in sorted(FILES):
 with open(path) as f:
  h=json.loads(next(f));name=h['match']['id']; md=matches[name]={'games':0,'wins_engine':{},'wins_color':{},'results':{},'plies':[],'engines':h['match']}
  for raw in f:
   g=json.loads(raw);total+=1;md['games']+=1;b=[0]*81;hist=[];err=[];allmoves=g['opening']['moves']+[m['move'] for m in g['moves']];winner=None;removed=set()
   for p,i in enumerate(allmoves):
    c=1+p%2
    if p>=len(g['opening']['moves']):
     m=g['moves'][p-len(g['opening']['moves'])]
     if m['ply']!=p or m['side']!=c or m['position']!=boardstr(b) or m['lastMove']!=(allmoves[p-1] if p else None):err.append('log position/turn/lastMove ply '+str(p))
    hist.append(b.copy());r=play(b,i,c)
    if r is None:err.append('illegal '+str(p));break
    b,cap=r
    if cap:
     winner=c;removed=cap
     if p!=len(allmoves)-1:err.append('moves after capture')
   result=g['result'];reason=result['reason'];addcounter(md['results'],reason)
   if reason=='capture' and (winner!=result['winner'] or sorted(removed)!=sorted(result['removed'])):err.append('winner/removed')
   if reason!='capture' and winner is not None:err.append('unexpected capture')
   if boardstr(b)!=g['finalPosition']:err.append('final position')
   if len(allmoves)!=g['plies']:err.append('plies')
   if err:mismatch.append({'source':name,'key':g['key'],'errors':err})
   if result.get('winner') in (1,2):
    w=result['winner'];addcounter(md['wins_color'],str(w));en=h['match']['subject'] if w==g['subjectColor'] else h['match']['opponent'];addcounter(md['wins_engine'],en)
   md['plies'].append(g['plies'])
   if name in FOCUS:games.append((name,g,h,allmoves,hist))
for m in matches.values():m['length']=dist(m.pop('plies'))
stats={'validation':{'games':total,'mismatches':len(mismatch),'details':mismatch,'scope':'all promotion JSONL, opening and logged moves; legal moves, side, pre-move positions, lastMove, final board, result capture/winner/removed, plies'},'matches':matches}
(D/'validation.json').write_text(json.dumps(stats['validation'],indent=2))
if mismatch:raise SystemExit('Validation failed: '+str(mismatch[:3]))
print('Validated',total,'focus',len(games),flush=True)
# Focus analysis. Each feature observation is counted once per game (winner and loser orientation paired).
end={k:collections.Counter() for k in FOCUS|{'overall','c6_defeats','c6_defeats_adjacent-6','c6_defeats_historical-6'}};features={str(p):collections.defaultdict(lambda:[0,0]) for p in (8,12,16,20,30)}; opening=collections.defaultdict(collections.Counter);first=collections.Counter();throw=collections.Counter();examples=[];c6length=collections.defaultdict(list)
for n,(name,g,h,moves,hist) in enumerate(games):
 w=g['result'].get('winner');reason=g['result']['reason']
 if reason!='capture' or w not in (1,2):continue
 L=3-w;last=len(moves)-1; finalbefore=hist[-1]; captured=set(g['result']['removed']); capgroups=[st for st,lib in groups(finalbefore,L) if st & captured]
 # Winner's immediately preceding move and the loser's reply immediately before the final capture.
 prev=last-2; prelast=hist[last-1] if last>=1 else None
 ats=atari(prelast,L) if prelast else [];legal,safe=legal_responses(prelast,L) if prelast else ([],[])
 # A single group has no direct extension that reaches two liberties or wins.
 noescape=False
 if len(ats)==1:
  liberty=next(iter(ats[0][1]));r=play(prelast,liberty,L)
  noescape=not r or (not r[1] and len(next(lib for st,lib in groups(r[0],L) if liberty in st))<=1)
 actual=play(prelast,moves[last-1],L) if prelast else None
 selfatari=bool(actual and not actual[1] and any(moves[last-1] in st and len(lib)==1 for st,lib in groups(actual[0],L)))
 nonresponse=bool(ats and safe and moves[last-1] not in safe)
 zug=bool(legal and all(not r[1] and any(i in st and len(lib)==1 for st,lib in groups(r[0],L)) for i,r in legal))
 chain=0
 for j in range(last,-1,-2):
  if j==last:chain+=1;continue
  after=hist[j+1]
  if atari(after,L):chain+=1
  else:break
 cat={'captures':1,'captured_stones_'+str(len(captured)):1,'captured_groups_'+str(len(capgroups)):1,'zone_'+zone(captured):1,'chain_'+str(chain):1,'double_atari':int(len(ats)>=2),'single_no_direct_escape':int(noescape),'last_move_self_atari':int(selfatari),'ignored_available_safe_response':int(nonresponse),'no_safe_response':int(bool(legal and not safe)),'zugzwang_self_atari_only':int(zug)}
 c6loss=name in {'adjacent-6','historical-6'} and ((w!=g['subjectColor']) if h['match']['subject']=='c6' else (w==g['subjectColor']))
 if c6loss:c6length[name].append(len(moves));c6length['overall'].append(len(moves))
 if c6loss:cat.update({'loser_color_'+str(L):1,'length_ge60':int(len(moves)>=60)})
 for key in [name,'overall']+(['c6_defeats','c6_defeats_'+name] if c6loss else []):end[key].update(cat)
 # shape at snapshot p = after p moves, before ply p
 for p in (8,12,16,20,30):
  if p>=len(hist):continue
  b=hist[p]; a=groups(b,1);z=groups(b,2)
  if not a or not z:continue
  data={1:a,2:z}
  def measures(c):
   gs=data[c]; ss=[i for i in range(81) if b[i]==c]
   return {'weakest_liberties':min(len(l) for s,l in gs),'groups':len(gs),'first_line':sum(line(i)==1 for i in ss),'second_line':sum(line(i)==2 for i in ss),'distinct_liberties':len(set().union(*(l for s,l in gs)))}
  a1=measures(1);a2=measures(2)
  for feat in a1:
   for relation in ('more','fewer','equal'):
    for c in (1,2):
     x,y=(a1[feat],a2[feat]) if c==1 else (a2[feat],a1[feat]); ok=(x>y if relation=='more' else x<y if relation=='fewer' else x==y)
     if ok:
      v=features[str(p)][feat+'_'+relation];v[1]+=1;v[0]+=int(c==w)
 # Atari events exclude final capture, focus opening included.
 events=[]
 for j in range(last):
  c=1+j%2
  if atari(hist[j+1],3-c):events.append((j,c))
 if events:
  j,c=events[0]; first['games_with_atari']+=1; first['first_atari_player_won']+=int(c==w)
  # maximal consecutive winner/same-player atari moves; terminal chain iff final capture follows it.
  for j,c in events:
   k=j
   while k+2<last and atari(hist[k+3],3-c):k+=2
   terminal=(k+2==last and c==w)
   if not terminal:throw['nonterminal_atari_moves']+=1;throw['nonterminal_atari_player_lost']+=int(c!=w)
 # early move lines and relation; only engine-attributed logged moves
 for m in g['moves']:
  p=m['ply']
  if not 4<=p<=12 or m['engine'] not in ('c6','c5'):continue
  b=hist[p];i=m['move'];c=m['side'];op=[j for j in range(81) if b[j]==3-c]
  delta=[(abs(i//9-j//9),abs(i%9-j%9)) for j in op]
  rel='contact' if any(a+b==1 for a,b in delta) else 'diagonal' if (1,1) in delta else 'one_point_gap' if any((a,b) in ((0,2),(2,0)) for a,b in delta) else 'farther'
  for key in [m['engine']+'_all',m['engine']+('_winner' if c==w else '_loser')]:opening[key]['n']+=1;opening[key]['line_'+str(line(i))]+=1;opening[key][rel]+=1
 if c6loss:
  cp=max(0,len(moves)-6);cb=hist[cp];ct='double_atari' if len(ats)>=2 else 'single_no_direct_escape' if noescape else 'other'
  desc=('No momento anterior à última resposta, há '+str(len(ats))+' grupo(s) do lado derrotado em atari; '+('nenhuma jogada legal elimina todos os ataris nem captura.' if not safe else 'existem '+str(len(safe))+' resposta(s) que eliminam os ataris ou capturam.')+' A continuação mostra a captura efetiva; não prova por si só que todas as alternativas anteriores perdem.')
  examples.append({'source':name+'.jsonl','key':g['key'],'movesHuman':[coord(x) for x in moves],'criticalPly':cp,'position81':boardstr(cb),'sideToMove':1+cp%2,'continuationHuman':[coord(x) for x in moves[cp:]],'patternClass':ct,'explanation':desc,'capturedHuman':[coord(x) for x in sorted(captured)],'finalAtariGroups':[[coord(x) for x in sorted(st)] for st,lib in ats],'safeResponsesBeforeLastMove':[coord(x) for x in safe],'chainLength':chain,'_zone':zone(captured),'_chain':chain,'_length':len(moves),'_color':L,'_safe':len(safe),'_self':selfatari,'_zug':zug})
 if n%250==0:print('Analyzed',n,'/',len(games),flush=True)
stats.update({'endings':{k:dict(v) for k,v in end.items()},'c6_defeat_lengths':{k:dist(v) for k,v in c6length.items()},'shape':{p:{k:{'wins':v[0],'n':v[1],'pct':pct(*v)} for k,v in fs.items()} for p,fs in features.items()},'first_atari':dict(first),'nonterminal_atari':dict(throw),'opening_moves':{k:dict(v) for k,v in opening.items()}})
(D/'stats.json').write_text(json.dumps(stats,indent=2,ensure_ascii=False))
# Diverse selection: cycle through scenario/color/zone and match, minimize game length.
selected=[];remaining=sorted(examples,key=lambda e:e['_length']);criteria=[lambda e:e['patternClass']=='double_atari',lambda e:e['patternClass']=='single_no_direct_escape' and e['_zone']!='interior',lambda e:e['_chain']>=3,lambda e:e['_self'],lambda e:e['_safe']>0,lambda e:e['_zone']=='interior',lambda e:e['_zone']=='corner',lambda e:e['_length']>=60]
# Cover rare outcomes first, then add a second example from each matchup.
criteria=[lambda e:e['patternClass']=='double_atari',lambda e:e['_zug'],lambda e:e['_length']>=60,lambda e:e['patternClass']=='single_no_direct_escape' and e['_zone']!='interior',lambda e:e['_chain']>=3,lambda e:e['_self'],lambda e:e['_zone']=='interior',lambda e:e['_zone']=='corner']
for pred in criteria:
 choices=[e for e in remaining if e not in selected and all(e['key']!=x['key'] for x in selected) and pred(e)]
 if choices and len(selected)<12:selected.append(choices[0])
for source in ('adjacent-6.jsonl','historical-6.jsonl'):
 for pred in criteria:
  choices=[e for e in remaining if e not in selected and e['source']==source and all(e['key']!=x['key'] for x in selected) and pred(e)]
  if choices and len(selected)<12:selected.append(choices[0])
for e in remaining:
 if len(selected)>=12:break
 if e not in selected:selected.append(e)
for e in selected:
 if e['_zug']:
  e['patternClass']='zugzwang_self_atari_only'
  e['explanation']+=' Nessa posição, todas as jogadas legais criam autoatari no grupo jogado, sem captura imediata.'
 for k in list(e):
  if k.startswith('_'):del e[k]
(D/'examples.json').write_text(json.dumps(selected,indent=2,ensure_ascii=False))
