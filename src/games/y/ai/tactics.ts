import { Connections, opposite, type Stone } from './indexed-board';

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

  const replyTargets = new Map<number, number[]>();
  for (const move of free) {
    if (!available()) return { safe: free };
    board[move] = color;
    const wins = immediateWins(connections, board, color, free);
    board[move] = 0;
    complete();
    if (wins.length >= 2) return { move, safe: free };
    if (wins.length === 1) replyTargets.set(move, wins);
  }

  let safe = free;
  for (const move of free) {
    if (!available()) break;
    board[move] = enemy;
    const wins = immediateWins(connections, board, enemy, free);
    board[move] = 0;
    complete();
    if (wins.length < 2) continue;
    // Our placement can take the fork or one of its winning cells. A
    // counter-threat also works if their fork leaves us an immediate win.
    safe = safe.filter(candidate => candidate === move ||
      (wins.length === 2 && wins.includes(candidate)) ||
      replyTargets.get(candidate)?.some(target => target !== move));
  }
  return { safe };
}
