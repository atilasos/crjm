import { LIGACOES, NOS, type Lado } from '../src/games/y/board';
import type { YMove, YState } from '../src/games/y/types';

export const referenceConfig = Object.freeze({
  simulations: 2000,
  exploration: 0.6,
  raveEquivalence: 300,
  rollout: 'uniform with local two-link bridge replies',
  rootTactics: 'immediate connection, unique defense, then forced win on next own turn',
  random: 'mulberry32',
  pie: 'swap is a tree and rollout action; turn advances, colors change owners, stones stay',
});

const size = NOS.length;
const swap = size;
const actionCount = size + 1;
const indices = new Map(NOS.map((node, i) => [node.id, i]));
const edges = Array.from({ length: size }, (): number[] => []);
for (const [left, right] of LIGACOES) {
  const a = indices.get(left)!;
  const b = indices.get(right)!;
  edges[a]!.push(b);
  edges[b]!.push(a);
}
const sideBit: Record<Lado, number> = { superior: 1, esquerdo: 2, direito: 4 };
const sideMask = NOS.map(node => node.lados.reduce((mask, side) => mask | sideBit[side], 0));
const bridges = edges.map((neighbors, cut) => neighbors.flatMap((first, i) =>
  neighbors.slice(i + 1).flatMap(second => {
    if (edges[first]!.includes(second)) return [];
    const common = edges[first]!.filter(node => edges[second]!.includes(node));
    return common.length === 2 ? [{ first, second, repair: common.find(node => node !== cut)! }] : [];
  })));

class Position {
  readonly stones = new Uint8Array(size);
  private readonly parent = new Uint8Array(size);
  private readonly masks = new Uint8Array(size);
  placements = 0;
  seat = 0;
  swapped = false;
  pie = false;
  winner = -1;
  last = -1;

  get color() { return (this.seat ^ Number(this.swapped)) + 1; }

  copy(other: Position) {
    this.stones.set(other.stones);
    this.parent.set(other.parent);
    this.masks.set(other.masks);
    this.placements = other.placements;
    this.seat = other.seat;
    this.swapped = other.swapped;
    this.pie = other.pie;
    this.winner = other.winner;
    this.last = other.last;
  }

  root(cell: number) {
    while (this.parent[cell] !== cell) cell = this.parent[cell]!;
    return cell;
  }

  private add(move: number, color: number) {
    this.stones[move] = color;
    this.parent[move] = move;
    let mask = sideMask[move]!;
    for (const neighbor of edges[move]!) {
      if (this.stones[neighbor] !== color) continue;
      const root = this.root(neighbor);
      if (root === move) continue;
      mask |= this.masks[root]!;
      this.parent[root] = move;
    }
    this.masks[move] = mask;
    return mask === 7;
  }

  load(state: YState) {
    this.seat = state.jogadorAtual === 'jogador1' ? 0 : 1;
    this.swapped = state.cores.jogador1 === 'vermelho';
    this.pie = state.podeTrocar;
    for (let i = 0; i < size; i++) {
      const color = state.tabuleiro[NOS[i]!.id];
      if (!color) continue;
      this.placements++;
      if (this.add(i, color === 'azul' ? 1 : 2)) this.winner = (color === 'azul' ? 0 : 1) ^ Number(this.swapped);
    }
    return this;
  }

  play(action: number) {
    if (action === swap) {
      this.swapped = !this.swapped;
      this.pie = false;
      this.last = -1;
    } else {
      this.pie = this.placements === 0;
      this.placements++;
      if (this.add(action, this.color)) this.winner = this.seat;
      this.last = action;
    }
    this.seat ^= 1;
  }

  winningActions(color: number) {
    const wins: number[] = [];
    for (let move = 0; move < size; move++) {
      if (this.stones[move]) continue;
      let mask = sideMask[move]!;
      for (const neighbor of edges[move]!) {
        if (this.stones[neighbor] === color) mask |= this.masks[this.root(neighbor)]!;
      }
      if (mask === 7) wins.push(move);
    }
    return wins;
  }

  get actions() {
    const moves: number[] = [];
    for (let i = 0; i < size; i++) if (!this.stones[i]) moves.push(i);
    if (this.pie) moves.push(swap);
    return moves;
  }
}

function tacticalActions(root: Position) {
  const legal = root.actions;
  if (root.placements < 6) return legal;
  const win = root.winningActions(root.color);
  if (win.length) return win;
  const threats = root.winningActions(3 - root.color);
  if (threats.length === 1) return threats;
  if (threats.length) return legal;
  const scratch = new Position();
  const forks = legal.filter(move => {
    scratch.copy(root);
    scratch.play(move);
    return scratch.winningActions(root.color).length >= 2;
  });
  return forks.length ? forks : legal;
}

