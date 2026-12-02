import { actionCode, canonical, decodeAction, indices, isReserved, json, openingClass, replay, sha256, strata, stream, type Pair } from '../../../scripts/y-arena-data';
import { engineHash, workerHash } from '../../../scripts/y-arena-runtime';
import { searchLevelFive, Y_LEVEL_FIVE_WORK_LIMITS } from '../../../src/games/y/ai/level-five';
import { Y_LEVEL_FOUR_WORK_LIMITS } from '../../../src/games/y/ai/level-four';
import { getYPhase } from '../../../src/games/y/ai/level-three';
import { inspectReferencePosition } from '../../../scripts/y-external-reference';
import { aplicarJogada, getJogadasValidas } from '../../../src/games/y/logic';
import type { YState } from '../../../src/games/y/types';

type Seat = YState['jogadorAtual'];
type WorkLimits = { [K in ReturnType<typeof getYPhase>]: number };
type Decision = {
  player: Seat; action: string; seed: number; elapsedMs: number; phase: ReturnType<typeof getYPhase>;
  timeout: boolean; workLimit?: number; nodes?: number; deadlineReached?: boolean; simulations: number;
};
type RecordBySeat = { [K in Seat]: number };
type PairRecord = { pair: Pair; games: { candidate: Seat; winner: Seat; actions: string[]; decisions: Decision[] }[] };
type Report = {
  seed: string; pairSha256: string; engineSha256: string; workerSha256: string; referenceSha256: string;
  opponent: 'reference' | 'n4'; mode: 'normal' | 'reduced' | 'empty'; records: PairRecord[];
  n4Reduced: WorkLimits | null; n5Reduced: WorkLimits | null;
  summary: { wins: RecordBySeat; pairWins: number[]; timeouts: number };
};
function advance(state: YState, action: string) {
  const move = decodeAction(action);
  const next = aplicarJogada(state, move);
  if (next === state || next.jogadorAtual === state.jogadorAtual) throw new Error('Illegal recorded action or turn');
  if (move.type === 'swap') {
    if (!state.podeTrocar || next.podeTrocar || next.colocacoes !== state.colocacoes
      || next.cores.jogador1 !== state.cores.jogador2 || next.cores.jogador2 !== state.cores.jogador1
      || json(state.tabuleiro) !== json(next.tabuleiro)) throw new Error('Pie transition mismatch');
  } else if (next.colocacoes !== state.colocacoes + 1 || next.podeTrocar !== (next.colocacoes === 1)
    || next.tabuleiro[move.node] !== state.cores[state.jogadorAtual]
    || next.cores.jogador1 !== state.cores.jogador1 || next.cores.jogador2 !== state.cores.jogador2) {
    throw new Error('Placement transition mismatch');
  }
  const independent = inspectReferencePosition(next);
  const winner = next.estado === 'vitoria-jogador1' ? 0 : next.estado === 'vitoria-jogador2' ? 1 : -1;
  const legal = getJogadasValidas(next).map(item => item.type === 'swap' ? independent.swapIndex : indices.get(item.node));
  if (independent.winner !== winner || independent.color !== (next.cores[next.jogadorAtual] === 'azul' ? 1 : 2)
    || independent.legal.join(',') !== legal.join(',')) throw new Error('Independent rules check disagrees');
  return next;
}

