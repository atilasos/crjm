import { readFile, writeFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import { parseArgs } from 'node:util';
import { actionCode, canonical, decodeAction, isReserved, json, replay, stream } from '../../../scripts/y-arena-data';
import { computeY, getYPhase, Y_DIFFICULTIES, Y_LEVEL_FIVE_VARIANT, Y_LEVEL_FIVE_WORK_LIMITS, type YPhase } from '../../../src/games/y/ai/engine';
import { getJogadasValidas } from '../../../src/games/y/logic';
import type { YState } from '../../../src/games/y/types';

const { values } = parseArgs({ options: {
  input: { type: 'string', multiple: true }, out: { type: 'string' },
} });
if (!values.input?.length || !values.out) throw new Error('Required --input REPORT [--input REPORT] --out PATH');

const record = (value: unknown) =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {};
const phases: YPhase[] = ['opening', 'midgame', 'endgame'];
const cases: Record<YPhase, { moves: string[]; state: YState }[]> = { opening: [], midgame: [], endgame: [] };
const seen = new Set<string>();
for (const path of values.input) {
  const { results } = record(JSON.parse(await readFile(path, 'utf8')));
  if (!Array.isArray(results)) throw new Error('Expected development results');
  for (const result of results) {
    const { games } = record(result);
    if (!Array.isArray(games)) throw new Error('Missing games');
    for (const game of games) {
      const row = record(game);
      if (!Array.isArray(row.moves)) throw new Error('Missing moves');
      const moves = row.moves.map(move => actionCode(decodeAction(move)));
      let third = 0;
      const thirdTurn = moves.findIndex(move => move !== 'swap' && ++third === 3);
      if (thirdTurn < 0 || isReserved(canonical(replay(moves.slice(0, thirdTurn + 1))))) {
        throw new Error('Reserved or incomplete input');
      }
      const offsets = [0, 1, 2, 3, 12, 16, 20, 24, 32, 36, 40, 44, 48, 52];
      for (const offset of offsets) {
        const prefix = moves.slice(0, offset);
        const state = replay(prefix);
        if (state.estado !== 'a-jogar') continue;
        const key = canonical(state);
        if (seen.has(key)) continue;
        seen.add(key);
        cases[getYPhase(state.colocacoes)].push({ moves: prefix, state });
      }
    }
  }
}

const random = stream('y-n5-dev-desktop-v1', 'case-order');
const report = phases.map(phase => {
  const eligible = cases[phase];
  if (eligible.length < 8) throw new Error(`Insufficient unique ${phase} cases`);
  for (let i = eligible.length - 1; i > 0; i--) {
    const j = Math.floor(random() / 2 ** 32 * (i + 1));
    [eligible[i], eligible[j]] = [eligible[j]!, eligible[i]!];
  }
  const decisions = eligible.slice(0, 8).map(({ moves, state }, i) => {
    const seed = random() & 0x7fffffff;
    const start = performance.now();
    const response = computeY({
      version: '1.0', requestId: `n5-desktop-${phase}-${i}`, gameId: 'y', mode: 'competitive', state, level: 5, seed,
    });
    const elapsedMs = performance.now() - start;
    if (!response.bestMove || !getJogadasValidas(state).some(move => actionCode(move) === actionCode(response.bestMove!))) {
      throw new Error('Illegal N5 action');
    }
    const { stats } = response;
    return { moves, seed, placements: state.colocacoes, action: actionCode(response.bestMove), elapsedMs, stats };
  });
  const latency = decisions.map(decision => decision.elapsedMs).sort((a, b) => a - b);
  return { phase, p50Ms: latency[Math.ceil(latency.length / 2) - 1], p95Ms: latency[Math.ceil(latency.length * .95) - 1],
    maxMs: latency.at(-1), deadlineHits: decisions.filter(decision => decision.stats.deadlineReached).length, decisions };
});
const result = { runtime: `Bun ${Bun.version}`, cpu: cpus()[0]?.model, profile: Y_DIFFICULTIES[5], variant: Y_LEVEL_FIVE_VARIANT,
  workLimits: Y_LEVEL_FIVE_WORK_LIMITS, phases: report };
await writeFile(values.out, json(result));
process.stdout.write(json({ ...result, phases: report.map(({ decisions, ...summary }) => summary) }));
