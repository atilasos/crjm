import { indexedProdutoBoard, produtoCellIndex, produtoNeighbors, produtoPositions, scoreIndexedProduto } from '../logic';
import type { JogadaDupla, Pontuacao, ProdutoState } from '../types';
import { DIFFICULTY_PRESETS, type AIDifficulty, type ProdutoPackedMove, type ProdutoPackedState } from './types';

const centerDistances = produtoPositions.map(({ q, r }) => Math.abs(q) + Math.abs(r) + Math.abs(q + r));
const stones = ['preta', 'branca'] as const;
type Side = 0 | 1;

interface DifficultyTuning {
  topCells: number;
  maxCandidates: number;
  responseCandidates: number;
  lookahead: boolean;
  pickFromTop: number;
}

const TUNING: Record<AIDifficulty, DifficultyTuning> = {
  easy: { topCells: 6, maxCandidates: 20, responseCandidates: 8, lookahead: false, pickFromTop: 3 },
  medium: { topCells: 8, maxCandidates: 36, responseCandidates: 10, lookahead: false, pickFromTop: 2 },
  hard: { topCells: 10, maxCandidates: 60, responseCandidates: 12, lookahead: true, pickFromTop: 1 },
  'very-hard': { topCells: 12, maxCandidates: 90, responseCandidates: 14, lookahead: true, pickFromTop: 1 },
  max: { topCells: 14, maxCandidates: 120, responseCandidates: 18, lookahead: true, pickFromTop: 1 },
};

function countAdjacentOccupied(board: Uint8Array, index: number): number {
  let count = 0;
  for (const neighbor of produtoNeighbors[index]!) {
    const cell = board[neighbor];
    if (cell === 1 || cell === 2) count++;
  }
  return count;
}

function buildCandidateMoves(
  board: Uint8Array, side: Side, opening: boolean, topCells: number, limit: number,
): ProdutoPackedMove[] {
  const ranked: Array<{ index: number; priority: number }> = [];
  for (let index = 0; index < board.length; index++) {
    if (board[index] === 0) {
      ranked.push({ index, priority: countAdjacentOccupied(board, index) * 32 - centerDistances[index]! });
    }
  }
  ranked.sort((a, b) => b.priority - a.priority);
  const cells = ranked.slice(0, topCells);
  const colors: readonly Side[] = [side, side === 0 ? 1 : 0];
  const moves: ProdutoPackedMove[] = [];
  for (let i = 0; i < cells.length; i++) {
    const posA = cells[i]!.index;
    if (opening) {
      for (const colorA of colors) moves.push({ posA, colorA, posB: -1, colorB: colorA });
      continue;
    }
    for (let j = i + 1; j < cells.length; j++) {
      const posB = cells[j]!.index;
      for (const colorA of colors) {
        for (const colorB of colors) {
          moves.push({ posA, colorA, posB, colorB });
          if (moves.length === limit) return moves;
        }
      }
    }
  }
  return moves;
}

function scoreBoard(board: Uint8Array, side: Side, empty: number): number {
  const own = scoreIndexedProduto(board, side === 0 ? 1 : 2);
  const opponent = scoreIndexedProduto(board, side === 0 ? 2 : 1);
  if (empty === 0) return scoreTerminalResult(own, opponent);

  let score = own.produto * 1.2 - opponent.produto * 1.45;
  if (own.segundoMaiorGrupo === 0) score -= 220;
  else score += own.segundoMaiorGrupo / own.maiorGrupo * 80;
  if (opponent.segundoMaiorGrupo === 0) {
    if (opponent.totalPecas > 0) score += 240;
  } else {
    score -= (opponent.maiorGrupo - opponent.segundoMaiorGrupo) * 4;
  }
  return score - own.totalPecas * 0.12 + opponent.totalPecas * 0.08;
}

function scoreTerminalResult(own: Pontuacao, opponent: Pontuacao): number {
  if (own.produto !== opponent.produto) {
    return own.produto > opponent.produto ? 100_000 : -100_000;
  }
  if (own.totalPecas !== opponent.totalPecas) {
    return own.totalPecas < opponent.totalPecas ? 100_000 : -100_000;
  }
  return 0;
}

function combineLookaheadScore(immediateScore: number, replyScoresForUs: number[]): number {
  if (replyScoresForUs.length === 0) return immediateScore + 400;
  return immediateScore + Math.min(...replyScoresForUs) * 0.8;
}

function rankOpponentScores(scores: number[], limit: number): number[] {
  return [...scores].sort((a, b) => b - a).slice(0, Math.max(0, limit));
}

function put(board: Uint8Array, move: ProdutoPackedMove): void {
  board[move.posA] = move.colorA + 1;
  if (move.posB >= 0) board[move.posB] = move.colorB + 1;
}

