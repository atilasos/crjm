import { Connections, opposite, size, type Stone } from './indexed-board';

export function immediateWins(connections: Connections, board: Uint8Array, color: Stone, free: number[]): number[] {
  connections.scan(board, color);
  return free.filter(node => !board[node] && connections.winsAt(node));
}

interface TacticalResult {
  move?: number;
  safe: number[];
}

/** A placement forces a win if it leaves two winning cells and the other
 * player cannot win immediately. Blocking one cell never damages a component. */
export function solveTactics({
  board, color, free, connections, available, complete,
}: {
  board: Uint8Array;
  color: Stone;
  free: number[];
  connections: Connections;
  available: () => boolean;
  complete: () => void;
}): TacticalResult {
  if (!available()) return { safe: free };
  const attack = immediateWins(connections, board, color, free);
  const enemy = opposite(color);
  const defense = immediateWins(connections, board, enemy, free);
  complete();
  if (attack.length) return { move: attack[0], safe: free };
  if (defense.length === 1) return { move: defense[0], safe: free };
  if (defense.length > 1) return { safe: defense };

  const replyTargets = new Int16Array(size).fill(-1);
  const wins = new Uint8Array(3);
  connections.scan(board, color);
  connections.prepareForks(free);
  for (const move of free) {
    if (!available()) return { safe: free };
    const count = connections.winningReplies(move, free, wins, 2);
    complete();
    if (count >= 2) return { move, safe: free };
    if (count === 1) replyTargets[move] = wins[0]!;
  }

  connections.scan(board, enemy);
  connections.prepareForks(free);
  let safe = free;
  for (const move of free) {
    if (!available()) break;
    const count = connections.winningReplies(move, free, wins, 3);
    complete();
    if (count < 2) continue;
    const first = wins[0]!, second = wins[1]!;
    // Our placement can take the fork or one of its winning cells. A
    // counter-threat also works if their fork leaves us an immediate win.
    safe = safe.filter(candidate => candidate === move ||
      (count === 2 && (candidate === first || candidate === second)) ||
      (replyTargets[candidate]! >= 0 && replyTargets[candidate] !== move));
  }
  return { safe };
}
