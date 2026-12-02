import { actionCode, canonical, ids, isReserved, json, openingClass, openingClasses, pairSeeds, replay } from '../../../scripts/y-arena-data';
import { Y_FINAL_CONFIG, searchLevelFive } from '../../../src/games/y/ai/level-five';
import { aplicarJogada } from '../../../src/games/y/logic';

const master = 'y-n5-dev-a2-opening-screen-v1';
const inputs = ids.map(node => ({ node, state: replay([node]) })).filter(({ state }) => !isReserved(canonical(state)));
const seeds = pairSeeds(master, 3, false, new Set());
const configurations = [
  { name: 'a1-guided', guidedOpening: true, swapReplyWidth: 16 },
  { name: 'bridge', guidedOpening: false, swapReplyWidth: 16 },
  { name: 'bridge-32', guidedOpening: false, swapReplyWidth: 32 },
  { name: 'bridge-48', guidedOpening: false, swapReplyWidth: 48 },
  { name: 'bridge-64', guidedOpening: false, swapReplyWidth: 64 },
  { name: 'guided-all-replies', guidedOpening: true, swapReplyWidth: ids.length - 1 },
  { name: 'bridge-all-replies', guidedOpening: false, swapReplyWidth: ids.length - 1 },
];

const results = configurations.map(({ name, ...opening }) => {
  const config = { ...Y_FINAL_CONFIG, ...opening };
  const rows = seeds.flatMap(seed => inputs.map(({ node, state }) => {
    const { move, stats } = searchLevelFive({ state, seed, deadline: Infinity, options: { config } });
    if (!move || aplicarJogada(state, move) === state) throw new Error('Illegal opening decision');
    return { node, seed, action: actionCode(move), nodes: stats.nodes, simulations: stats.simulations };
  }));
  const counts = Object.fromEntries(openingClasses.map(kind => {
    const subset = rows.filter(row => openingClass(row.node) === kind);
    return [kind, { swaps: subset.filter(row => row.action === 'swap').length, total: subset.length }];
  }));
  return { name, counts, rows };
});
process.stdout.write(json({ master, results }));
if (results[0]?.rows.some(row => row.action !== 'swap')) process.exitCode = 1;
