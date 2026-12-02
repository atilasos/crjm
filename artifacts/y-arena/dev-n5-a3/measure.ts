import { parseArgs } from 'node:util';
import { cpus } from 'node:os';
import { dirname, join } from 'node:path';
import { actionCode, canonical, isReserved, json, pairSeeds, replay, sha256, stratifiedPairs, stream, type Pair } from '../../../scripts/y-arena-data';
import { decide, engineHash, pairedIntervals, parseConfig, quantile, workerHash, type Config } from '../../../scripts/y-arena-runtime';
import { referenceMove } from '../../../scripts/y-external-reference';
import { Y_LEVEL_FIVE_WORK_LIMITS, Y_FINAL_CONFIG } from '../../../src/games/y/ai/level-five';
import { getYPhase } from '../../../src/games/y/ai/level-three';
import { aplicarJogada } from '../../../src/games/y/logic';
import type { YState } from '../../../src/games/y/types';

const { values } = parseArgs({ options: {
  opponent: { type: 'string' }, mode: { type: 'string' }, pairs: { type: 'string' },
  seed: { type: 'string' }, out: { type: 'string' },
  exclude: { type: 'string', multiple: true }, 'candidate-work': { type: 'string' },
} });
const { opponent, mode, seed, out } = values;
const requested = Number(values.pairs);
if ((opponent !== 'reference' && opponent !== 'n4') || (mode !== 'normal' && mode !== 'reduced' && mode !== 'empty')
  || !seed?.startsWith('y-n5-dev-a3-') || !out || !Number.isSafeInteger(requested) || requested < 1) {
  throw new Error('Required --opponent reference|n4 --mode normal|reduced|empty --pairs N --seed y-n5-dev-a3-NAME --out FILE');
}
const normal = Y_LEVEL_FIVE_WORK_LIMITS;
const n5Reduced = (() => {
  if (mode !== 'reduced') return null;
  const [opening, midgame, endgame] = (values['candidate-work'] ?? '').split(',').map(Number);
  if (opening === undefined || midgame === undefined || endgame === undefined
    || [opening, midgame, endgame].some(limit => !Number.isSafeInteger(limit) || limit <= 0)) {
    throw new Error('Reduced mode requires all three calibrated work limits');
  }
  return { opening, midgame, endgame };
})();
const [engineSha256, workerSha256, reference] = await Promise.all([
  engineHash(), workerHash(), Bun.file('scripts/y-external-reference.ts').text(),
]);
const engineConfig: Config = n5Reduced ? { 5: { workLimits: n5Reduced } } : {};
if (n5Reduced && opponent === 'n4') {
  const mobile: unknown = await Bun.file(join(dirname(out), 'mobile-n4.json')).json();
  if (!mobile || typeof mobile !== 'object' || !('completedWorkP10' in mobile)
    || !('engineSha256' in mobile) || mobile.engineSha256 !== engineSha256
    || !('workerSha256' in mobile) || mobile.workerSha256 !== workerSha256
    || !('passed' in mobile) || mobile.passed !== true || !('level' in mobile) || mobile.level !== 4) {
    throw new Error('Reduced N4 requires same-build mobile evidence');
  }
  engineConfig[4] = parseConfig({ 4: { workLimits: mobile.completedWorkP10 } })[4];
}
const n4Reduced = engineConfig[4]?.workLimits ?? null;

