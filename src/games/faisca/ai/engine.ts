import type { AIRequestV1, AIResponseV1 } from '../../../ai-core/types';
import { normalizeAIResponseV1 } from '../../../ai-core/v1-contract';
import { getJogadasValidas } from '../logic';
import type { Direcao, Distancia, FaiscaState, Jogada } from '../types';

export type FaiscaLevel = 1 | 2;
// Faísca has its own measured ladder; these budgets do not imply parity with other games.
export const FAISCA_DIFFICULTIES = {
  1: { label: 'Explorar', timeBudgetMs: 5 },
  2: { label: 'Antecipar', timeBudgetMs: 120 },
} as const;

const WIN = 10_000;
const FULL_BOARD = 2 ** 30 - 1;
interface Arrow { move: Jogada; from: number; to: number; bit: number; cost: number; shift: number }
const arrows: Arrow[][] = Array.from({ length: 30 }, (_, from) => {
  const linha = Math.floor(from / 6), coluna = from % 6;
  const result: Arrow[] = [];
  for (const distancia of [1, 2, 3] as const) {
    for (const [direcao, dr, dc] of [
      ['cima', -1, 0], ['direita', 0, 1], ['baixo', 1, 0], ['esquerda', 0, -1],
    ] as const satisfies readonly (readonly [Direcao, number, number])[]) {
      const row = linha + dr * distancia, col = coluna + dc * distancia;
      if (row < 0 || row >= 5 || col < 0 || col >= 6) continue;
      const to = row * 6 + col, shift = (distancia - 1) * 3;
      result.push({ move: { casa: { linha, coluna }, distancia, direcao }, from, to,
        bit: 1 << to, cost: 1 << shift, shift });
    }
  }
  return result;
});
const destinationMasks = arrows.map(list => ([1, 2, 3] as const).map(distance =>
  list.filter(arrow => arrow.move.distancia === distance).reduce((mask, arrow) => mask | arrow.bit, 0)));
const reserveKinds = Uint8Array.from({ length: 512 }, (_, reserve) =>
  Number(!!(reserve & 7)) | (Number(!!(reserve & 56)) << 1) | (Number(!!(reserve & 448)) << 2));
const destinationsByKind = destinationMasks.map(masks =>
  Int32Array.from({ length: 8 }, (_, kinds) => masks.reduce((result, mask, index) =>
    result | (kinds & (1 << index) ? mask : 0), 0)));
