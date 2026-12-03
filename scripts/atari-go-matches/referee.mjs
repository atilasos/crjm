export const RULES = 'crjm-2027';
const SIZE = 9;
export const CELLS = SIZE * SIZE;
const RESERVE = 40;
const adjacent = Array.from({ length: CELLS }, (_, point) => {
  const row = Math.floor(point / SIZE);
  const col = point % SIZE;
  return [
    row > 0 ? point - SIZE : -1,
    row < SIZE - 1 ? point + SIZE : -1,
    col > 0 ? point - 1 : -1,
    col < SIZE - 1 ? point + 1 : -1,
  ].filter((other) => other >= 0);
});

export function position(board, side, spent, lastMove) {
  const roots = new Array(CELLS);
  const groups = [];
  for (let point = 0; point < CELLS; point += 1) {
    if (!board[point] || roots[point]) continue;
    const group = { color: board[point], stones: [point], liberties: new Set() };
    groups.push(group);
    roots[point] = group;
    for (const stone of group.stones) {
      for (const neighbor of adjacent[stone]) {
        if (!board[neighbor]) group.liberties.add(neighbor);
        if (board[neighbor] === group.color && !roots[neighbor]) {
          roots[neighbor] = group;
          group.stones.push(neighbor);
        }
      }
    }
  }
  return { board, side, spent, lastMove, roots, groups, terminal: null };
}

export function initial() {
  return position(new Uint8Array(CELLS), 1, [0, 0, 0], null);
}

function capturesAt(state, point) {
  const groups = new Set();
  for (const neighbor of adjacent[point]) {
    const group = state.roots[neighbor];
    if (group && group.color !== state.side && group.liberties.size === 1) groups.add(group);
  }
  return Array.from(groups).flatMap(({ stones }) => stones).sort((a, b) => a - b);
}

function playable(state, point) {
  return adjacent[point].some((neighbor) => {
    const group = state.roots[neighbor];
    return !group || (group.color === state.side ? group.liberties.size > 1 : group.liberties.size === 1);
  });
}

export function legal(state) {
  const moves = [];
  if (state.terminal || state.spent[state.side] >= RESERVE) return moves;
  for (let point = 0; point < CELLS; point += 1) {
    if (!state.board[point] && playable(state, point)) moves.push(point);
  }
  return moves;
}

export function captures(state) {
  if (state.terminal || state.spent[state.side] >= RESERVE) return [];
  return Array.from(new Set(state.groups
    .filter((group) => group.color !== state.side && group.liberties.size === 1)
    .map((group) => group.liberties.values().next().value))).sort((a, b) => a - b);
}

export function play(state, point) {
  if (state.terminal || state.spent[state.side] >= RESERVE || !Number.isInteger(point) ||
      point < 0 || point >= CELLS || state.board[point] || !playable(state, point)) {
    throw new Error(`Illegal move ${point} for color ${state.side}`);
  }
  const removed = capturesAt(state, point);
  const board = state.board.slice();
  const spent = [...state.spent];
  spent[state.side] += 1;
  board[point] = state.side;
  for (const stone of removed) board[stone] = 0;
  const next = position(board, 3 - state.side, spent, point);
  if (removed.length) next.terminal = { reason: 'capture', winner: state.side, removed };
  else if (spent[next.side] === RESERVE) next.terminal = { reason: 'reserve', winner: 0 };
  else if (!legal(next).length) next.terminal = { reason: 'no-legal-moves', winner: 0 };
  return next;
}

export function replay(moves) {
  return moves.reduce(play, initial());
}

// Existential turns for the attacker, universal turns for the defender.
export function forcesCapture(state, attacker, plies) {
  if (state.terminal) return state.terminal.winner === attacker;
  if (!plies) return false;
  const immediate = captures(state).length > 0;
  if (state.side === attacker && immediate) return true;
  if (state.side !== attacker && immediate) return false;
  if (plies === 1) return false;
  const continuations = legal(state);
  const wins = (move) => forcesCapture(play(state, move), attacker, plies - 1);
  return state.side === attacker ? continuations.some(wins) : continuations.every(wins);
}

export function beginner(state, random) {
  const immediate = captures(state);
  if (immediate.length) return immediate[Math.floor(random() * immediate.length)];

  const available = legal(state);
  const safe = available.filter((move) => captures(play(state, move)).length === 0);
  // A safe move while an own group is in atari necessarily defends all immediate captures.
  const allowed = safe.length ? safe : available;
  return allowed[Math.floor(random() * allowed.length)];
}
