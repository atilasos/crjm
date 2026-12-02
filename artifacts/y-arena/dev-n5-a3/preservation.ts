import { actionCode, canonical, ids, isReserved, json, pairSeeds, replay, stratifiedPairs, stream } from '../../../scripts/y-arena-data';
import { computeY } from '../../../src/games/y/ai/engine';
import { aplicarJogada, getJogadasValidas } from '../../../src/games/y/logic';
import type { YState } from '../../../src/games/y/types';

const master = 'y-n5-dev-a3-preservation-v1';
const seedSet = new Set<number>();
const seeds = pairSeeds(master, 3, false, seedSet);
const openings = [[], ...ids.map(id => [id]).filter(prefix => !isReserved(canonical(replay(prefix))))];
const continuations: { prefix: string[]; state: YState; seed: number }[] = [];
for (const pair of stratifiedPairs(master, { corner: 4, edge: 4, interior: 4 }, false, new Set(), seedSet)) {
  const next = stream(String(pair.seed), 'continuation');
  const prefix = [...pair.prefix];
  let state = replay(prefix);
  for (const placements of [3, 16, 36]) {
    while (state.estado === 'a-jogar' && state.colocacoes < placements) {
      const legal = getJogadasValidas(state);
      const move = legal[next() % legal.length]!;
      prefix.push(actionCode(move));
      state = aplicarJogada(state, move);
    }
    if (state.estado === 'a-jogar' && !isReserved(canonical(state))) continuations.push({ prefix: [...prefix], state, seed: pair.seed });
  }
}
function decide(state: YState, prefix: string[], level: 1 | 2 | 3 | 4 | 5, seed: number, workLimit?: number) {
  const { bestMove, stats } = computeY({ version: '1.0', requestId: 'n5-a3-preservation',
    gameId: 'y', mode: 'competitive', state, level, seed }, { workLimit });
  if (!bestMove || aplicarJogada(state, bestMove) === state || stats.deadlineReached) throw new Error('Incomplete or illegal decision');
  return { prefix, seed, level, action: actionCode(bestMove), work: { nodes: stats.nodes, simulations: stats.simulations } };
}
const rows = seeds.flatMap(seed => openings.flatMap(prefix => {
  const state = replay(prefix);
  return ([1, 2, 3, 4, 5] as const).map(level => decide(state, prefix, level, seed, level === 5 ? undefined : 1600));
}));
for (const { prefix, state, seed } of continuations) {
  for (const level of [1, 2, 3, 4] as const) rows.push(decide(state, prefix, level, seed, 1600));
}
console.log(json({ master, rows }));