type Seat = YState['jogadorAtual'];
function* play(pair: Pair, candidate: Seat) {
  let state = replay(pair.prefix);
  const actions = [...pair.prefix];
  const nextSeed = stream(String(pair.seed), 'decisions');
  const decisions = [];
  while (state.estado === 'a-jogar' && actions.length < 94) {
    const decisionSeed = nextSeed();
    const phase = getYPhase(state.colocacoes);
    const player = state.jogadorAtual;
    const external = player !== candidate && opponent === 'reference';
    const result = external ? (() => {
      const start = performance.now();
      const { move, simulations } = referenceMove(state, decisionSeed);
      const elapsedMs = performance.now() - start;
      if (!move || simulations !== 2000) throw new Error('Reference omitted a qualified action');
      const next = aplicarJogada(state, move);
      if (next === state) throw new Error('Illegal reference move');
      return { next, log: { action: actionCode(move), elapsedMs, timeout: false, simulations } };
    })() : (() => {
      const { next, log } = decide(state, player === candidate ? 5 : 4, decisionSeed, engineConfig, `${pair.seed}-${actions.length}`);
      return { next, log: { action: log.action, elapsedMs: log.latencyMs, timeout: log.timeout,
        simulations: log.simulations, nodes: log.nodes, workLimit: log.workLimit, deadlineReached: log.deadlineReached } };
    })();
    const { next, log } = result;
    const thirdPlacement = mode === 'empty' && state.colocacoes < 3 && next.colocacoes === 3;
    if (thirdPlacement && isReserved(canonical(next))) return null;
    actions.push(log.action);
    decisions.push({ player, seed: decisionSeed, phase, ...log });
    state = next;
    if (thirdPlacement) yield;
  }
  const winner = state.estado === 'vitoria-jogador1' ? 'jogador1' : state.estado === 'vitoria-jogador2' ? 'jogador2' : null;
  if (!winner) throw new Error('Incomplete game');
  return { candidate, winner, actions, decisions };
}
const positions = new Set<string>();
const seeds = new Set<number>();
for (const path of values.exclude ?? []) {
  const earlier: { seed: string; records: { pair: Pair }[] } = await Bun.file(path).json();
  if (!earlier.seed.startsWith('y-n5-dev-a3-')) throw new Error('Can only exclude a development report');
  for (const { pair } of earlier.records) {
    if (pair.prefix.length) positions.add(canonical(replay(pair.prefix)));
    seeds.add(pair.seed);
  }
}
const pairs = mode === 'empty'
  ? pairSeeds(seed, requested * 25, false, seeds).map(pairSeed => ({ seed: pairSeed, prefix: [] }))
  : stratifiedPairs(seed, {
    corner: Math.ceil(requested / 3), edge: Math.ceil((requested - 1) / 3), interior: Math.floor(requested / 3),
  }, false, positions, seeds);
type GameRunner = ReturnType<typeof play>;
function finish(run: GameRunner, start: ReturnType<GameRunner['next']>) {
  const end = start.done ? start : run.next();
  if (!end.done) throw new Error('Empty game paused after the third placement');
  return end.value;
}
type Game = NonNullable<ReturnType<typeof finish>>;
const records: { pair: Pair; games: [Game, Game] }[] = [];
const wins = { jogador1: 0, jogador2: 0 };
let skipped = 0;
for (const pair of pairs) {
  const firstRun = play(pair, 'jogador1');
  const firstStart = firstRun.next();
  if (firstStart.done && !firstStart.value) { skipped++; continue; }
  const secondRun = play(pair, 'jogador2');
  const secondStart = secondRun.next();
  if (secondStart.done && !secondStart.value) { skipped++; continue; }
  // With an empty board, qualify both spontaneous openings before playing either endgame.
  const first = finish(firstRun, firstStart);
  const second = finish(secondRun, secondStart);
  if (!first || !second) throw new Error('Qualified game was discarded');
  records.push({ pair, games: [first, second] });
  for (const game of [first, second]) wins[game.candidate] += Number(game.winner === game.candidate);
  console.error(`${opponent} ${mode} ${records.length}/${requested}: ${wins.jogador1}+${wins.jogador2}`);
  if (records.length === requested) break;
}
if (records.length !== requested) throw new Error('Insufficient eligible pairs');
const pairWins = records.map(({ games }) => games.filter(game => game.candidate === game.winner).length);
const games = records.flatMap(record => record.games);
const check = games.map(game => {
  if (replay(game.actions).estado !== `vitoria-${game.winner}`) throw new Error('Replay winner mismatch');
  return canonical(replay(game.actions.slice(0, game.actions[1] === 'swap' ? 4 : 3)));
});
const candidateMoves = games.flatMap(game => game.decisions.filter(decision => decision.player === game.candidate));
const latencies = candidateMoves.map(move => move.elapsedMs).sort((a, b) => a - b);
const summary = { wins, pairWins, intervals: pairedIntervals(pairWins, stream(seed, 'bootstrap')()),
  distinctPrefixes: new Set(check).size, skipped, swaps: games.filter(game => game.actions.includes('swap')).length,
  timeouts: games.flatMap(game => game.decisions).filter(move => move.timeout).length,
  candidateMoves: candidateMoves.length, deadlineReached: candidateMoves.filter(move => 'deadlineReached' in move && move.deadlineReached).length,
  latencyMs: { p50: quantile(latencies, .5), p95: quantile(latencies, .95), max: latencies.at(-1) },
};
await Bun.write(out, JSON.stringify({ seed, opponent, mode, config: Y_FINAL_CONFIG, normal, n5Reduced, n4Reduced,
  runtime: Bun.version, hardware: cpus()[0]?.model, engineSha256, workerSha256, referenceSha256: sha256(reference), pairSha256: sha256(json(records.map(record => record.pair))), summary, records }) + '\n');
console.log(json(summary));
