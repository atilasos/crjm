import { NOS } from '../board';
import type { YMove, YState } from '../types';
import { PlayoutBoard } from './bridge-playouts';
import {
  finalPolicyFeatures, finalPolicyScore, finishFinalPlayout, Y_FINAL_INITIAL_WEIGHTS,
  Y_FINAL_POLICY_FEATURES, type FinalRollout,
} from './final-policy';
import { Connections, indexedPosition, opposite, size, stone, type Stone } from './indexed-board';
import { getYPhase, type YPhase, type YSearchOptions, type YSearchStats } from './level-three';
import { PositionValue, type YVariant } from './position-value';
import { searchOpening } from './strategic-opening';
import { solveTactics } from './tactics';
import { VirtualConnection } from './virtual-connection';

export const Y_LEVEL_FIVE_VARIANT: YVariant = 'bridges';

// Tactical scans, scored placements and completed simulations use one unit each.
export const Y_LEVEL_FIVE_WORK_LIMITS: Readonly<Record<YPhase, number>> = {
  opening: 11500,
  midgame: 22000,
  endgame: 18000,
};

export interface YFinalConfig {
  rollout: FinalRollout;
  bridgeOnly?: boolean;
  rootWidth: number;
  exploration: number;
  rave: number;
  policyPrior: number;
  staticPrior: number;
  expandAfter: number;
  guidedOpening: boolean;
  swapReplyWidth?: number;
}

export const Y_FINAL_CONFIG: YFinalConfig = {
  rollout: { samples: 4, guidedPlies: 15, tacticalThreshold: 23, weights: Y_FINAL_INITIAL_WEIGHTS },
  // Guided scores still order the tree. Bridge repairs alone let the leaf
  // simulations sample more replies within the same wall-clock limit.
  bridgeOnly: true,
  rootWidth: 42,
  exploration: 0.32,
  rave: 28,
  policyPrior: 0.08,
  staticPrior: 0.11,
  expandAfter: 2,
  guidedOpening: false,
  // Six halving rounds compare the final two replies at full opening work.
  swapReplyWidth: 64,
};

interface Child {
  node: number;
  visits: number;
  wins: number;
  prior: number;
  children: Child[] | null;
  solved: Stone | 0;
}

function child(node: number, prior = 0): Child {
  return { node, prior, wins: 0, visits: 0, children: null, solved: 0 };
}

type YFinalSearchOptions = YSearchOptions & {
  config?: YFinalConfig;
  observe?: (row: readonly YFinalPolicyTarget[]) => void;
};

export interface YFinalPolicyTarget {
  features: number[];
  visits: number;
}

