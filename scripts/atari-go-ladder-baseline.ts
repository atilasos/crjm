import { join } from 'node:path';
import type { DifficultyLevel } from '../src/ai-core';
import { calcularJogadasValidas, colocarPedra, criarEstadoInicial, encontrarGrupo, encontrarGruposEmAtari, isJogadaValida } from '../src/games/atari-go/logic';
import type { AtariGoState, Posicao } from '../src/games/atari-go/types';
import { createRandom, deriveSeed, DIFFICULTY_PROFILES, LADDER, LEVELS, parseOptionalSeed, percentile, positiveInt, positiveNum, runMirrorRuns, saveStampedArtifacts, winnerForPerspective } from './lib/arena-runner';

interface HarnessOptions { gamesPerMirror: number; maxPliesPerGame: number; budgetScale: number; seed: number | null; }
interface GameRun { gameId: string; strongerLevel: DifficultyLevel; weakerLevel: DifficultyLevel; strongerAs: 'jogador1' | 'jogador2'; winner: 'stronger' | 'weaker' | 'draw-timeout'; plies: number; decisions: Array<{ level: DifficultyLevel; elapsedMs: number; legal: boolean }>; }
const POLICY: Record<DifficultyLevel, [number, number, 0 | 1 | 2]> = { 1: [6, 0.55, 0], 2: [10, 0.35, 0], 3: [13, 0.2, 0], 4: [24, 0.08, 1], 5: [40, 0.02, 2] };
const T1_MIN: Record<string, number> = { '2>1': 0.62, '3>2': 0.6, '4>3': 0.57, '5>4': 0.55 };

function simMove(state: AtariGoState, move: Posicao, player: AtariGoState['jogadorAtual']) {
  const next = colocarPedra({ ...state, jogadorAtual: player, jogadasValidas: calcularJogadasValidas(state.tabuleiro, player), estado: 'a-jogar' }, move);
  const black = player === 'jogador1';
  return {
    next, win: next.estado === (black ? 'vitoria-jogador1' : 'vitoria-jogador2'),
    cap: Math.max(0, black ? next.pedrasCapturadas.brancas - state.pedrasCapturadas.brancas : next.pedrasCapturadas.pretas - state.pedrasCapturadas.pretas),
    atari: encontrarGruposEmAtari(next.tabuleiro, black ? 'branca' : 'preta').length,
    libs: encontrarGrupo(next.tabuleiro, move)?.liberdades.length ?? 0,
  };
}

function scoreMoves(state: AtariGoState, player: AtariGoState['jogadorAtual'], cap: number) {
  const legal = state.jogadasValidas.length ? state.jogadasValidas : calcularJogadasValidas(state.tabuleiro, player);
  const lim = Math.max(1, Math.min(legal.length, cap));
  return legal.map((move, i) => {
    if (i >= lim) return { move, s: -Infinity };
    const m = simMove(state, move, player);
    return { move, s: Number(m.win) * 1000 + m.cap * 350 + m.atari * 40 + m.libs * 6 - (Math.abs(move.linha - 4) + Math.abs(move.coluna - 4)) };
  }).sort((a, b) => (b.s - a.s) || (a.move.linha - b.move.linha) || (a.move.coluna - b.move.coluna));
}