function remove(board: Uint8Array, move: ProdutoPackedMove): void {
  board[move.posA] = 0;
  if (move.posB >= 0) board[move.posB] = 0;
}

function scoreMove(
  board: Uint8Array, move: ProdutoPackedMove, side: Side, opening: boolean,
  empty: number, tuning: DifficultyTuning, deadline: number,
): number {
  const placementBonus = opening ? Math.max(0, 20 - centerDistances[move.posA]! * 4)
    : (countAdjacentOccupied(board, move.posA) + countAdjacentOccupied(board, move.posB)) * 4;
  put(board, move);
  const remaining = empty - (opening ? 1 : 2);
  let score = scoreBoard(board, side, remaining) + placementBonus;
  if (tuning.lookahead) {
    const opponent = side === 0 ? 1 : 0;
    const replies = buildCandidateMoves(board, opponent, false, tuning.topCells,
      Math.min(tuning.maxCandidates, tuning.responseCandidates * 3));
    let bestReply = -Infinity;
    for (let i = 0; i < replies.length; i++) {
      if (i > 0 && Date.now() >= deadline) break;
      const reply = replies[i]!;
      put(board, reply);
      bestReply = Math.max(bestReply, scoreBoard(board, opponent, remaining - 2));
      remove(board, reply);
    }
    score += replies.length ? -bestReply * 0.8 : 400;
  }
  remove(board, move);
  return score;
}

function makeRng(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 0xffffffff;
  };
}

function chooseMove(
  board: Uint8Array, side: Side, opening: boolean, difficulty: AIDifficulty,
  seed: number, timeBudgetMs: number,
): ProdutoPackedMove | null {
  const tuning = TUNING[difficulty];
  const candidates = buildCandidateMoves(board, side, opening, tuning.topCells, tuning.maxCandidates);
  if (!candidates.length) return null;
  let empty = 0;
  for (const cell of board) if (cell === 0) empty++;
  const deadline = Date.now() + Math.max(1, Math.trunc(timeBudgetMs));
  const ranked: Array<{ move: ProdutoPackedMove; score: number }> = [];
  for (const move of candidates) {
    if (ranked.length && Date.now() >= deadline) break;
    ranked.push({ move, score: scoreMove(board, move, side, opening, empty, tuning, deadline) });
  }
  ranked.sort((a, b) => b.score - a.score);
  const count = Math.min(tuning.pickFromTop, ranked.length);
  return (ranked[Math.floor(makeRng(seed)() * count)] ?? ranked[0])?.move ?? null;
}

export function chooseFallbackMoveFromState(
  state: ProdutoState,
  difficulty: AIDifficulty,
  seed = Date.now(),
  timeBudgetMs = DIFFICULTY_PRESETS[difficulty].timeMs,
): JogadaDupla | null {
  const move = chooseMove(indexedProdutoBoard(state.tabuleiro), state.jogadorAtual === 'jogador1' ? 0 : 1,
    state.primeiraJogada, difficulty, seed, timeBudgetMs);
  if (!move) return null;
  return {
    pos1: { ...produtoPositions[move.posA]! },
    cor1: stones[move.colorA],
    pos2: move.posB < 0 ? null : { ...produtoPositions[move.posB]! },
    cor2: move.posB < 0 ? null : stones[move.colorB],
  };
}

export function packMove(move: JogadaDupla): ProdutoPackedMove | null {
  const posA = produtoCellIndex(move.pos1);
  if (posA < 0) return null;
  const colorA = move.cor1 === 'preta' ? 0 : 1;
  if (!move.pos2 || !move.cor2) return { posA, colorA, posB: -1, colorB: colorA };
  const posB = produtoCellIndex(move.pos2);
  return posB < 0 ? null : { posA, colorA, posB, colorB: move.cor2 === 'preta' ? 0 : 1 };
}

export const __internal = { combineLookaheadScore, rankOpponentScores, scoreTerminalResult };

export function chooseFallbackPackedMove(
  packed: ProdutoPackedState,
  difficulty: AIDifficulty,
  seed = Date.now(),
  timeBudgetMs = DIFFICULTY_PRESETS[difficulty].timeMs,
): ProdutoPackedMove | null {
  const board = Uint8Array.from(produtoPositions, (_, index) => {
    const bit = 1 << (index & 31);
    const black = index < 32 ? packed.blackLo : packed.blackHi;
    const white = index < 32 ? packed.whiteLo : packed.whiteHi;
    return black & bit ? 1 : white & bit ? 2 : 0;
  });
  return chooseMove(board, packed.playerToMove, packed.primeiraJogada, difficulty, seed, timeBudgetMs);
}
