/**
 * Evaluation function for Gatos & Cães
 *
 * The game is "Normal Play" - last player to move WINS.
 * Key factors:
 * - Mobility (number of legal moves)
 * - Territory control (exclusive regions)
 * - Center control (early game)
 * - Safe moves (guaranteed future moves)
 */

import type { CompactBoard } from './types';
import { CASAS_CENTRAIS } from '../types';

// Constants for evaluation
const INFINITY = 100000;
const WIN_SCORE = 50000;

const CENTER_MASK = CASAS_CENTRAIS.reduce((mask, { linha, coluna }) =>
  mask | (1n << BigInt(linha * 8 + coluna)), 0n);

const FULL = 0xffffffffffffffffn;
const NOT_LEFT = 0xfefefefefefefefen;
const NOT_RIGHT = 0x7f7f7f7f7f7f7f7fn;

function adjacent(bits: bigint): bigint {
  return (bits << 8n) | (bits >> 8n) | ((bits & NOT_LEFT) >> 1n) | ((bits & NOT_RIGHT) << 1n);
}

const ADJACENT_MASKS = Array.from({ length: 64 }, (_, square) => FULL & adjacent(1n << BigInt(square)));

function legalMask(board: CompactBoard, forGatos: boolean, primeiroGato: boolean, primeiroCao: boolean): bigint {
  const empty = FULL & ~(board.gatos | board.caes);
  if (forGatos) return primeiroGato ? empty & ~adjacent(board.caes) : empty & CENTER_MASK;
  return empty & ~adjacent(board.gatos) & (primeiroCao ? FULL : ~CENTER_MASK);
}

export function countLegalMoves(
  board: CompactBoard, forGatos: boolean, primeiroGato: boolean, primeiroCao: boolean,
): number {
  return popcount(legalMask(board, forGatos, primeiroGato, primeiroCao));
}

export function generateMoves(
  board: CompactBoard, forGatos: boolean, primeiroGato: boolean, primeiroCao: boolean,
): number[] {
  const moves: number[] = [];
  let mask = legalMask(board, forGatos, primeiroGato, primeiroCao);
  while (mask !== 0n) {
    moves.push(ctz64(mask));
    mask &= mask - 1n;
  }
  return moves;
}

/**
 * Evaluate a position from the perspective of the side to move
 *
 * Positive = good for side to move
 * Negative = bad for side to move
 */
export function evaluate(board: CompactBoard): number {
  const isGatosMove = board.sideToMove === 'jogador1';

  // Count moves for both sides
  const empty = FULL & ~(board.gatos | board.caes);
  const own = isGatosMove ? board.gatos : board.caes;
  const enemy = isGatosMove ? board.caes : board.gatos;
  const ownTerritory = empty & ~adjacent(enemy);
  const enemyTerritory = empty & ~adjacent(own);
  const myMoves = isGatosMove
    ? popcount(board.primeiroGatoColocado ? ownTerritory : empty & CENTER_MASK)
    : popcount(board.primeiroCaoColocado ? ownTerritory : ownTerritory & ~CENTER_MASK);
  if (myMoves === 0) return -WIN_SCORE;
  const oppMoves = isGatosMove
    ? popcount(board.primeiroCaoColocado ? enemyTerritory : enemyTerritory & ~CENTER_MASK)
    : popcount(board.primeiroGatoColocado ? enemyTerritory : empty & CENTER_MASK);

  const phase = Math.min((popcount(board.gatos) + popcount(board.caes)) / 30, 1);
  const mobilityWeight = 100 + Math.floor(phase * 150);
  let score = (myMoves - oppMoves) * mobilityWeight;
  score += (popcount(ownTerritory & ~enemyTerritory) - popcount(enemyTerritory & ~ownTerritory)) * 50;
  if (phase < 0.3) score += (popcount(own & CENTER_MASK) - popcount(enemy & CENTER_MASK)) * 30;
  if (phase > 0.7) score += (myMoves + oppMoves) % 2 ? 20 : -20;
  score += (countSafeMoves(ownTerritory) - countSafeMoves(enemyTerritory)) * 40;

  return score;
}

// A legal cell is safe when at least two of its neighbors are also legal.
function countSafeMoves(legal: bigint): number {
  const up = legal << 8n;
  const down = legal >> 8n;
  const left = (legal & NOT_RIGHT) << 1n;
  const right = (legal & NOT_LEFT) >> 1n;
  return popcount(legal & ((up & down) | (left & right) | ((up | down) & (left | right))));
}

function ctz64(n: bigint): number {
  const low = Number(n & 0xffffffffn);
  if (low) return 31 - Math.clz32(low & -low);
  const high = Number(n >> 32n);
  return high ? 63 - Math.clz32(high & -high) : 64;
}

function popcount32(n: number): number {
  n -= (n >>> 1) & 0x55555555;
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
  return Math.imul((n + (n >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

function popcount(n: bigint): number {
  return popcount32(Number(n & 0xffffffffn)) + popcount32(Number(n >> 32n));
}

export { INFINITY, WIN_SCORE, ADJACENT_MASKS, popcount, ctz64 };