const varietyByKind = Uint8Array.of(0, 1, 1, 2, 1, 2, 2, 3);
function countBits(value: number): number {
  value -= (value >>> 1) & 0x55555555;
  value = (value & 0x33333333) + ((value >>> 2) & 0x33333333);
  return (((value + (value >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}
function packReserve(reserve: Record<Distancia, number>): number {
  return reserve[1] | (reserve[2] << 3) | (reserve[3] << 6);
}
function destinations(cell: number, reserve: number): number {
  return destinationsByKind[cell]![reserveKinds[reserve]!]!;
}
function mobility(occupied: number, cell: number, reserve: number): number {
  return countBits(destinations(cell, reserve) & ~occupied);
}
function variety(reserve: number): number {
  return varietyByKind[reserveKinds[reserve]!]!;
}
interface Entry { depth: number; value: number; bound: 'exact' | 'lower' | 'upper'; best: number }
interface RankedArrow { arrow: Arrow; replies: number; priority: number }

/** Resource-constrained path search. Old arrows' owners/orientations do not affect
 * future moves; occupancy, target and the two inventories do. See the research note. */
export function computeFaisca(
  request: AIRequestV1<FaiscaState, Jogada>,
  { maxDepth = Infinity }: { maxDepth?: number } = {},
): AIResponseV1<Jogada> {
  const start = performance.now();
  const level: FaiscaLevel = request.level === 1 ? 1 : 2;
  const requestedBudget = request.timeBudgetMs ?? FAISCA_DIFFICULTIES[level].timeBudgetMs;
  const budget = Number.isFinite(requestedBudget) ? Math.max(1, Math.min(requestedBudget, 1000)) : FAISCA_DIFFICULTIES[level].timeBudgetMs;
  const deadline = start + budget;
  let seed = (request.seed ?? 1) >>> 0;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const moves = getJogadasValidas(request.state);
  // Seeded ordering also breaks ties without a permanent directional bias.
  for (let i = moves.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [moves[i], moves[j]] = [moves[j]!, moves[i]!];
  }
  let bestMove = moves[0] ?? null;
  let nodes = 0, depth = 0;
  let bestScore: number | undefined;
  if (level === 2 && bestMove) {
    let occupied = 0;
    request.state.tabuleiro.forEach((row, r) => row.forEach((piece, c) => { if (piece) occupied |= 1 << (r * 6 + c); }));
    const player = request.state.jogadorAtual;
    const mine = packReserve(request.state.reservas[player]);
    const theirs = packReserve(request.state.reservas[player === 'jogador1' ? 'jogador2' : 'jogador1']);
    // A numeric key packs 30 occupancy + 5 target + 18 inventory bits exactly
    // within JS's 53-bit integer range. Inventories are relative to the mover.
    const table = new Map<number, Entry>();
    const timeout = Symbol('deadline');
    const moveBuffers: Arrow[][] = Array.from({ length: 30 }, () => []);
    const priorities: Int16Array[] = Array.from({ length: 30 }, () => new Int16Array(12));
    function checkTime() { if (performance.now() >= deadline) throw timeout; }
    function rank(arrow: Arrow, board: number, own: number, opponent: number): RankedArrow {
      const nextBoard = board | (1 << arrow.from);
      const replies = mobility(nextBoard, arrow.to, opponent);
      return { arrow, replies, priority: -32 * replies + 3 * variety(own - arrow.cost) };
    }
    function search(board: number, cell: number, own: number, opponent: number,
      remaining: number, alpha: number, beta: number, ply: number): number {
      if ((nodes++ & 15) === 0) checkTime();
      if (!(destinations(cell, own) & ~board)) return -WIN + ply;
      const key = board * 8388608 + cell * 262144 + own * 512 + opponent;
      const cached = table.get(key);
      const originalAlpha = alpha, originalBeta = beta;
      if (cached && cached.depth >= remaining) {
        if (cached.bound === 'exact') return cached.value;
        if (cached.bound === 'lower') alpha = Math.max(alpha, cached.value);
        else beta = Math.min(beta, cached.value);
        if (alpha >= beta) return cached.value;
      }
      const legal = moveBuffers[ply]!;
      const ordered = priorities[ply]!;
      let count = 0;
      let bestPriority = -Infinity;
      const nextBoard = board | (1 << cell);
      for (const arrow of arrows[cell]!) {
        if ((board & arrow.bit) || !(own & (7 << arrow.shift))) continue;
        const replies = mobility(nextBoard, arrow.to, opponent);
        // Even at the horizon, an opponent with no reply gives a proven win.
        if (replies === 0) return WIN - ply - 1;
        const priority = -32 * replies + 3 * variety(own - arrow.cost);
        if (priority > bestPriority) bestPriority = priority;
        let index = count++;
        if (remaining === 0) {
          legal[index] = arrow;
          continue;
        }
        const order = priority + (arrow.to === cached?.best ? 1000 : 0);
        while (index > 0 && ordered[index - 1]! < order) {
          ordered[index] = ordered[index - 1]!;
          legal[index] = legal[index - 1]!;
          index--;
        }
        ordered[index] = order;
        legal[index] = arrow;
      }
      if (remaining === 0 && count > 1) {
        return 4 * count + 8 * (variety(own) - variety(opponent)) + bestPriority / 4;
      }

      let value = -Infinity, best = legal[0]!.to;
      for (let index = 0; index < count; index++) {
        const arrow = legal[index]!;
        const score = -search(nextBoard, arrow.to, opponent, own - arrow.cost,
          Math.max(0, remaining - 1), -beta, -alpha, ply + 1);
        if (score > value) { value = score; best = arrow.to; }
        alpha = Math.max(alpha, value);
        if (alpha >= beta) break;
      }
      // Bound memory per worker request. Never persist partially searched nodes.
      if (table.size < 100_000) table.set(key, { depth: remaining, value, best,
        bound: value <= originalAlpha ? 'upper' : value >= originalBeta ? 'lower' : 'exact' });
      return value;
    }
    const roots = moves.map(move => {
      const from = move.casa.linha * 6 + move.casa.coluna;
      const arrow = arrows[from]!.find(a => a.move.distancia === move.distancia && a.move.direcao === move.direcao)!;
      const ranked = rank(arrow, occupied, mine, theirs);
      // Cheap tactical fallback even if a whole search iteration cannot finish:
      // avoid handing the opponent a one-move win whenever a safe move exists.
      const nextBoard = occupied | (1 << from);
      const danger = arrows[arrow.to]!.some(reply => !(nextBoard & reply.bit)
        && ((theirs >>> reply.shift) & 7) > 0
        && mobility(nextBoard | arrow.bit, reply.to, mine - arrow.cost) === 0);
      ranked.priority -= danger ? 10_000 : 0;
      return ranked;
    }).sort((a, b) => Number(b.replies === 0) - Number(a.replies === 0) || b.priority - a.priority);
    bestMove = roots[0]!.arrow.move;
    if (roots[0]!.replies === 0) {
      bestScore = WIN - 1;
      depth = 1;
    } else {
      // At least one destination must remain empty, so at most empty - 1 moves.
      const depthLimit = Math.min(maxDepth, countBits(FULL_BOARD & ~occupied) - 1);
      for (let limit = 1; limit <= depthLimit; limit++) {
        let candidate = roots[0]!, score = -Infinity;
        try {
          for (const entry of roots) {
            checkTime();
            const { arrow } = entry;
            const value = -search(occupied | (1 << arrow.from), arrow.to, theirs, mine - arrow.cost,
              limit - 1, -Infinity, -score, 1);
            if (value > score) { score = value; candidate = entry; }
          }
        } catch (error) {
          if (error !== timeout) throw error;
          break; // Keep the move and score from the last complete iteration.
        }
        bestMove = candidate.arrow.move;
        bestScore = score;
        depth = limit;
        if (Math.abs(score) >= WIN - 30) break;
        roots.splice(roots.indexOf(candidate), 1);
        roots.unshift(candidate);
      }
    }
  }
  return normalizeAIResponseV1({
    version: '1.0', requestId: request.requestId, gameId: 'faisca', mode: request.mode,
    bestMove, topMoves: bestMove ? [{ move: bestMove, rank: 1, ...(bestScore === undefined ? {} : { score: bestScore }) }] : [],
    explainText: '', criticalThreats: [],
    stats: { elapsedMs: performance.now() - start, depth, nodes, usedWasm: false, engine: 'ts-fallback' },
  });
}
