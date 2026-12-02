import { actionCode, canonical, isReserved, json, pairSeeds, replay, stratifiedPairs, stream } from '../../../scripts/y-arena-data';
import { categories, oracle, validateTactic, type TacticalCase } from '../../../scripts/y-arena-oracle';
import { computeY, getYPhase } from '../../../src/games/y/ai/engine';
import { aplicarJogada, getJogadasValidas } from '../../../src/games/y/logic';

const [opening, midgame, endgame] = (process.argv[2] ?? '').split(',').map(Number);
if (![opening, midgame, endgame].every(value => Number.isSafeInteger(value) && value! > 0)) throw new Error('Pass mobile work by phase');
const mobile = { opening, midgame, endgame };
const master = 'y-n5-dev-a3-tactics-v1';
const keys = new Set<string>();
const seeds = new Set<number>();
const cases: TacticalCase[] = [];
const missing = new Map(categories.map(category => [category, 5]));
const start = stratifiedPairs(master, { corner: 400, edge: 400, interior: 400 }, false, new Set(), seeds);
for (const { prefix, seed } of start) {
  if (!missing.size) break;
  const next = stream(String(seed), 'tactics-continuation');
  let state = replay(prefix);
  const actions = [...prefix];
  while (state.estado === 'a-jogar') {
    if (state.colocacoes >= 16) {
      const key = canonical(state);
      if (!isReserved(key) && !keys.has(key)) {
        const proofs = oracle(state, [...missing.keys()]);
        const category = [...categories].reverse().find(item => missing.has(item) && proofs[item]);
        const correct = category && proofs[category];
        if (category && correct) {
          const test = { category, correct, actions: [...actions], seed: pairSeeds(`${master}-${cases.length}`, 1, false, seeds)[0]! };
          cases.push(test);
          keys.add(key);
          const remaining = missing.get(category)! - 1;
          if (!remaining) missing.delete(category);
          else missing.set(category, remaining);
          break;
        }
      }
    }
    const legal = getJogadasValidas(state);
    const move = legal[next() % legal.length]!;
    actions.push(actionCode(move));
    state = aplicarJogada(state, move);
  }
}
if (missing.size) throw new Error(`Development generator did not cover ${[...missing.keys()].join(', ')}`);
const results = cases.map(test => {
  const state = validateTactic(test);
  const request = { version: '1.0', gameId: 'y', requestId: `${test.category}-${test.seed}`,
    state, level: 5, mode: 'competitive', seed: test.seed } satisfies Parameters<typeof computeY>[0];
  const decisions = [undefined, mobile[getYPhase(state.colocacoes)]].map(workLimit => {
    const { bestMove, stats } = computeY(request, { workLimit });
    if (!bestMove || !test.correct.includes(actionCode(bestMove))) throw new Error(`Failed development tactic ${request.requestId}`);
    const repeated = computeY(request, { workLimit: stats.nodes });
    if (!repeated.bestMove || actionCode(repeated.bestMove) !== actionCode(bestMove) || repeated.stats.nodes !== stats.nodes) {
      throw new Error('Tactical move differs at recorded work');
    }
    return { action: actionCode(bestMove), stats };
  });
  return { ...test, decisions };
});
console.log(json({ master, cases: results }));
