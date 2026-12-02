import { availableParallelism, cpus } from 'node:os';
import { readFile, writeFile } from 'node:fs/promises';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { parseArgs } from 'node:util';
import { actionCode, canonical, isReserved, json, openingClasses, openingClass, pairSeeds, replay, sha256, stratifiedPairs, stream, type Pair } from '../../../scripts/y-arena-data';
import { Y_LEVEL_FOUR_WORK_LIMITS, searchLevelFour } from '../../../src/games/y/ai/level-four';
import { searchLevelFive, type YFinalConfig, type YFinalPolicyTarget } from '../../../src/games/y/ai/level-five';
import { Y_FINAL_INITIAL_WEIGHTS, Y_FINAL_POLICY_FEATURES } from '../../../src/games/y/ai/final-policy';
import { getYPhase } from '../../../src/games/y/ai/level-three';
import { aplicarJogada } from '../../../src/games/y/logic';
import type { YState } from '../../../src/games/y/types';

type Mode = 'selfplay' | 'match' | 'empty' | 'weights' | 'reduced';
type WeightFile = { weights: number[] };
type ConfigName = 'initial' | 'fast' | 'strong' | 'trained' | 'deep' | 'wide';
const deepWork = { opening: 11500, midgame: 20500, endgame: 17500 };
const normalWork = { opening: 11500, midgame: 9000, endgame: 7200 };
const initialConfig: YFinalConfig = {
  rollout: { samples: 3, guidedPlies: 12, tacticalThreshold: 19, weights: Y_FINAL_INITIAL_WEIGHTS },
  rootWidth: 22,
  exploration: .28,
  rave: 35,
  policyPrior: .18,
  staticPrior: .26,
  expandAfter: 2,
  guidedOpening: false,
};
type Setup = {
  mode: Mode;
  candidate: ConfigName;
  config: YFinalConfig;
  teacherWork: number;
  timed: boolean;
};
type Example = { placement: number; seat: YState['jogadorAtual']; target: readonly YFinalPolicyTarget[] };
type Decision = {
  placement: number;
  seat: YState['jogadorAtual'];
  action: string;
  seed: number;
  elapsedMs?: number;
  nodes: number;
  simulations: number;
  deadlineReached: boolean;
};
type Game = {
  candidateSeat: YState['jogadorAtual'];
  winnerSeat: YState['jogadorAtual'];
  moves: string[];
  decisions: Decision[];
  examples: Example[];
};
type PairResult = { pair: Pair; games: Game[] };
const data: Setup = workerData;

function play(pair: Pair, setup: Setup, gameIndex: number): Game | null {
  const candidateSeat = gameIndex === 0 ? 'jogador1' : 'jogador2';
  const nextSeed = stream(String(pair.seed), 'n5-move-seed');
  let state = replay(pair.prefix);
  const moves = [...pair.prefix];
  const decisions: Decision[] = [];
  const examples: Example[] = [];
  while (state.estado === 'a-jogar' && moves.length < 94) {
    const seed = nextSeed() & 0x7fffffff;
    const candidateTurn = state.jogadorAtual === candidateSeat;
    const phase = getYPhase(state.colocacoes);
    const start = setup.timed ? performance.now() : 0;
    const result = setup.candidate === 'deep' && candidateTurn
      ? searchLevelFour({
        state, seed, deadline: setup.timed ? start + 800 : Infinity, options: {
          workLimit: setup.mode === 'reduced' ? Math.floor(deepWork[phase] / 3) : deepWork[phase],
        },
      })
      : setup.mode === 'selfplay' || candidateTurn || setup.mode === 'weights'
      ? searchLevelFive({
        state, seed, deadline: setup.timed ? start + 800 : Infinity,
        options: {
          config: setup.mode === 'weights' && !candidateTurn ? {
            ...setup.config, rollout: { ...setup.config.rollout, weights: Y_FINAL_INITIAL_WEIGHTS },
          } : setup.config,
          workLimit: setup.mode === 'selfplay' ? setup.teacherWork
            : setup.mode === 'reduced' ? Math.floor(normalWork[phase] / 3) : normalWork[phase],
          observe: setup.mode === 'selfplay' ? target => {
            if (target.length > 1 && target.some(item => item.visits > 0)) {
              examples.push({ placement: state.colocacoes, seat: state.jogadorAtual, target });
            }
          } : undefined,
        },
      })
      : searchLevelFour({
        state, seed, deadline: setup.timed ? start + 450 : Infinity, options: {
          workLimit: setup.mode === 'reduced' ? Math.floor(Y_LEVEL_FOUR_WORK_LIMITS[phase] / 3) : undefined,
        },
      });
    const elapsedMs = setup.timed ? performance.now() - start : undefined;
    if (!result.move) throw new Error('Empty decision from active position');
    const next = aplicarJogada(state, result.move);
    if (next === state) throw new Error('Illegal decision');
    // Do not continue a spontaneous opening on the acceptance side of the partition.
    if (setup.mode === 'empty' && next.colocacoes === 3 && isReserved(canonical(next))) return null;
    const action = actionCode(result.move);
    moves.push(action);
    decisions.push({ placement: state.colocacoes, seat: state.jogadorAtual, action, seed, elapsedMs,
      nodes: result.stats.nodes, simulations: result.stats.simulations, deadlineReached: result.stats.deadlineReached });
    state = next;
  }
  const winnerSeat = state.estado === 'vitoria-jogador1' ? 'jogador1'
    : state.estado === 'vitoria-jogador2' ? 'jogador2' : null;
  if (!winnerSeat) throw new Error('Incomplete game');
  return { candidateSeat, winnerSeat, moves, decisions, examples };
}

