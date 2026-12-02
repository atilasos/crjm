import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { actionCode, canonical, pairSeeds, replay, sha256, strata, stratifiedPairs, type Pair } from '../../../scripts/y-arena-data';
import { aplicarJogada } from '../../../src/games/y/logic';
import { computeY, Y_DIFFICULTIES, Y_NORMAL_WORK_LIMITS } from '../../../src/games/y/ai/engine';
import type { YVariant } from '../../../src/games/y/ai/position-value';

const variant = process.argv[2];
if (variant !== 'distance' && variant !== 'bridges') throw new Error('Expected distance or bridges');
const label = process.argv[3] ?? variant;
if (!/^[a-z0-9-]+$/.test(label)) throw new Error('Invalid experiment label');
const output = new URL(`./${label}.ndjson`, import.meta.url);
const commitment = '3aeb564c963ac51478f024e42f7113707d99450cd88343779e8f66a47240a71b';
if (sha256(readFileSync('artifacts/y-arena/commitments/n3-ready.json')) !== commitment) throw new Error('Commitment mismatch');

const prefixMaster = 'crjm-y-n3-development-prefixes-2026-12-02';
const emptyMaster = 'crjm-y-n3-development-empty-2026-12-02';
const seeds = new Set<number>();
const prescribed = stratifiedPairs(prefixMaster, strata, false, new Set(), seeds);
const empty: Pair[] = pairSeeds(emptyMaster, 25, false, seeds).map(seed => ({ prefix: [], seed }));
const sourceFiles = ['board.ts', 'logic.ts', ...['engine', 'indexed-board', 'level-three', 'position-value', 'tactics'].map(name => `ai/${name}.ts`)]
  .map(path => `src/games/y/${path}`);
sourceFiles.push('scripts/y-arena-data.ts', 'artifacts/y-arena/dev-n3/calibrate.ts');
const sources = Object.fromEntries(sourceFiles.map(path => [path, sha256(readFileSync(path))]));
const thresholds = { prescribedPercent: 75, emptyWinsPerSeat: 13 };
const record = (value: unknown) => appendFileSync(output, JSON.stringify(value) + '\n');

writeFileSync(output, '');
record({ kind: 'config', variant, commitment, prefixMaster, emptyMaster, prescribed, empty, thresholds,
  sources, runtime: `Bun ${Bun.version}, ${process.platform} ${process.arch}`, cpu: cpus()[0]?.model, cpus: cpus().length,
  budgets: Y_DIFFICULTIES, workLimits: Y_NORMAL_WORK_LIMITS });

function play(prefix: string[], seed: number, seat: 1 | 2, variant: YVariant) {
  let state = replay(prefix);
  let ply = prefix.length;
  const actions = [];
  let openingKey = state.colocacoes === 3 ? canonical(state) : undefined;
  while (state.estado === 'a-jogar') {
    const level = state.jogadorAtual === `jogador${seat}` ? 3 : 2;
    const turnSeed = (seed + Math.imul(ply, 0x9e3779b9)) >>> 0;
    const { bestMove, stats } = computeY({
      version: '1.0', requestId: `${seed}-${seat}-${ply}`, gameId: 'y', mode: 'competitive',
      state, level, seed: turnSeed,
    }, { variant });
    if (!bestMove) throw new Error('Missing action');
    const next = aplicarJogada(state, bestMove);
    if (next === state) throw new Error('Illegal action');
    actions.push({ move: actionCode(bestMove), level, ...stats });
    if (next.colocacoes === 3 && !openingKey) openingKey = canonical(next);
    state = next;
    if (++ply > 94) throw new Error('Unfinished game');
  }
  return { kind: 'game', prefix, seed, seat, openingKey, state: state.estado, won: state.estado === `vitoria-jogador${seat}`, actions };
}

for (const [suite, pairs] of [['prescribed', prescribed], ['empty', empty]] as const) {
  let total = 0;
  let swaps = 0;
  let cutoffs = 0;
  const keys = new Set<string>();
  const latencies: number[] = [];
  const wins = { 1: 0, 2: 0 };
  for (const { prefix, seed } of pairs) {
    for (const seat of [1, 2] as const) {
      const game = play(prefix, seed, seat, variant);
      record({ ...game, suite });
      total++;
      wins[seat] += Number(game.won);
      swaps += Number(prefix.includes('swap') || game.actions.some(action => action.move === 'swap'));
      if (game.openingKey) keys.add(game.openingKey);
      for (const move of game.actions) {
        if (move.level !== 3) continue;
        cutoffs += Number(move.deadlineReached);
        latencies.push(move.elapsedMs);
      }
    }
    if (total % 10 === 0) console.log(variant, suite, total, wins);
  }
  latencies.sort((a, b) => a - b);
  const percentile = (fraction: number) => latencies[Math.ceil(fraction * latencies.length) - 1];
  const summary = { kind: 'summary', suite, total, wins, swaps, distinctPrefixes: keys.size, cutoffs,
    p50: percentile(0.5), p95: percentile(0.95), max: latencies.at(-1) };
  record(summary);
  console.log(summary);
}
