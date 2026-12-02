import { PlayoutBoard } from './bridge-playouts';
import { openingCentrality, openingRepresentatives, opposite, type Stone } from './indexed-board';
import { PositionValue } from './position-value';

interface Reply {
  node: number;
  score: number;
  visits: number;
  blueWins: number;
}

interface Opening {
  node: number;
  simulation: PlayoutBoard;
  replies: Reply[];
}

type OpeningAction = { kind: 'place'; node: number } | { kind: 'swap' };

// Before the second stone the colors have no other placement history. Whether
// the second participant swaps or places, red places next and blue follows.
export function searchOpening({
  board, free, blue, random, available, complete, completeSimulation, protectBridges, swapReplyWidth = 16, finish,
}: {
  board: Uint8Array;
  free: number[];
  blue: Stone;
  random: () => number;
  available: () => boolean;
  complete: () => void;
  completeSimulation: () => void;
  protectBridges: boolean;
  swapReplyWidth?: number;
  finish?: (simulation: PlayoutBoard, color: Stone, last: number) => Stone | 0;
}): OpeningAction {
  const openingStone = board.indexOf(blue);
  const position = new PositionValue(board, 'bridges');
  const red = opposite(blue);
  const choosingFirst = openingStone < 0;
  let best: OpeningAction = { kind: 'place', node: free[0]! };
  const reps = new Set<number>();
  const openings: Opening[] = [];
  let bestBalance = Infinity;
  for (const node of choosingFirst ? free : [openingStone]) {
    const rep = openingRepresentatives(node);
    if (reps.has(rep)) continue;
    reps.add(rep);
    const initial = board.slice();
    initial[node] = blue;
    const legal = free.filter(cell => cell !== node);
    const replies: Reply[] = [];
    const ranked = choosingFirst ? 3 : swapReplyWidth;
    board[node] = blue;
    for (const reply of legal) {
      if (!available()) break;
      board[reply] = red;
      const score = position.score(blue) + 32 * (openingCentrality[node]! - openingCentrality[reply]!) + 24;
      board[reply] = 0;
      complete();
      replies.push({ node: reply, score, visits: 0, blueWins: 0 });
    }
    board[node] = choosingFirst ? 0 : blue;
    replies.sort((a, b) => a.score - b.score);
    const reply = replies[0];
    if (!reply) return best;
    if (!choosingFirst) best = reply.score > 0 ? { kind: 'swap' } : { kind: 'place', node: reply.node };
    if (replies.length !== legal.length) return best;
    const balance = Math.abs(reply.score);
    if (balance < bestBalance && choosingFirst) {
      bestBalance = balance;
      best = { kind: 'place', node };
    }
    openings.push({ node, simulation: new PlayoutBoard(initial, legal), replies: replies.slice(0, ranked) });
  }

  // First establish the worst plausible response to each opening. Compare
  // only completed rounds, so the recorded work count can reproduce a cutoff.
  const estimate = (reply: Reply) => (reply.blueWins + 8 + Math.max(-6, Math.min(6, reply.score / 18))) / (reply.visits + 16);
  let live = openings;
  for (const rounds of [32, 48, 80, 128, 256, 512]) {
    for (const { replies, simulation } of live) {
      for (const reply of replies) {
        for (let trial = 0; trial < rounds; trial++) {
          if (!available()) return best;
          simulation.reset();
          simulation.play(reply.node, red);
          const winner = finish ? finish(simulation, blue, reply.node)
            : simulation.finish(blue, reply.node, random, protectBridges);
          reply.blueWins += Number(winner === blue);
          reply.visits++;
          completeSimulation();
        }
      }
    }
    if (!choosingFirst) {
      const replies = live[0]!.replies;
      replies.sort((a, b) => estimate(a) - estimate(b));
      const bestReply = replies[0]!;
      best = estimate(bestReply) > 0.5 ? { kind: 'swap' } : { kind: 'place', node: bestReply.node };
      replies.length = Math.ceil(replies.length / 2);
    } else {
      const score = (opening: Opening) => Math.abs(Math.min(...opening.replies.map(estimate)) - 0.5);
      live.sort((a, b) => score(a) - score(b));
      best = { kind: 'place', node: live[0]!.node };
      // All replies for a retained opening receive the same number of trials.
      live = live.slice(0, Math.ceil(live.length / 2));
    }
  }
  return best;
}
