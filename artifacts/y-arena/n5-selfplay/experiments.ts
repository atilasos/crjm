// Lista as partidas de verificação a correr depois do lote principal (uma tarefa por linha):
//   <rótulo> <jogos> <semente> <fatia> <fatias> <ações…> [noswap]
// X1: as aberturas que o mapa e os hábitos de troca do N5 indicam como melhores para quem
//     abre contra ele (mais a classe de E3, que o N5 nunca troca); o N5 decide a troca.
// X2: a regra do mapa aplicada, em partidas novas, às aberturas que o N5 escolheu nas
//     partidas livres; o segundo jogador troca quando a classe vale 50% ou mais.
// X3: três pontos da partida comentada (natural-141).
// Uso: bun artifacts/y-arena/n5-selfplay/experiments.ts > tarefas.txt
import { readFileSync } from 'node:fs';
import { load } from './analyze';

interface Class { rep: string; members: string[]; n: number; blueWins: number; swapN: number; swapYes: number }
const S = JSON.parse(readFileSync('artifacts/y-arena/n5-selfplay/summary.json', 'utf8'));
const classes = S.openingClass as Class[];
export const firstSeatValue = (k: Class) => { const p = k.blueWins / k.n, s = k.swapYes / k.swapN; return s * (1 - p) + (1 - s) * p; };

if (import.meta.main) {
  const jobs: string[] = [];
  let seed = 20261210;
  const big = (label: string, games: number, actions: string) => { seed++; for (let shard = 0; shard < 6; shard++) jobs.push(`${label} ${games} ${seed} ${shard} 6 ${actions}`); };
  const x1 = [...classes].sort((a, b) => firstSeatValue(b) - firstSeatValue(a)).slice(0, 4).map(k => k.rep);
  if (!x1.includes('E3')) x1.push('E3');
  for (const rep of x1) big(`x1-${rep}`, 120, rep);
  const rate = new Map(classes.flatMap(k => k.members.map(id => [id, k.blueWins / k.n] as const)));
  const openings = new Map<string, number>();
  for (const g of load('natural')) openings.set(g.actions[0]!, (openings.get(g.actions[0]!) ?? 0) + 1);
  for (const [cell, games] of [...openings].sort()) { seed++; jobs.push(`x2-${cell} ${games} ${seed} 0 1 ${cell} ${rate.get(cell)! >= 0.5 ? 'swap' : 'noswap'}`); }
  const start = 'C5 swap L3 L2 K4 M1 J3 K3';
  big('x3-antes', 120, start);
  big('x3-jogada', 120, start + ' I7 I6');
  big('x3-alternativa', 120, start + ' I6');
  console.log(jobs.join('\n'));
}