function safetyScore(state: AtariGoState, player: AtariGoState['jogadorAtual'], level: DifficultyLevel, cand: { move: Posicao; s: number }, look: 0 | 1 | 2, rnd: () => number): number {
  const m = simMove(state, cand.move, player);
  if (m.win) return 100_000;
  if (!look) return cand.s;
  const opp = player === 'jogador1' ? 'jogador2' : 'jogador1';
  const oppMoves = m.next.jogadasValidas.length ? m.next.jogadasValidas : calcularJogadasValidas(m.next.tabuleiro, opp);
  if (!oppMoves.length) return cand.s + 60;
  const oppScored = look === 2 ? scoreMoves(m.next, opp, Math.min(POLICY[level][0], 8)) : oppMoves.map(move => ({ move, s: 0 }));
  let worst = Infinity;
  for (const oc of oppScored.slice(0, look === 2 ? 4 : 6)) {
    const om = simMove(m.next, oc.move, opp);
    if (om.win) { worst = Math.min(worst, cand.s - 900); continue; }
    worst = Math.min(worst, look === 1 ? cand.s - om.cap * 180 : (scoreMoves(om.next, player, Math.min(POLICY[level][0], 12))[0]?.s ?? cand.s - 120) - om.cap * 120);
  }
  return Number.isFinite(worst) ? worst + rnd() * 0.001 : cand.s;
}

function chooseMove(state: AtariGoState, level: DifficultyLevel, rnd: () => number): Posicao | null {
  const [evalCap, blunder, look] = POLICY[level];
  const scored = scoreMoves(state, state.jogadorAtual, evalCap), first = scored[0];
  if (!first) return null;
  if (!look) {
    let rank = 0;
    if (scored.length > 1 && rnd() < blunder) {
      const w = Math.min(scored.length - 1, level <= 1 ? 4 : level === 2 ? 3 : level === 3 ? 2 : 1);
      if (w > 0) rank = 1 + Math.floor(rnd() * w);
    }
    const target = scored[rank]?.s ?? first.s;
    const tied = scored.filter(e => e.s === target);
    return (tied[Math.floor(rnd() * tied.length)] ?? scored[rank] ?? first).move;
  }
  let best = first, bestS = -Infinity;
  for (const c of scored.slice(0, level >= 5 ? 8 : 6)) {
    const sc = safetyScore(state, state.jogadorAtual, level, c, look, rnd);
    if (sc > bestS || (Math.abs(sc - bestS) < 1e-9 && rnd() < 0.5)) { bestS = sc; best = c; }
  }
  return best.move;
}

function runGame(strongerLevel: DifficultyLevel, weakerLevel: DifficultyLevel, strongerAs: 'jogador1' | 'jogador2', gameId: string, options: HarnessOptions): GameRun {
  const rnd = createRandom(deriveSeed(options.seed, `${gameId}:${strongerLevel}:${weakerLevel}:${strongerAs}`));
  let state = criarEstadoInicial('dois-jogadores'), ply = 0;
  const decisions: GameRun['decisions'] = [];
  while (state.estado === 'a-jogar' && ply < options.maxPliesPerGame) {
    const level = state.jogadorAtual === strongerAs ? strongerLevel : weakerLevel, t0 = performance.now();
    const move = chooseMove(state, level, rnd);
    const legal = move ? isJogadaValida(state, move) : state.jogadasValidas.length === 0;
    decisions.push({ level, elapsedMs: Math.max(0, performance.now() - t0), legal });
    if (!legal || !move) break;
    state = colocarPedra(state, move);
    ply++;
  }
  const winner: GameRun['winner'] = state.estado !== 'a-jogar' ? winnerForPerspective(state.estado, strongerAs)
    : ((strongerAs === 'jogador1' ? state.pedrasCapturadas.pretas : state.pedrasCapturadas.brancas) > (strongerAs === 'jogador1' ? state.pedrasCapturadas.brancas : state.pedrasCapturadas.pretas) ? 'weaker' : 'stronger');
  return { gameId, strongerLevel, weakerLevel, strongerAs, winner, plies: ply, decisions };
}

