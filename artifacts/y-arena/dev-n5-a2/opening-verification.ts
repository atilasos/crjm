import { actionCode, canonical, ids, isReserved, json, openingClass, openingClasses, pairSeeds, replay } from '../../../scripts/y-arena-data';
import { engineHash, workerHash } from '../../../scripts/y-arena-runtime';
import { computeY, Y_LEVEL_FIVE_WORK_LIMITS } from '../../../src/games/y/ai/engine';
import { aplicarJogada } from '../../../src/games/y/logic';

const master = 'y-n5-dev-a2-opening-confirm-v1';
const openings = ids.map(node => ({ node, state: replay([node]) })).filter(({ state }) => !isReserved(canonical(state)));
const seeds = pairSeeds(master, 6, false, new Set());
const rows = seeds.flatMap(seed => openings.map(({ node, state }) => {
  const request = { version: '1.0', gameId: 'y', requestId: `${node}-${seed}`, state, level: 5, mode: 'competitive', seed } satisfies Parameters<typeof computeY>[0];
  const { bestMove, stats } = computeY(request);
  if (!bestMove || aplicarJogada(state, bestMove) === state) throw new Error('Illegal opening decision');
  if (stats.workLimit !== Y_LEVEL_FIVE_WORK_LIMITS.opening || stats.deadlineReached || !stats.simulations) throw new Error('Incomplete opening search');
  const repeated = computeY(request, { workLimit: stats.nodes });
  if (!repeated.bestMove || actionCode(repeated.bestMove) !== actionCode(bestMove) || repeated.stats.nodes !== stats.nodes) {
    throw new Error('Opening decision did not reproduce');
  }
  return { node, seed, action: actionCode(bestMove), stats };
}));
for (const seed of seeds) {
  const seedRows = rows.filter(row => row.seed === seed);
  if (seedRows.every(row => row.action === 'swap') || seedRows.every(row => row.action !== 'swap')) {
    throw new Error(`Seed ${seed} did not exercise both decisions`);
  }
}
const counts = Object.fromEntries(openingClasses.map(kind => {
  const subset = rows.filter(row => openingClass(row.node) === kind);
  return [kind, { swaps: subset.filter(row => row.action === 'swap').length, total: subset.length }];
}));
process.stdout.write(json({ master, engineSha256: await engineHash(), workerSha256: await workerHash(), counts, rows }));