function generator(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let mixed = Math.imul(seed ^ (seed >>> 15), seed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

class Node {
  samples = 0;
  readonly child: (Node | undefined)[];
  readonly visits: Uint16Array;
  readonly wins: Uint16Array;
  readonly amafVisits: Uint16Array;
  readonly amafWins: Uint16Array;

  constructor(readonly moves: number[], readonly seat: number, readonly useAmaf: boolean) {
    this.child = Array<Node | undefined>(moves.length);
    this.visits = new Uint16Array(moves.length);
    this.wins = new Uint16Array(moves.length);
    this.amafVisits = new Uint16Array(moves.length);
    this.amafWins = new Uint16Array(moves.length);
  }

  select(next: () => number) {
    if (this.samples < this.moves.length) {
      let unvisited = Math.floor(next() * (this.moves.length - this.samples));
      for (let i = 0; i < this.moves.length; i++) {
        if (!this.visits[i] && unvisited-- === 0) return i;
      }
    }
    const log = Math.log(this.samples);
    let best = -Infinity;
    let chosen = 0;
    for (let i = 0; i < this.moves.length; i++) {
      const visits = this.visits[i]!;
      const amaf = this.amafVisits[i]!;
      const beta = amaf / (visits + amaf + visits * amaf / referenceConfig.raveEquivalence);
      const direct = this.wins[i]! / visits;
      const prior = amaf ? this.amafWins[i]! / amaf : 0;
      const score = direct + beta * (prior - direct) + referenceConfig.exploration * Math.sqrt(log / visits);
      if (score > best) {
        best = score;
        chosen = i;
      }
    }
    return chosen;
  }
}

export function inspectReferencePosition(state: YState) {
  const position = new Position().load(state);
  return { winner: position.winner, color: position.color, legal: position.winner === -1 ? position.actions : [],
    swapIndex: swap };
}

export function referenceMove(state: YState, seed: number): { move: YMove | null; simulations: number } {
  const initial = new Position().load(state);
  if (initial.winner !== -1) return { move: null, simulations: 0 };
  const root = new Node(tacticalActions(initial), initial.seat, initial.placements >= 2);
  if (!root.moves.length) throw new Error('Unwon full Y board');
  const next = generator(seed);
  const position = new Position();
  const empty = new Uint8Array(size);
  const actors = new Int8Array(actionCount);
  const ply = new Int8Array(actionCount);
  const path: Node[] = [];
  const selected: number[] = [];

  for (let simulation = 0; simulation < referenceConfig.simulations; simulation++) {
    position.copy(initial);
    path.length = 0;
    selected.length = 0;
    actors.fill(-1);
    let depth = 0;
    let node = root;
    while (position.winner === -1) {
      const index = node.select(next);
      const action = node.moves[index]!;
      path.push(node);
      selected.push(index);
      actors[action] = position.seat;
      ply[action] = depth++;
      position.play(action);
      if (position.winner !== -1) break;
      const existing = node.child[index];
      if (!existing) {
        node.child[index] = new Node(position.actions, position.seat, position.placements >= 2);
        break;
      }
      node = existing;
    }

    let remaining = 0;
    if (position.winner === -1) {
      for (let i = 0; i < size; i++) if (!position.stones[i]) empty[remaining++] = i;
    }
    while (position.winner === -1 && remaining) {
      let index = Math.floor(next() * (remaining + Number(position.pie)));
      let action = index === remaining ? swap : empty[index]!;
      if (position.last !== -1 && !position.pie) {
        const color = position.color;
        const connection = bridges[position.last]!.find(({ first, second, repair }) =>
          !position.stones[repair] && position.stones[first] === color && position.stones[second] === color &&
          position.root(first) !== position.root(second));
        if (connection) {
          action = connection.repair;
          index = empty.subarray(0, remaining).indexOf(action);
        }
      }
      if (action !== swap) empty[index] = empty[--remaining]!;
      actors[action] = position.seat;
      ply[action] = depth++;
      position.play(action);
    }
    if (position.winner === -1) throw new Error('Full board without a Y connection');
    for (const [d, ancestor] of path.entries()) {
      const chosen = selected[d]!;
      const won = Number(position.winner === ancestor.seat);
      ancestor.samples++;
      ancestor.visits[chosen]!++;
      ancestor.wins[chosen]! += won;
      // Before pie closes, AMAF would mix moves from different color ownership.
      if (!ancestor.useAmaf) continue;
      for (const [i, action] of ancestor.moves.entries()) {
        if (actors[action] !== ancestor.seat || ply[action]! < d) continue;
        ancestor.amafVisits[i]!++;
        ancestor.amafWins[i]! += won;
      }
    }
  }

  let chosen = 0;
  for (let i = 1; i < root.moves.length; i++) {
    if (root.visits[i]! > root.visits[chosen]! ||
      (root.visits[i] === root.visits[chosen] && root.wins[i]! > root.wins[chosen]!)) chosen = i;
  }
  const action = root.moves[chosen]!;
  return { move: action === swap ? { type: 'swap' } : { type: 'place', node: NOS[action]!.id },
    simulations: referenceConfig.simulations };
}