function playPair(pair: Pair, setup: Setup): PairResult | null {
  const first = play(pair, setup, 0);
  if (!first) return null;
  if (setup.mode === 'selfplay') return { pair, games: [first] };
  const second = play(pair, setup, 1);
  return second ? { pair, games: [first, second] } : null;
}

function pairedScore(pairs: PairResult[]) {
  const byPair = pairs.map(({ games }) => games.filter(game => game.candidateSeat === game.winnerSeat).length);
  const next = stream('n5-dev-pair-bootstrap-v1', 'bootstrap');
  const resamples = new Uint16Array(20000);
  for (let i = 0; i < resamples.length; i++) {
    for (let pair = 0; pair < pairs.length; pair++) resamples[i]! += byPair[Math.floor(next() / 2 ** 32 * pairs.length)]!;
  }
  resamples.sort();
  const games = pairs.length * 2;
  const interval = (tail: number) => [resamples[Math.floor(resamples.length * tail)]! / games,
    resamples[Math.ceil(resamples.length * (1 - tail)) - 1]! / games];
  return { pairWins: [0, 1, 2].map(n => byPair.filter(wins => wins === n).length),
    wins: byPair.reduce((sum, wins) => sum + wins, 0), games, interval95: interval(.025), interval9834: interval(.0083) };
}

async function weightFile(path: string): Promise<WeightFile> {
  const parsed: unknown = JSON.parse(await readFile(path, 'utf8'));
  if (!parsed || typeof parsed !== 'object' || !('weights' in parsed) || !Array.isArray(parsed.weights)
    || parsed.weights.length !== Y_FINAL_POLICY_FEATURES.length || parsed.weights.some(x => typeof x !== 'number' || !Number.isFinite(x))) {
    throw new Error('Invalid weight file');
  }
  return { weights: parsed.weights.map(Number) };
}