export function searchLevelFive({
  state, seed, deadline, options,
}: {
  state: YState;
  seed: number;
  deadline: number;
  options: YFinalSearchOptions;
}): { move: YMove | null; stats: YSearchStats & { simulations: number } } {
  const phase = getYPhase(state.colocacoes);
  const requestedWork = options.workLimit ?? Y_LEVEL_FIVE_WORK_LIMITS[phase];
  const workLimit = Number.isFinite(requestedWork) ? Math.max(0, Math.floor(requestedWork)) : Y_LEVEL_FIVE_WORK_LIMITS[phase];
  const stats = { nodes: 0, simulations: 0, phase, workLimit, deadlineReached: false };
  if (state.estado !== 'a-jogar') return { move: null, stats };
  const config = options.config ?? Y_FINAL_CONFIG;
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
  const enemy = opposite(color);
  const variant = options.variant ?? Y_LEVEL_FIVE_VARIANT;
  const guidedPlayouts = variant === 'bridges' && !config.bridgeOnly;
  const features = new Float64Array(Y_FINAL_POLICY_FEATURES.length);
  const routes = [new Float32Array(size), new Float32Array(size)];
  if (!state.colocacoes || state.podeTrocar) {
    if (!free.length) return { move, stats };
    const action = searchOpening({
      board, free, blue: stone('azul'), random, available, complete, completeSimulation, protectBridges: variant === 'bridges',
      swapReplyWidth: config.swapReplyWidth,
      finish: config.guidedOpening && variant === 'bridges'
        ? (position, turn, last) => finishFinalPlayout(position, turn, last, random, config.rollout, routes, features)
        : undefined,
    });
    return { move: action.kind === 'swap' ? { type: 'swap' } : place(action.node), stats };
  }

  const connections = new Connections();
  const tactical = solveTactics({ board, color, free, connections, available, complete });
  if (tactical.move !== undefined) return { move: place(tactical.move), stats };
  const safe = tactical.safe.length ? tactical.safe : free;
  if (!safe.length) return { move, stats };
  move = place(safe[0]!);

  const simulation = new PlayoutBoard(board, free);
  const position = new PositionValue(board, variant);
  const repairs = position.repairs(color);
  const virtual = new VirtualConnection();
  let bestStatic = -Infinity;
  let bestProven = -Infinity;
  for (const node of safe) {
    if (!available()) return { move, stats };
    board[node] = color;
    const proven = virtual.provesWin(board, color);
    const score = position.score(color) + repairs[node]! * 18;
    board[node] = 0;
    complete();
    routes[color - 1]![node] = score;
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

  // Score placements which the root can discard as well. They can still be
  // legal replies at later nodes and need rollout priorities.
  const safeSet = new Set(safe);
  let bestEnemy = -Infinity;
  for (const node of free) {
    if (!available()) return { move, stats };
    board[node] = enemy;
    const score = position.score(enemy);
    board[node] = 0;
    routes[enemy - 1]![node] = score;
    bestEnemy = Math.max(bestEnemy, score);
    complete();
    if (safeSet.has(node)) continue;
    if (!available()) return { move, stats };
    board[node] = color;
    routes[color - 1]![node] = position.score(color);
    board[node] = 0;
    complete();
  }
  for (const node of free) {
    routes[color - 1]![node] = Math.max(-4, (routes[color - 1]![node]! - bestStatic) / 60);
    routes[enemy - 1]![node] = Math.max(-4, (routes[enemy - 1]![node]! - bestEnemy) / 60);
  }

  simulation.reset();
  const prior = (node: number, turn: Stone) => {
    const route = routes[turn - 1]![node]!;
    finalPolicyFeatures(simulation, node, turn, route, features);
    return config.staticPrior * route + config.policyPrior * finalPolicyScore(features, config.rollout.weights);
  };
  const ranked = safe.map(node => child(node, prior(node, color))).sort((a, b) => b.prior - a.prior);
  const roots = ranked.slice(0, config.rootWidth);
  const maxPrior = roots[0]!.prior;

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
      const bestPrior = path.length ? selected.prior : maxPrior;
      for (const entry of children) {
        if (entry.solved === turn) {
          selected = entry;
          break;
        }
        if (entry.solved) continue;
        const globalVisits = visits[entry.node]!;
        const rave = (wins[entry.node]! + 3) / (globalVisits + 6);
        const blend = config.rave / (config.rave + entry.visits + 1);
        const value = blend * rave + (1 - blend) * (entry.wins / (entry.visits || 1));
        const score = value + config.exploration * Math.sqrt(exploration / (entry.visits + 1))
          + blend * (entry.prior - bestPrior);
        if (score <= best) continue;
        best = score;
        selected = entry;
      }
      path.push(selected);
      if (simulation.play(selected.node, turn)) {
        winner = selected.solved = turn;
        break;
      }
      turn = opposite(turn);
      if (selected.solved) {
        winner = selected.solved;
        break;
      }
      if (selected.visits < config.expandAfter || !simulation.remaining) {
        winner = guidedPlayouts
          ? finishFinalPlayout(simulation, turn, selected.node, random, config.rollout, routes, features)
          : simulation.finish(turn, selected.node, random, variant === 'bridges');
        break;
      }
      if (!selected.children) {
        const counter = opposite(turn);
        let win = -1;
        let block = -1;
        let forks = 0;
        for (let i = 0; i < simulation.remaining; i++) {
          const node = simulation.freeAt(i);
          if (simulation.winsAt(node, turn)) { win = node; break; }
          if (simulation.winsAt(node, counter)) { block = node; forks++; }
        }
        if (win >= 0) {
          simulation.play(win, turn);
          winner = selected.solved = turn;
          break;
        }
        if (forks > 1) {
          winner = selected.solved = counter;
          break;
        }
        if (forks) selected.children = [child(block)];
        else {
          const next = Array.from({ length: simulation.remaining }, (_, i) => {
            const node = simulation.freeAt(i);
            return child(node, prior(node, turn));
          });
          selected.children = next.sort((a, b) => b.prior - a.prior);
        }
      }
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
    // At internal nodes every legal reply is present unless a unique
    // immediate threat forces the reply. A completed proof can propagate.
    for (let i = path.at(-1)?.solved ? path.length - 2 : -1; i >= 0; i--) {
      const entry = path[i]!;
      const replyColor = i % 2 === 0 ? enemy : color;
      const replies = entry.children!;
      if (replies.some(reply => reply.solved === replyColor)) entry.solved = replyColor;
      else if (replies.every(reply => reply.solved !== 0)) entry.solved = opposite(replyColor);
      else break;
    }
    const root = path[0]!;
    completeSimulation();
    if (root.solved === color) {
      move = place(root.node);
      break;
    }
    if (root.solved === enemy) {
      let remaining = roots.filter(entry => entry.solved !== enemy);
      if (!remaining.length && roots.length < ranked.length) {
        remaining = ranked.slice(roots.length, roots.length + config.rootWidth);
        roots.push(...remaining);
      }
      if (remaining.length) {
        if (move?.type === 'place' && move.node === NOS[root.node]!.id) {
          const best = remaining.reduce((a, b) => a.visits >= b.visits ? a : b);
          mostVisited = best.visits;
          move = place(best.node);
        }
        continue;
      }
      break;
    }
    if (root.visits > mostVisited) {
      mostVisited = root.visits;
      move = place(root.node);
    }
  }
  if (options.observe) {
    simulation.reset();
    const row = roots.map(({ node, visits }) => {
      finalPolicyFeatures(simulation, node, color, routes[color - 1]![node]!, features);
      return { features: Array.from(features), visits };
    });
    options.observe(row);
  }
  return { move, stats };
}