const paths = process.argv.slice(2);
if (!paths.length) throw new Error('Pass one or more confirmation reports');
const [expectedEngine, expectedWorker, reference] = await Promise.all([
  engineHash(), workerHash(), Bun.file('scripts/y-external-reference.ts').text(),
]);
const positions = new Set<string>();
const seeds = new Set<number>();
const verdicts = [];
for (const path of paths) {
  const file = Bun.file(path);
  const bytes = path.endsWith('.zst')
    ? await new Response(Bun.spawn(['zstd', '-qdc', path], { stdout: 'pipe' }).stdout).text() : await file.text();
  const report: Report = JSON.parse(bytes);
  if (!report.seed.startsWith('y-n5-dev-a3-confirm-') || report.engineSha256 !== expectedEngine
    || report.workerSha256 !== expectedWorker || report.referenceSha256 !== sha256(reference)
    || report.pairSha256 !== sha256(json(report.records.map(record => record.pair)))) throw new Error('Report fingerprint mismatch');
  const wins = { jogador1: 0, jogador2: 0 };
  const expectedSize = report.mode === 'empty' ? 25 : 50;
  if (report.records.length !== expectedSize) throw new Error('Unexpected pair count');
  const classes = { corner: 0, edge: 0, interior: 0 };
  const pairWins: number[] = [];
  let checkedMoves = 0;
  let timeouts = 0;
  const reproduced = { opening: 0, midgame: 0, endgame: 0, clockCutoffs: 0 };
  for (const { pair, games } of report.records) {
    if (!Number.isInteger(pair.seed) || pair.seed < 0 || pair.seed >= 2 ** 31 || seeds.has(pair.seed)
      || games.length !== 2 || games[0]?.candidate !== 'jogador1' || games[1]?.candidate !== 'jogador2') {
      throw new Error('Invalid paired seed or places');
    }
    seeds.add(pair.seed);
    const root = pair.prefix.reduce(advance, replay([]));
    const key = canonical(root);
    if (report.mode !== 'empty') {
      if (root.colocacoes !== 3 || isReserved(key) || positions.has(key)) throw new Error('Invalid development prefix');
      positions.add(key);
      classes[openingClass(pair.prefix[0]!)]++;
    } else if (pair.prefix.length) throw new Error('Nonempty initial state');

    let winsInPair = 0;
    for (const game of games) {
      let state = root;
      const nextSeed = stream(String(pair.seed), 'decisions');
      const actions = [...pair.prefix];
      for (const decision of game.decisions) {
        const { player, phase, nodes, workLimit, action, seed, elapsedMs } = decision;
        if (state.estado !== 'a-jogar' || state.jogadorAtual !== player || phase !== getYPhase(state.colocacoes) || nextSeed() !== seed
          || !Number.isFinite(elapsedMs) || elapsedMs < 0) throw new Error('Decision metadata mismatch');
        const external = report.opponent === 'reference' && player !== game.candidate;
        const isCandidate = player === game.candidate;
        const expectedWork = isCandidate
          ? (report.n5Reduced ?? Y_LEVEL_FIVE_WORK_LIMITS)[phase]
          : (report.n4Reduced ?? Y_LEVEL_FOUR_WORK_LIMITS)[phase];
        if (external ? decision.simulations !== 2000 : !Number.isSafeInteger(nodes)
          || nodes === undefined || workLimit !== expectedWork || nodes < 0 || nodes > workLimit) {
          throw new Error('Invalid work telemetry');
        }
        timeouts += Number(decision.timeout);
        if (player === game.candidate && nodes !== undefined &&
          (reproduced[phase] < 4 || (decision.deadlineReached && reproduced.clockCutoffs < 4))) {
          const repeated = searchLevelFive({ state, seed, deadline: Infinity, options: { workLimit: nodes } });
          if (!repeated.move || actionCode(repeated.move) !== action || repeated.stats.nodes !== nodes
            || repeated.stats.simulations !== decision.simulations) throw new Error('Move differs at recorded work');
          reproduced[phase]++;
          reproduced.clockCutoffs += Number(decision.deadlineReached);
        }
        const next = advance(state, action);
        if (state.colocacoes < 3 && next.colocacoes === 3 && isReserved(canonical(next))) throw new Error('Unexpected reserved partition');
        actions.push(action);
        state = next;
        checkedMoves++;
      }
      if (state.estado !== `vitoria-${game.winner}` || actions.join(',') !== game.actions.join(',')) {
        throw new Error('Replay winner or action list mismatch');
      }
      if (game.winner === game.candidate) {
        wins[game.candidate]++;
        winsInPair++;
      }
    }
    pairWins.push(winsInPair);
  }
  if (report.mode !== 'empty' && json(classes) !== json(strata)) throw new Error('Prefix strata mismatch');
  if (timeouts || report.summary.timeouts !== timeouts || json(report.summary.wins) !== json(wins)
    || json(report.summary.pairWins) !== json(pairWins)) throw new Error('Replay totals differ from summary');
  verdicts.push({ seed: report.seed, sha256: sha256(bytes), pairs: report.records.length, checkedMoves, wins, timeouts, reproduced });
}
console.log(json(verdicts));
