import { readFileSync } from 'node:fs';
import { analyse } from './heuristic-bots.mjs';
import { initial, play } from '../../../scripts/atari-go-matches/referee.mjs';

const C = process.argv[2];
if (!C) {
  console.error('Uso: node key-move-extension-check.mjs <pasta com games/ e games-ext/>');
  process.exit(2);
}
const load=(p)=>readFileSync(p,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
const games=[...load(`${C}/games/H4-N6.jsonl`),...load(`${C}/games-ext/H4-N6.jsonl`)];
const H={}; let n=0, one=0, noExt=0, ext=0, illegal=0;
for(const g of games){
  if(g.result.winner===g.botColor) continue; n++;
  const sts=[initial()]; for(const m of g.moves) sts.push(play(sts[sts.length-1],m.move));
  const E=g.moves.length, first=g.opening.moves.length, bot=g.botColor, k=E-5;
  if(!(k>=first && g.moves[k].by!=='bot')) continue;
  const after=sts[k+1]; const G=analyse(after.board).groups.filter(x=>x.color===bot);
  if(G.some(x=>x.libs.size===1)) continue; const two=G.filter(x=>x.libs.size===2); if(two.length!==1) continue;
  one++;
  let best=0;
  for(const l of two[0].libs){ let s; try{ s=play(after,l);}catch(e){ continue; } if(!s||s.terminal) { continue; }
    const g2=analyse(s.board).groups.find(x=>x.color===bot && Array.from(x.stones).includes(l)); if(g2) best=Math.max(best,g2.libs.size); }
  H[best]=(H[best]||0)+1; if(best>=3) ext++; else noExt++;
}
console.log({losses:n, one, noExt, ext, H});
