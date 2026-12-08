import type { DifficultyLevel, GameId } from '../src/ai-core';
import type { GameStatus, Player } from '../src/types';
import {
  CLASSIC_GAME_IDS, createClassicGameRunners, DIFFICULTY_PROFILES, LADDER,
  parseFlag, parseProfile, positiveInt, positiveNum, writeOptionalCliOutput, type ClassicGameRunner,
} from './lib/arena-runner';

type Winner = 'stronger' | 'weaker' | 'draw';

export interface LadderGameDigest {
  winner: Winner; illegalMoves: number; plies?: number; strongerAs?: Player;
}

export interface PairSummary {
  strongerLevel: DifficultyLevel; weakerLevel: DifficultyLevel; games: number;
  strongerWins: number; weakerWins: number; draws: number; illegalMoves: number;
  score: number; threshold: number; monotonic: boolean; pass: boolean;
}

const CLASSIC = new Set<GameId>(['gatos-caes', 'dominorio', 'quelhas']);
const CLASSIC_GATES: Record<string, number> = { '2>1': 0.6, '3>2': 0.58, '4>3': 0.56, '5>4': 0.54 };
const OTHER_GATES: Record<string, number> = { '2>1': 0.62, '3>2': 0.6, '4>3': 0.57, '5>4': 0.55 };

export function getPairThreshold(gameId: GameId, stronger: DifficultyLevel, weaker: DifficultyLevel): number {
  return (CLASSIC.has(gameId) ? CLASSIC_GATES : OTHER_GATES)[`${stronger}>${weaker}`] ?? 0.6;
}

export function summarizePair(gameId: GameId, strongerLevel: DifficultyLevel, weakerLevel: DifficultyLevel, games: LadderGameDigest[]): PairSummary {
  const strongerWins = games.filter(g => g.winner === 'stronger').length;
  const weakerWins = games.filter(g => g.winner === 'weaker').length;
  const draws = games.length - strongerWins - weakerWins;
  const illegalMoves = games.reduce((sum, g) => sum + g.illegalMoves, 0);
  const score = games.length === 0 ? 0 : Number(((strongerWins + draws * 0.5) / games.length).toFixed(3));
  const threshold = getPairThreshold(gameId, strongerLevel, weakerLevel);
  const monotonic = score >= threshold;
  return { strongerLevel, weakerLevel, games: games.length, strongerWins, weakerWins, draws, illegalMoves, score, threshold, monotonic, pass: monotonic && illegalMoves === 0 };
}

const winnerPlayer = (status: GameStatus): Player | null =>
  status === 'vitoria-jogador1' ? 'jogador1' : status === 'vitoria-jogador2' ? 'jogador2' : null;

async function playGame(
  runner: ClassicGameRunner, strongerLevel: DifficultyLevel, weakerLevel: DifficultyLevel,
  strongerAs: Player, maxPlies: number, budgetScale: number, baseSeed: number,
): Promise<LadderGameDigest> {
  let state = runner.initial(), illegalMoves = 0, plies = 0;
  while (state.estado === 'a-jogar' && plies < maxPlies) {
    state = runner.normalize(state);
    const level = state.jogadorAtual === strongerAs ? strongerLevel : weakerLevel;
    const budgetMs = Math.max(1, Math.round(DIFFICULTY_PROFILES[level].timeBudgetMs * budgetScale));
    const response = await runner.compute(state, level, budgetMs, baseSeed + plies * 17 + level, 'ladder');
    const applied = runner.apply(state, response.bestMove);
    if (!applied.legal) { illegalMoves += 1; break; }
    state = applied.state;
    plies += 1;
  }
  const winner = winnerPlayer(state.estado);
  return { winner: winner === null ? 'draw' : winner === strongerAs ? 'stronger' : 'weaker', illegalMoves, plies, strongerAs };
}

export async function runLadder(profile = parseProfile()) {
  const requestedGame = parseFlag('game') as GameId | null;
  const defaults = profile === 'classroom' ? { gamesPerMirror: 1, maxPlies: 80, budgetScale: 0.1 } : { gamesPerMirror: 1, maxPlies: 64, budgetScale: 0.02 };
  const options = {
    gamesPerMirror: positiveInt(parseFlag('games-per-mirror'), defaults.gamesPerMirror),
    maxPlies: positiveInt(parseFlag('max-plies'), defaults.maxPlies),
    budgetScale: positiveNum(parseFlag('budget-scale'), defaults.budgetScale),
  };
  const allRunners = createClassicGameRunners();
  const runners = requestedGame && CLASSIC_GAME_IDS.includes(requestedGame) ? allRunners.filter(r => r.gameId === requestedGame) : allRunners;
  const games: Record<string, { pairs: PairSummary[]; monotonicPairs: number; allPairsMonotonic: boolean }> = {};
  const details: Array<LadderGameDigest & { gameId: GameId; strongerLevel: DifficultyLevel; weakerLevel: DifficultyLevel }> = [];
  try {
    for (const runner of runners) {
      const pairs: PairSummary[] = [];
      for (const [stronger, weaker] of LADDER) {
        const pairGames: LadderGameDigest[] = [];
        for (let sample = 0; sample < options.gamesPerMirror; sample++) {
          for (const strongerAs of ['jogador1', 'jogador2'] as Player[]) {
            const game = await playGame(runner, stronger, weaker, strongerAs, options.maxPlies, options.budgetScale, 20260710 + sample * 1000 + stronger * 100 + (strongerAs === 'jogador1' ? 1 : 2));
            pairGames.push(game);
            details.push({ ...game, gameId: runner.gameId, strongerLevel: stronger, weakerLevel: weaker });
          }
        }
        pairs.push(summarizePair(runner.gameId, stronger, weaker, pairGames));
      }
      const monotonicPairs = pairs.filter(p => p.monotonic).length;
      games[runner.gameId] = { pairs, monotonicPairs, allPairsMonotonic: monotonicPairs === pairs.length };
    }
  } finally { for (const r of allRunners) r.terminate(); }

  const illegalMoves = details.reduce((sum, g) => sum + g.illegalMoves, 0);
  const failedPairs = CLASSIC_GAME_IDS.flatMap(g => (games[g]?.pairs ?? []).filter(p => !p.pass).map(p => `${g}:N${p.strongerLevel}>N${p.weakerLevel}`));
  return {
    generatedAt: new Date().toISOString(), profile, options,
    requestedGame: requestedGame && CLASSIC_GAME_IDS.includes(requestedGame) ? requestedGame : null,
    games, totals: { games: details.length, illegalMoves }, pass: illegalMoves === 0 && failedPairs.length === 0, failedPairs, details,
  };
}

if (import.meta.main) {
  runLadder().then(async result => {
    await writeOptionalCliOutput(result);
    console.log(JSON.stringify(result, null, 2));
    if (result.totals.illegalMoves > 0) process.exitCode = 1;
  }).catch(e => { console.error('[ai-ladder] fatal', e); process.exitCode = 1; });
}