async function run() {
  const { values } = parseArgs({ options: {
    mode: { type: 'string' }, candidate: { type: 'string' }, pairs: { type: 'string' },
    parallel: { type: 'string' }, seed: { type: 'string' }, out: { type: 'string' },
    weights: { type: 'string' }, timed: { type: 'boolean' }, 'teacher-work': { type: 'string' },
    split: { type: 'string' },
  } });
  const mode = values.mode;
  if (mode !== 'selfplay' && mode !== 'match' && mode !== 'empty' && mode !== 'weights' && mode !== 'reduced') {
    throw new Error('--mode must be selfplay, match, empty, weights or reduced');
  }
  const candidate = values.candidate ?? 'initial';
  if (candidate !== 'initial' && candidate !== 'fast' && candidate !== 'strong' &&
    candidate !== 'trained' && candidate !== 'deep' && candidate !== 'wide') {
    throw new Error('Unknown candidate');
  }
  const count = Number(values.pairs ?? 50);
  const parallel = Number(values.parallel ?? (values.timed ? 1 : Math.min(12, availableParallelism())));
  const teacherWork = Number(values['teacher-work'] ?? 3200);
  if (![count, parallel, teacherWork].every(n => Number.isSafeInteger(n) && n > 0) || (values.timed && parallel !== 1)) {
    throw new Error('Positive counts required. Timed runs must be serial under the benchmark lock.');
  }
  if (!values.seed?.startsWith('y-n5-dev-') || !values.out) throw new Error('Required --seed y-n5-dev-NAME and --out PATH');
  if (mode === 'weights' && (count < 50 || candidate !== 'trained')) throw new Error('Weight comparison needs at least 50 pairs and the trained candidate');
  const config: YFinalConfig = { ...initialConfig, rollout: { ...initialConfig.rollout } };
  if (candidate === 'fast') Object.assign(config, { exploration: .22, rave: 22, rootWidth: 18, policyPrior: .11, staticPrior: .19,
    rollout: { ...config.rollout, samples: 2, guidedPlies: 7, tacticalThreshold: 16 } });
  if (candidate === 'strong') Object.assign(config, { exploration: .32, rave: 28, rootWidth: 26, policyPrior: .11, staticPrior: .14, guidedOpening: true,
    rollout: { ...config.rollout, samples: 5, guidedPlies: 18, tacticalThreshold: 27 } });
  if (candidate === 'wide') Object.assign(config, { exploration: .38, rave: 32, rootWidth: 30, policyPrior: .08, staticPrior: .11, guidedOpening: true,
    rollout: { ...config.rollout, samples: 4, guidedPlies: 15, tacticalThreshold: 23 } });
  if (candidate === 'trained') {
    if (!values.weights) throw new Error('--weights is required');
    config.rollout.weights = (await weightFile(values.weights)).weights;
  }
  const setup: Setup = { mode, candidate, config, teacherWork, timed: values.timed === true };
  const split = values.split ?? (mode === 'weights' ? 'weights' : 'shared');
  if (split !== 'shared' && split !== 'train' && split !== 'validation' && split !== 'weights') {
    throw new Error('--split must be shared, train, validation or weights');
  }
  if (mode === 'selfplay' && split !== 'train' && split !== 'validation') throw new Error('Specify the selfplay split');
  if (mode === 'weights' && split !== 'weights') throw new Error('Weight comparison needs its own split');
  const counts = { corner: Math.ceil(count / 3), edge: Math.ceil((count - 1) / 3), interior: Math.floor(count / 3) };
  const matchesSplit = ({ prefix }: Pair) => {
    const bucket = parseInt(sha256(canonical(replay(prefix))).slice(0, 2), 16);
    if (split === 'train') return bucket < 64;
    if (split === 'validation') return bucket >= 64 && bucket < 96;
    if (split === 'weights') return bucket >= 96 && bucket < 128;
    return true;
  };
  const stratified = () => {
    const multiplier = split === 'shared' ? 1 : 8;
    const pool = stratifiedPairs(values.seed!, { corner: counts.corner * multiplier, edge: counts.edge * multiplier,
      interior: counts.interior * multiplier }, false, new Set(), new Set()).filter(matchesSplit);
    return openingClasses.flatMap(kind => pool.filter(pair => openingClass(pair.prefix[0]!) === kind).slice(0, counts[kind]));
  };
  const pairs = mode === 'empty'
    ? pairSeeds(values.seed, count * 12, false, new Set()).map(seed => ({ prefix: [], seed }))
    : stratified();

  const completed: PairResult[] = [];
  const queue = [...pairs];
  let excluded = 0;
  if (parallel === 1) {
    for (const pair of queue) {
      const result = playPair(pair, setup);
      if (result) completed.push(result);
      else excluded++;
      if ((completed.length + excluded) % 4 === 0) process.stderr.write(`completed ${completed.length}, excluded ${excluded}\n`);
      if (completed.length === count) break;
    }
  } else {
    await Promise.all(Array.from({ length: Math.min(parallel, queue.length) }, () => new Promise<void>((done, fail) => {
      const worker = new Worker(import.meta.path, { workerData: setup });
      let stopping = false;
      const assign = () => {
        const pair = mode === 'empty' && completed.length >= count ? undefined : queue.shift();
        if (pair) worker.postMessage(pair);
        else {
          stopping = true;
          void worker.terminate().then(() => done(), fail);
        }
      };
      worker.on('message', (result: PairResult | null) => {
        if (result) completed.push(result);
        else excluded++;
        if ((completed.length + excluded) % 4 === 0) process.stderr.write(`completed ${completed.length}, excluded ${excluded}\n`);
        assign();
      });
      worker.on('error', fail);
      worker.on('exit', code => {
        if (!stopping) fail(new Error(`Worker exited with ${code}`));
      });
      assign();
    })));
  }

  const order = new Map(pairs.map((pair, i) => [pair.seed, i]));
  completed.sort((a, b) => order.get(a.pair.seed)! - order.get(b.pair.seed)!);
  const selected = completed.slice(0, count);
  const games = selected.flatMap(pair => pair.games);
  const score = mode === 'selfplay' || !selected.length ? null : pairedScore(selected);
  const emptyPrefixes = mode === 'empty' ? new Set(games.map(game => {
    let placements = 0;
    const third = game.moves.findIndex(action => action !== 'swap' && ++placements === 3);
    return canonical(replay(game.moves.slice(0, third + 1)));
  })).size : null;
  const bySeat = ['jogador1', 'jogador2'].map(seat => {
    const selected = games.filter(game => game.candidateSeat === seat);
    return { seat, games: selected.length, wins: selected.filter(game => game.candidateSeat === game.winnerSeat).length };
  });
  const byStratum = mode === 'empty' || mode === 'selfplay' ? null : ['corner', 'edge', 'interior'].map(kind => ({
    kind, ...pairedScore(selected.filter(({ pair }) => openingClass(pair.prefix[0]!) === kind)),
  }));
  const effort = ['candidate', 'opponent'].map(role => {
    const decisions = games.flatMap(game => game.decisions.filter(decision =>
      (decision.seat === game.candidateSeat) === (role === 'candidate')));
    const latency = decisions.flatMap(decision => decision.elapsedMs ?? []).sort((a, b) => a - b);
    const at = (p: number) => latency[Math.max(0, Math.ceil(p * latency.length) - 1)];
    return { role, decisions: decisions.length,
      completed: decisions.reduce((sum, decision) => sum + decision.nodes, 0),
      simulations: decisions.reduce((sum, decision) => sum + decision.simulations, 0),
      deadlineHits: decisions.filter(decision => decision.deadlineReached).length,
      latencyMs: setup.timed ? { p50: at(.5), p95: at(.95), max: at(1) } : null,
    };
  });
  const files = ['level-five.ts', 'final-policy.ts', 'bridge-playouts.ts', 'level-four.ts'];
  const sourceHashes = Object.fromEntries(await Promise.all(files.map(async file =>
    [file, sha256(await readFile(new URL(`../../../src/games/y/ai/${file}`, import.meta.url)))])));
  const summary = { mode, candidate, config, gitHead: (await Bun.$`git rev-parse HEAD`.text()).trim(),
    sourceHashes, runtime: `Bun ${Bun.version}`, cpu: cpus()[0]?.model, seed: values.seed, timed: values.timed ?? false,
    teacherWork, split, initialWeights: Y_FINAL_INITIAL_WEIGHTS, n4Work: Y_LEVEL_FOUR_WORK_LIMITS,
    n5Work: candidate === 'deep' ? deepWork : normalWork, requestedPairs: count, pairs: selected.length,
    droppedReservedEmpty: excluded, emptyPrefixes, swapped: games.filter(game => game.moves.includes('swap')).length,
    games: games.length, winnerSeats: ['jogador1', 'jogador2'].map(seat => games.filter(game => game.winnerSeat === seat).length),
    positions: games.reduce((sum, game) => sum + game.examples.length, 0), score, bySeat, byStratum, effort,
  };
  await writeFile(values.out, json({ ...summary, results: selected }));
  process.stdout.write(json(summary));
  if (selected.length !== count) throw new Error(`Only ${selected.length} of ${count} permitted pairs`);
}

if (isMainThread) await run();
else parentPort?.on('message', (pair: Pair) => parentPort?.postMessage(playPair(pair, data)));
