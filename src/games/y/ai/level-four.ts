import { NOS } from '../board';
import type { YMove, YState } from '../types';
import { PlayoutBoard } from './bridge-playouts';
import { Connections, indexedPosition, opposite, size, stone, type Stone } from './indexed-board';
import { getYPhase, type YPhase, type YSearchOptions, type YSearchStats } from './level-three';
import { PositionValue, type YVariant } from './position-value';
import { searchOpening } from './strategic-opening';
import { solveTactics } from './tactics';
import { VirtualConnection } from './virtual-connection';

export const Y_LEVEL_FOUR_VARIANT: YVariant = 'bridges';

// Tactical scans, scored placements and completed playouts each use one unit.
export const Y_LEVEL_FOUR_WORK_LIMITS: Readonly<Record<YPhase, number>> = {
  opening: 9500,
  midgame: 4300,
  endgame: 3400,
};

interface Child {
  node: number;
  visits: number;
  wins: number;
  prior: number;
  children: Child[] | null;
}

function child(node: number, prior = 0): Child {
  return { node, prior, wins: 0, visits: 0, children: null };
}

export function searchLevelFour({
  state, seed, deadline, options,
}: {
  state: YState;
  seed: number;
  deadline: number;
  options: YSearchOptions;
}): { move: YMove | null; stats: YSearchStats & { simulations: number } } {
  const phase = getYPhase(state.colocacoes);
  const requestedWork = options.workLimit ?? Y_LEVEL_FOUR_WORK_LIMITS[phase];
  const workLimit = Number.isFinite(requestedWork) ? Math.max(0, Math.floor(requestedWork)) : Y_LEVEL_FOUR_WORK_LIMITS[phase];
  const stats = { nodes: 0, simulations: 0, phase, workLimit, deadlineReached: false };
  if (state.estado !== 'a-jogar') return { move: null, stats };

  let randomSeed = seed >>> 0;
  const random = () => {
    randomSeed = (Math.imul(randomSeed, 1664525) + 1013904223) >>> 0;
    return randomSeed / 4294967296;
  };
  const board = indexedPosition(state);
  const free = NOS.flatMap((_, node) => board[node] ? [] : [node]);
  for (let i = free.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [free[i], free[j]] = [free[j]!, free[i]!];
  }
  const place = (node: number): YMove => ({ type: 'place', node: NOS[node]!.id });
  let move = free[0] === undefined ? null : place(free[0]);
  const available = () => {
    if (stats.nodes >= workLimit || stats.deadlineReached) return false;
    stats.deadlineReached = performance.now() >= deadline;
    return !stats.deadlineReached;
  };
  const complete = () => { stats.nodes++; };
  const completeSimulation = () => {
    stats.simulations++;
    complete();
  };
  const color = stone(state.cores[state.jogadorAtual]);
  const protectBridges = (options.variant ?? Y_LEVEL_FOUR_VARIANT) === 'bridges';
  if (!state.colocacoes || state.podeTrocar) {
    if (!free.length) return { move, stats };
    const action = searchOpening({
      board, free, blue: stone('azul'), random, available, complete, completeSimulation, protectBridges,
    });
    return { move: action.kind === 'swap' ? { type: 'swap' } : place(action.node), stats };
  }

  const tactical = solveTactics({ board, color, free, connections: new Connections(), available, complete });
  if (tactical.move !== undefined) return { move: place(tactical.move), stats };
  const safe = tactical.safe.length ? tactical.safe : free;
  if (!safe.length) return { move, stats };
  move = place(safe[0]!);

  const simulation = new PlayoutBoard(board, free);
  const position = new PositionValue(board, 'bridges');
  const priorities = protectBridges ? [new Float32Array(size), new Float32Array(size)] : undefined;
  const repairs = position.repairs(color);
  const virtual = new VirtualConnection();
  const candidates: Child[] = [];
  let bestStatic = -Infinity;
  let bestProven = -Infinity;
  for (const node of safe) {
    if (!available()) return { move, stats };
    board[node] = color;
    const proven = virtual.provesWin(board, color);
    const score = position.score(color) + repairs[node]! * 18;
    board[node] = 0;
    complete();
    candidates.push(child(node, score));
    if (priorities) priorities[color - 1]![node] = score;
    if (proven && score > bestProven) {
      bestProven = score;
      move = place(node);
    }
    if (bestProven === -Infinity && score > bestStatic) {
      bestStatic = score;
      move = place(node);
    }
  }

  if (bestProven > -Infinity) return { move, stats };

  if (priorities) {
    const enemy = opposite(color);
    for (const node of free) {
      if (!available()) return { move, stats };
      board[node] = enemy;
      priorities[enemy - 1]![node] = position.score(enemy);
      board[node] = 0;
      complete();
    }
  }

  candidates.sort((a, b) => b.prior - a.prior);
  const roots = candidates.slice(0, 20);
  for (const entry of roots) entry.prior = (entry.prior - bestStatic) / 160;

  // Share all-moves-as-first estimates across the tree until direct visits dominate.
  const raveVisits = [new Uint32Array(size), new Uint32Array(size)];
  const raveWins = [new Uint32Array(size), new Uint32Array(size)];
  const path: Child[] = [];
  let mostVisited = 0;
  while (available()) {
    simulation.reset();
    path.length = 0;
    let children = roots;
    let turn = color;
    let winner: Stone | 0 = 0;
    do {
      const [visits, wins] = [raveVisits[turn - 1]!, raveWins[turn - 1]!];
      const parentVisits = path.at(-1)?.visits ?? stats.simulations;
      const exploration = Math.log(parentVisits + 2);
      let best = -Infinity;
      let selected = children[0]!;
      for (const entry of children) {
        const node = entry.node;
        const globalVisits = visits[node]!;
        const rave = (wins[node]! + 3) / (globalVisits + 6);
        const blend = 32 / (32 + entry.visits);
        const value = blend * rave + (1 - blend) * (entry.wins / (entry.visits || 1));
        const score = value + 0.19 * Math.sqrt(exploration / (entry.visits + 1)) + blend * entry.prior;
        if (score > best) {
          best = score;
          selected = entry;
        }
      }
      path.push(selected);
      if (simulation.play(selected.node, turn)) {
        winner = turn;
        break;
      }
      turn = opposite(turn);
      if (selected.visits < 3 || free.length === path.length) {
        winner = simulation.finish(turn, selected.node, random, protectBridges, priorities);
        break;
      }
      selected.children ??= free.filter(node => !simulation.board[node]).map(node => child(node));
      children = selected.children;
    } while (children.length);

    let playedColor = color;
    for (const node of simulation.played) {
      raveVisits[playedColor - 1]![node]!++;
      raveWins[playedColor - 1]![node]! += Number(playedColor === winner);
      playedColor = opposite(playedColor);
    }
    let pathColor = color;
    for (const entry of path) {
      entry.visits++;
      entry.wins += Number(pathColor === winner);
      pathColor = opposite(pathColor);
    }
    const root = path[0]!;
    if (root.visits > mostVisited) {
      mostVisited = root.visits;
      move = place(root.node);
    }
    completeSimulation();
  }

  return { move, stats };
}
