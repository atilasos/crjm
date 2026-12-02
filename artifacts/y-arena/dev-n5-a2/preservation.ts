import { canonical, ids, isReserved, json, pairSeeds, replay, stratifiedPairs, stream, type Pair } from '../../../scripts/y-arena-data';
import { computeY, Y_DIFFICULTIES } from '../../../src/games/y/ai/engine';
import { aplicarJogada, getJogadasValidas } from '../../../src/games/y/logic';

const master = 'y-n5-dev-a2-preservation-v1';
const matchStarts = stratifiedPairs(master, { corner: 3, edge: 3, interior: 3 }, false, new Set(), new Set());
const ongoing: Pair[] = [{ prefix: [], seed: pairSeeds(master, 1, false, new Set(matchStarts.map(pair => pair.seed)))[0]! }];
for (const pair of matchStarts) {
  let state = replay(pair.prefix);
  const next = stream(String(pair.seed), 'preservation-continuation');
  const prefix = [...pair.prefix];
  for (const placements of [16, 36]) {
    while (state.estado === 'a-jogar' && state.colocacoes < placements) {
      const legal = getJogadasValidas(state);
      const move = legal[next() % legal.length];
      if (move?.type !== 'place') throw new Error('Expected legal placement after the opening');
      prefix.push(move.node);
      state = aplicarJogada(state, move);
    }
    if (state.estado === 'a-jogar' && !isReserved(canonical(state))) ongoing.push({ prefix: [...prefix], seed: pair.seed });
  }
}
const singleStones = ids.map(node => ({ prefix: [node], seed: ongoing[0]!.seed }))
  .filter(({ prefix }) => !isReserved(canonical(replay(prefix))));

const rows = [...ongoing, ...singleStones, ...matchStarts].flatMap(({ prefix, seed }) => {
  const state = replay(prefix);
  return ([1, 2, 3, 4, 5] as const).filter(level => level < 5 || state.colocacoes >= 3).map(level => {
    const { bestMove, stats } = computeY({
      version: '1.0', gameId: 'y', requestId: 'preservation', state, level, mode: 'competitive', seed,
    }, { workLimit: 1600 });
    if (!bestMove || aplicarJogada(state, bestMove) === state || stats.deadlineReached) throw new Error('Incomplete or illegal decision');
    return { prefix, seed, level, bestMove, work: { nodes: stats.nodes, simulations: stats.simulations } };
  });
});
process.stdout.write(json({ profiles: Y_DIFFICULTIES, rows }));
