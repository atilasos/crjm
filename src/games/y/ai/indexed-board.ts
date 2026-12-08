import { nodeNeighbors, NOS } from '../board';
import type { Cor, YState } from '../types';

export type Stone = 1 | 2;
export const stone = (color: Cor): Stone => color === 'azul' ? 1 : 2;
export const opposite = (color: Stone): Stone => color === 1 ? 2 : 1;

export const size = NOS.length;
export const neighbors = nodeNeighbors;
const sides = ['superior', 'esquerdo', 'direito'] as const;
export const sideMasks = NOS.map(node => sides.reduce((mask, side, index) =>
  mask | (node.lados.includes(side) ? 1 << index : 0), 0));
export const sideNodes = sides.map((_, side) => NOS.flatMap((_, node) =>
  (sideMasks[node]! & (1 << side)) ? [node] : []));
export const sideNeighbors = NOS.map((_, node) => sides.map((_, side) =>
  neighbors[node]!.filter(next => sideMasks[next]! & (1 << side))));

interface Bridge {
  end: number;
  first: number;
  second: number;
}
export const bridges = NOS.map((_, start) => {
  const carrierCells = new Map<number, number[]>();
  for (const carrier of neighbors[start]!) {
    for (const end of neighbors[carrier]!) {
      if (end === start || neighbors[start]!.includes(end)) continue;
      const cells = carrierCells.get(end) ?? [];
      cells.push(carrier);
      carrierCells.set(end, cells);
    }
  }
  return [...carrierCells].flatMap(([end, cells]): Bridge[] =>
    cells.length === 2 ? [{ end, first: cells[0]!, second: cells[1]! }] : []);
});

export function indexedPosition(state: YState): Uint8Array {
  return Uint8Array.from(NOS, node => {
    const color = state.tabuleiro[node.id];
    return color ? stone(color) : 0;
  });
}

const words = Math.ceil(size / 32);
const directNeighbors = new Int32Array(size * words);
for (let node = 0; node < size; node++) {
  for (const next of neighbors[node]!) directNeighbors[node * words + (next >>> 5)]! |= 1 << (next & 31);
}

/** Read the actual connected components after each hypothetical placement. */
export class Connections {
  private component = new Uint8Array(size);
  private masks = new Uint8Array(size + 1);
  private queue = new Uint8Array(size);

  private adjacentMasks = new Uint8Array(size);
  private adjacentComponents = new Int32Array(size * words);

  prepareForks(free: readonly number[]) {
    const { adjacentMasks, adjacentComponents, component, masks } = this;
    adjacentComponents.fill(0);
    for (const node of free) {
      let mask = sideMasks[node]!;
      const offset = node * words;
      for (const next of neighbors[node]!) {
        const id = component[next]!;
        mask |= masks[id]!;
        if (id) {
          const bit = id - 1;
          adjacentComponents[offset + (bit >>> 5)]! |= 1 << (bit & 31);
        }
      }
      adjacentMasks[node] = mask;
    }
  }

  winningReplies(move: number, free: readonly number[], output: Uint8Array, limit: number): number {
    const { adjacentMasks, adjacentComponents } = this;
    const mask = adjacentMasks[move]!;
    const offset = move * words;
    let count = 0;
    for (const target of free) {
      if (target === move || (mask | adjacentMasks[target]!) !== 7) continue;
      const otherOffset = target * words;
      let touches = directNeighbors[offset + (target >>> 5)]! & (1 << (target & 31));
      for (let word = 0; !touches && word < words; word++) {
        touches = adjacentComponents[offset + word]! & adjacentComponents[otherOffset + word]!;
      }
      if (!touches) continue;
      output[count++] = target;
      if (count === limit) break;
    }
    return count;
  }

  scan(board: Uint8Array, color: Stone): boolean {
    const { component, masks, queue } = this;
    component.fill(0);
    let id = 0;
    let won = false;
    for (let node = 0; node < size; node++) {
      if (board[node] !== color || component[node]) continue;
      id++;
      component[node] = id;
      queue[0] = node;
      let mask = 0;
      let length = 1;
      for (let i = 0; i < length; i++) {
        const current = queue[i]!;
        mask |= sideMasks[current]!;
        for (const next of neighbors[current]!) {
          if (board[next] !== color || component[next]) continue;
          component[next] = id;
          queue[length++] = next;
        }
      }
      masks[id] = mask;
      won ||= mask === 7;
    }
    return won;
  }

  winsAt(node: number): boolean {
    let mask = sideMasks[node]!;
    for (const next of neighbors[node]!) mask |= this.masks[this.component[next]!]!;
    return mask === 7;
  }
}

function graphDistances(start: number): Int16Array {
  const distance = new Int16Array(size).fill(-1);
  distance[start] = 0;
  const queue = [start];
  for (const node of queue) {
    for (const next of neighbors[node]!) {
      if (distance[next] !== -1) continue;
      distance[next] = distance[node]! + 1;
      queue.push(next);
    }
  }
  return distance;
}

// An isolated central stone reaches more parts of the graph in fewer moves.
export const openingCentrality = NOS.map((_, node) =>
  -graphDistances(node).reduce((sum, distance) => sum + distance, 0) / size);

/** Only use a corner permutation if it maps the actual sides and drawn edges. */
export const openingRepresentatives = (() => {
  const corners = NOS.flatMap((_, node) => [3, 5, 6].includes(sideMasks[node]!) ? [node] : []);
  const distances = corners.map(graphDistances);
  const signatures = new Map(NOS.map((_, node) => [distances.map(distance => distance[node]).join(','), node]));
  const symmetries: number[][] = [];
  for (const a of [0, 1, 2]) {
    for (const b of [0, 1, 2]) {
      if (a === b) continue;
      const permutation = [a, b, 3 - a - b];
      const mapping = NOS.map((_, node) => signatures.get(
        permutation.map(index => distances[index]![node]).join(',')) ?? -1);
      const preservesSides = sideNodes.every(nodes => {
        const mapped = new Set(nodes.map(node => mapping[node]!));
        return sideNodes.some(side => side.length === mapped.size && side.every(node => mapped.has(node)));
      });
      if (mapping.includes(-1) || new Set(mapping).size !== size || !preservesSides) continue;
      if (neighbors.every((list, node) => list.every(next => neighbors[mapping[node]!]!.includes(mapping[next]!)))) {
        symmetries.push(mapping);
      }
    }
  }
  return (node: number) => Math.min(node, ...symmetries.map(mapping => mapping[node]!));
})();
