/**
 * Dominório TypeScript engine shared by the worker (when WASM is missing) and by the client's
 * inline fallback (when no worker can run): didactic beginner move, opening book, then an
 * iterative-deepening alpha-beta search with an optional near-best random pick.
 */
import type { AIDifficulty, AIResponse, DifficultyParams, Side } from './types';
import * as bitboard from './bitboard';
import openingBook from './book.json';
import { selectDidacticBeginnerMove } from './difficulty-policy';

const INF = 30000;
const MATE = 29000;

function fnv1a32(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seeded runs mix the seed with the position key; without a seed only benchmarks stay deterministic. */
export function createRandom(seed: number | undefined, key: string, deterministic = false): () => number {
  if (typeof seed !== 'number' || !Number.isFinite(seed)) {
    return deterministic ? mulberry32(fnv1a32(key)) : Math.random;
  }
  return mulberry32(((Math.trunc(seed) >>> 0) ^ fnv1a32(key)) >>> 0);
}

export function positionKey(low: number, high: number, side: Side, plyCount: number, difficulty: AIDifficulty): string {
  return `${low}:${high}:${side}:${plyCount}:${difficulty}`;
}

function result(id: number, bestMove: number, fields: Partial<AIResponse> = {}): AIResponse {
  return {
    type: 'result',
    id,
    bestMove,
    depthReached: 0,
    nodesSearched: 0,
    principalVariation: bestMove >= 0 ? [bestMove] : [],
    elapsedMs: 0,
    ttHitRate: 0,
    score: 0,
    fromBook: false,
    usedWasm: false,
    ...fields,
  };
}

/** Beginner's didactic move, then the opening book; null when a search is needed. */
export function quickMove(
  id: number, low: number, high: number, side: Side, plyCount: number, difficulty: AIDifficulty, random: () => number,
): AIResponse | null {
  if (difficulty === 'beginner') {
    const move = selectDidacticBeginnerMove(bitboard.generateMoves(low, high, side), side);
    if (move !== null) return result(id, move);
  }
  if (plyCount > (openingBook.maxPly || 6)) return null;
  const entries = (openingBook.entries as Record<string, number[]>)[`${low.toString(16)}:${high.toString(16)}:${side}`];
  const move = entries?.length ? entries[Math.floor(random() * entries.length)] : undefined;
  return move === undefined ? null : result(id, move, { fromBook: true });
}

export function searchTS(
  id: number, low: number, high: number, side: Side, params: DifficultyParams, random: () => number,
): AIResponse {
  const startTime = performance.now();
  const deadline = startTime + params.timeBudgetMs;
  let nodes = 0;
  let aborted = false;
  const moves = bitboard.generateMoves(low, high, side);
  if (moves.length === 0) return result(id, -1, { score: -MATE, elapsedMs: performance.now() - startTime });

  const negamax = (occLow: number, occHigh: number, current: Side, depth: number, alpha: number, beta: number, ply: number): number => {
    nodes++;
    if ((nodes & 1023) === 0 && performance.now() >= deadline) {
      aborted = true;
      return 0;
    }
    if (bitboard.countMoves(occLow, occHigh, current) === 0) return -MATE + ply;
    if (depth === 0) return bitboard.evaluateAdvanced(occLow, occHigh, current);
    let best = -INF;
    const children = bitboard.orderMoves(occLow, occHigh, bitboard.generateMoves(occLow, occHigh, current), current);
    for (const mv of children) {
      const [nextLow, nextHigh] = bitboard.applyMove(occLow, occHigh, mv, current);
      const score = -negamax(nextLow, nextHigh, (1 - current) as Side, depth - 1, -beta, -alpha, ply + 1);
      if (aborted) return 0;
      best = Math.max(best, score);
      alpha = Math.max(alpha, score);
      if (alpha >= beta) break;
    }
    return best;
  };

  const ordered = bitboard.orderMoves(low, high, moves, side);
  let bestMove = -1;
  let bestScore = -INF;
  let depthReached = 0;
  for (let depth = 1; depth <= params.maxDepth; depth++) {
    aborted = false;
    let alpha = -INF;
    let currentBest = ordered[0] ?? -1;
    for (const mv of ordered) {
      const [nextLow, nextHigh] = bitboard.applyMove(low, high, mv, side);
      const score = -negamax(nextLow, nextHigh, (1 - side) as Side, depth - 1, -INF, -alpha, 1);
      if (aborted) break;
      if (score > alpha) {
        alpha = score;
        currentBest = mv;
      }
    }
    if (aborted) break;
    depthReached = depth;
    bestScore = alpha;
    bestMove = currentBest;
  }

  // Easier levels pick at random among the top moves within `scoreDelta` of the best.
  if (params.topN > 0 && moves.length > 1) {
    const scored = ordered.slice(0, params.topN).map((move) => {
      const [nextLow, nextHigh] = bitboard.applyMove(low, high, move, side);
      return { move, score: -bitboard.evaluateAdvanced(nextLow, nextHigh, (1 - side) as Side) };
    }).sort((a, b) => b.score - a.score);
    const topScore = scored[0]?.score ?? 0;
    const candidates = scored.filter((entry) => topScore - entry.score <= params.scoreDelta);
    const selected = candidates.length > 1 ? candidates[Math.floor(random() * candidates.length)] : undefined;
    if (selected) {
      bestMove = selected.move;
      bestScore = selected.score;
    }
  }

  return result(id, bestMove, { depthReached, nodesSearched: nodes, score: bestScore, elapsedMs: performance.now() - startTime });
}
