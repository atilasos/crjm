import { mkdir } from 'node:fs/promises';
import { computeFaisca } from '../src/games/faisca/ai/engine';
import { computeFaisca as computeBaseline } from './baselines/faisca-mobility';
import { criarEstadoInicial, colocarPeca, getJogadasValidas, isJogadaValida } from '../src/games/faisca/logic';
import type { Jogada } from '../src/games/faisca/types';
import { assertPairedGameCount, assertVerdictSample, MIN_VERDICT_GAMES, runUnderBenchmarkLock } from './benchmark-gate';

if (await runUnderBenchmarkLock()) process.exit();
// Engines receive equal budgets on paired openings with alternating colours.
const requestedSeed = Number(process.env.SEED ?? 18092026);
const games = Number(process.env.GAMES ?? MIN_VERDICT_GAMES);
const budget = Number(process.env.BUDGET_MS ?? 120);
const { verdictEligible } = assertVerdictSample({ games, seed: requestedSeed });
assertPairedGameCount(games);
if (!Number.isFinite(budget) || budget < 1 || budget > 1000) throw new Error('BUDGET_MS must be 1–1000.');
const seed = Number.isInteger(requestedSeed) ? requestedSeed : 0;
let rng = seed >>> 0;
const random = () => { rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0; return rng / 4294967296; };
type Engine = 'strategy' | 'baseline';
const stats: Record<Engine, { elapsed: number[]; depth: number[]; nodes: number[] }> = {
  strategy: { elapsed: [], depth: [], nodes: [] }, baseline: { elapsed: [], depth: [], nodes: [] },
};
const results = [];
for (let pair = 0; pair < games / 2; pair++) {
  const openings = getJogadasValidas(criarEstadoInicial());
  const opening = openings[Math.floor(random() * openings.length)]!;
  for (const strategyFirst of [true, false]) {
    let state = colocarPeca(criarEstadoInicial(), opening);
    const moves: Jogada[] = [opening];
    while (state.estado === 'a-jogar' && moves.length < 30) {
      const engine: Engine = (state.jogadorAtual === 'jogador1') === strategyFirst ? 'strategy' : 'baseline';
      const response = (engine === 'strategy' ? computeFaisca : computeBaseline)({
        version: '1.0', gameId: 'faisca', requestId: `${pair}-${strategyFirst}-${moves.length}`,
        state, level: 2, mode: 'competitive', seed: seed + pair * 100 + moves.length, timeBudgetMs: budget,
      });
      if (!response.bestMove || !isJogadaValida(state, response.bestMove)) throw new Error(`Illegal move: ${response.requestId}`);
      stats[engine].elapsed.push(response.stats.elapsedMs);
      stats[engine].depth.push(response.stats.depth ?? 0);
      stats[engine].nodes.push(response.stats.nodes ?? 0);
      moves.push(response.bestMove);
      state = colocarPeca(state, response.bestMove);
    }
    if (state.estado === 'a-jogar') throw new Error('Incomplete match');
    const winner: Engine = (state.estado === 'vitoria-jogador1') === strategyFirst ? 'strategy' : 'baseline';
    results.push({ pair, strategyFirst, winner, status: state.estado, moves });
  }
  if ((pair + 1) % 5 === 0) console.error(`${(pair + 1) * 2}/${games} games completed`);
}
function summary(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  return { count: sorted.length, p50: sorted[Math.floor(sorted.length * .5)],
    p95: sorted[Math.floor(sorted.length * .95)], max: sorted.at(-1) };
}
const wins = { strategy: results.filter(r => r.winner === 'strategy').length, baseline: results.filter(r => r.winner === 'baseline').length };
const report = { date: new Date().toISOString(), seed, games, verdictEligible, budgetMs: budget,
  baselineCommit: 'f49975c07fe5d1a1d9f0ba054da618a5e01872df', pairedOpenings: true, alternatingSides: true,
  runtime: `Bun ${Bun.version}`, illegalMoves: 0, wins,
  stats: Object.fromEntries(Object.entries(stats).map(([engine, values]) => [engine, {
    elapsedMs: summary(values.elapsed), depth: summary(values.depth), nodes: summary(values.nodes),
  }])), results };
await mkdir('artifacts/faisca-strategy-arena', { recursive: true });
await Bun.write(`artifacts/faisca-strategy-arena/seed-${seed}-${budget}ms${verdictEligible ? '' : '-smoke'}.json`, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ ...report, results: undefined }, null, 2));
