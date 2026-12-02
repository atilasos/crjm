import { NOS } from '../board';
import type { YMove, YState } from '../types';
import { Connections, indexedPosition, openingCentrality, openingRepresentatives, opposite, stone, type Stone } from './indexed-board';
import { PositionValue, type YVariant } from './position-value';
import { immediateWins, solveTactics } from './tactics';

export type YPhase = 'opening' | 'midgame' | 'endgame';

export function getYPhase(placements: number): YPhase {
  if (placements <= 2) return 'opening';
  if (placements < 32) return 'midgame';
  return 'endgame';
}

export const Y_NORMAL_WORK_LIMITS: Readonly<Record<YPhase, number>> = {
  opening: 1850,
  midgame: 720,
  endgame: 640,
};

export interface YSearchOptions {
  workLimit?: number;
  variant?: YVariant;
}

export interface YSearchStats {
  nodes: number;
  phase: YPhase;
  workLimit: number;
  deadlineReached: boolean;
}

interface Candidate {
  node: number;
  score: number;
}

const forcedWin = 10_000;
const openingCentralityWeight = 64;
const openingInitiative = 32;

export function searchLevelThree({
  state, seed, deadline, options,
}: {
  state: YState;
  seed: number;
  deadline: number;
  options: YSearchOptions;
}): { move: YMove | null; stats: YSearchStats } {
  const phase = getYPhase(state.colocacoes);
  const requestedWork = options.workLimit ?? Y_NORMAL_WORK_LIMITS[phase];
  const workLimit = Number.isFinite(requestedWork) ? Math.max(0, Math.floor(requestedWork)) : Y_NORMAL_WORK_LIMITS[phase];
  const stats: YSearchStats = { nodes: 0, phase, workLimit, deadlineReached: false };
  if (state.estado !== 'a-jogar') return { move: null, stats };

  const board = indexedPosition(state);
  const free = NOS.flatMap((_, node) => board[node] ? [] : [node]);
  // Visit exact score ties in a seeded order. Cutoffs discard unfinished rows.
  let randomSeed = seed >>> 0;
  for (let i = free.length - 1; i > 0; i--) {
    randomSeed = (Math.imul(randomSeed, 1664525) + 1013904223) >>> 0;
    const j = Math.floor(randomSeed / 4294967296 * (i + 1));
    [free[i], free[j]] = [free[j]!, free[i]!];
  }
  const fallback = free[0];
  const available = () => {
    if (stats.nodes >= workLimit || stats.deadlineReached) return false;
    stats.deadlineReached = performance.now() >= deadline;
    return !stats.deadlineReached;
  };
  const complete = () => { stats.nodes++; };
  const color = stone(state.cores[state.jogadorAtual]);
  const enemy = opposite(color);
  const variant = options.variant ?? 'bridges';
  const place = (node: number): YMove => ({ type: 'place', node: NOS[node]!.id });
  let move: YMove | null = fallback === undefined ? null : place(fallback);

  if (state.colocacoes === 0 || state.podeTrocar) {
    // At both leaves red has placed the second stone and blue moves next.
    // The opener keeps blue after a placement, or becomes red after a swap.
    // Minimax over the identity of the opener therefore yields -abs(blueValue).
    const responder = new PositionValue(board, variant);
    const redReply = (blue: Stone, firstStone: number, cutBelow: number): Candidate | undefined => {
      let best: Candidate | undefined;
      for (const node of free) {
        if (board[node]) continue;
        if (!available()) return undefined;
        board[node] = opposite(blue);
        const centrality = openingCentrality[firstStone]! - openingCentrality[node]!;
        const score = responder.score(blue) + openingCentralityWeight * centrality + openingInitiative;
        board[node] = 0;
        complete();
        if (!best || score < best.score) best = { node, score };
        if (score < cutBelow) break;
      }
      return best;
    };

    if (state.podeTrocar) {
      const firstStone = board.indexOf(enemy);
      const bestReply = redReply(enemy, firstStone, -Infinity);
      if (bestReply) move = bestReply.score > 0 ? { type: 'swap' } : place(bestReply.node);
      return { move, stats };
    }

    let bestBalance = Infinity;
    const visited = new Set<number>();
    for (const node of free) {
      const representative = openingRepresentatives(node);
      if (visited.has(representative)) continue;
      visited.add(representative);
      board[node] = color;
      const response = redReply(color, node, -bestBalance);
      board[node] = 0;
      if (!response) break;
      const balance = Math.abs(response.score);
      if (balance < bestBalance) {
        bestBalance = balance;
        move = place(node);
        if (balance === 0) break;
      }
    }
    return { move, stats };
  }

  const connections = new Connections();
  const tactical = solveTactics({ board, color, free, connections, available, complete });
  if (tactical.move !== undefined) return { move: place(tactical.move), stats };
  const safe = tactical.safe.length ? tactical.safe : free;
  if (safe[0] !== undefined) move = place(safe[0]);

  const position = new PositionValue(board, variant);
  const repairs = position.repairs(color);
  const ordered: Candidate[] = [];
  let bestStatic = -Infinity;
  for (const node of safe) {
    if (!available()) break;
    board[node] = color;
    const score = position.score(color) + repairs[node]! * 18;
    board[node] = 0;
    complete();
    ordered.push({ node, score });
    if (score > bestStatic) {
      bestStatic = score;
      move = place(node);
    }
  }

  ordered.sort((a, b) => b.score - a.score);
  const replyOrder = [...ordered.map(candidate => candidate.node), ...free.filter(node => !safe.includes(node))];
  const width = variant === 'bridges' ? 7 : 4;
  let bestValue = -Infinity;
  for (const candidate of ordered.slice(0, width)) {
    if (!available()) break;
    const { node, score } = candidate;
    board[node] = color;
    let worst = Infinity;
    let allReplies = true;
    const threat = immediateWins(connections, board, color, free)[0];
    const replies = threat === undefined ? replyOrder : [threat];
    for (const reply of replies) {
      if (reply === node) continue;
      if (!available()) {
        allReplies = false;
        break;
      }
      board[reply] = enemy;
      const value = connections.scan(board, enemy) ? -forcedWin : position.score(color);
      board[reply] = 0;
      complete();
      worst = Math.min(worst, value);
      // The reply bound can only get worse as more replies are considered.
      if ((worst * 3 + score) / 4 <= bestValue) break;
    }
    board[node] = 0;
    if (!allReplies) break;
    const value = (worst * 3 + score) / 4;
    if (value > bestValue) {
      bestValue = value;
      move = place(node);
    }
  }

  return { move, stats };
}