async function main() {
  const options: HarnessOptions = {
    gamesPerMirror: positiveInt(process.env.ATARIGO_GAMES_PER_MIRROR, 10), maxPliesPerGame: positiveInt(process.env.ATARIGO_MAX_PLIES, 72),
    budgetScale: positiveNum(process.env.ATARIGO_BUDGET_SCALE, 1), seed: parseOptionalSeed('ATARIGO_SEED'),
  };
  console.log('[atari-go-baseline] starting', options);
  const results = await runMirrorRuns(options.gamesPerMirror, (s, w, as, id) => runGame(s, w, as, id, options));
  const elapsed: Record<DifficultyLevel, number[]> = { 1: [], 2: [], 3: [], 4: [], 5: [] };
  let totalDecisions = 0;
  for (const r of results) for (const d of r.decisions) if (d.legal) { totalDecisions++; elapsed[d.level].push(d.elapsedMs); }
  const ladder = LADDER.map(([strongerLevel, weakerLevel]) => {
    const sub = results.filter(r => r.strongerLevel === strongerLevel && r.weakerLevel === weakerLevel);
    const strongerWins = sub.filter(r => r.winner === 'stronger').length, weakerWins = sub.filter(r => r.winner === 'weaker').length;
    const wr = sub.length ? strongerWins / sub.length : 0;
    return { strongerLevel, weakerLevel, games: sub.length, strongerWins, weakerWins, draws: sub.length - strongerWins - weakerWins, strongerWinrate: Number(wr.toFixed(4)), t1Pass: wr >= (T1_MIN[`${strongerLevel}>${weakerLevel}`] ?? 0.6) };
  });
  const t2ByLevel = Object.fromEntries(LEVELS.map(l => {
    const p50 = percentile(elapsed[l], 0.5, 'floor'), p95 = percentile(elapsed[l], 0.95, 'floor'), budgetMs = Math.max(1, Math.round(DIFFICULTY_PROFILES[l].timeBudgetMs * options.budgetScale));
    return [l, { p50, p95, budgetMs, t2Pass: p50 <= budgetMs && p95 <= Math.max(p50 * 3, 1) }];
  })) as Record<DifficultyLevel, { p50: number; p95: number; budgetMs: number; t2Pass: boolean }>;
  const failedPairs = ladder.filter(r => !r.t1Pass).map(r => `N${r.strongerLevel}>N${r.weakerLevel}`);
  const failedLevels = LEVELS.filter(l => !t2ByLevel[l].t2Pass).map(Number);
  const monotonicSteps = ([[1, 2], [2, 3], [3, 4], [4, 5]] as Array<[DifficultyLevel, DifficultyLevel]>).map(([fromLevel, toLevel]) => ({
    fromLevel, toLevel, fromP50: t2ByLevel[fromLevel].p50, toP50: t2ByLevel[toLevel].p50, pass: t2ByLevel[toLevel].p50 >= t2ByLevel[fromLevel].p50,
  }));
  const monotonicPassCount = monotonicSteps.filter(s => s.pass).length, monotonicPassRequired = Math.max(1, monotonicSteps.length - 1);
  const baseline = {
    generatedAt: new Date().toISOString(), options, totals: { games: results.length, decisions: totalDecisions }, ladder, t2ByLevel,
    nC2: { failedPairs, passAll: !failedPairs.length },
    nC3: { failedLevels, monotonicSteps, monotonicPassCount, monotonicPassRequired, passAll: !failedLevels.length && monotonicPassCount >= monotonicPassRequired },
    gameRuns: results,
  };
  const baseDir = process.env.ATARIGO_BASELINE_OUT_DIR ?? join(import.meta.dir, '..', 'artifacts', 'atari-go-baseline');
  const { outputDir, latestDir } = await saveStampedArtifacts(baseDir, baseline.generatedAt, { 'baseline.json': `${JSON.stringify(baseline, null, 2)}\n` });
  console.log(`[atari-go-baseline] artifacts written to ${outputDir}\n[atari-go-baseline] latest snapshot updated at ${latestDir}`);
  console.log(`[atari-go-baseline] done: games=${baseline.totals.games}, decisions=${baseline.totals.decisions}, nC2Pass=${baseline.nC2.passAll}, nC3Pass=${baseline.nC3.passAll}`);
}
main().catch(e => { console.error('[atari-go-baseline] fatal', e); process.exit(1); });
