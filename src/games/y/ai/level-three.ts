import type { YMove } from '../types';
import { Connections, openingCentrality, openingRepresentatives, opposite, type Stone } from './indexed-board';
import { PositionValue } from './position-value';
import { immediateWins } from './tactics';

import { place, searchPosition, searchWork, tacticalRoot, type SearchInput, type YPhase, type YSearchStats } from './search-position';

export { getYPhase } from './search-position';
export type { YPhase, YSearchOptions, YSearchStats } from './search-position';

export const Y_NORMAL_WORK_LIMITS: Readonly<Record<YPhase, number>> = {
  opening: 1850,
  midgame: 720,
  endgame: 640,
};

interface Candidate {
  node: number;
  score: number;
}

const forcedWin = 10_000;
const openingCentralityWeight = 64;
const openingInitiative = 32;

export function searchLevelThree(input: SearchInput): { move: YMove | null; stats: YSearchStats } {
  const { state, seed, options } = input;
  const work = searchWork(input, Y_NORMAL_WORK_LIMITS);
  const { stats, available, complete } = work;
  if (state.estado !== 'a-jogar') return { move: null, stats };

  const root = searchPosition(state, seed);
  const { board, free, color } = root;
  const enemy = opposite(color);
  const variant = options.variant ?? 'bridges';
  let move = free[0] === undefined ? null : place(free[0]);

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
  const { forced, safe } = tacticalRoot(root, work, connections);
  if (forced !== undefined) return { move: place(forced), stats };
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
