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
export const neighborOffsets = new Uint16Array(size + 1);
export const neighborCells = Uint8Array.from(neighbors.flat());
for (let node = 0; node < size; node++) {
  neighborOffsets[node + 1] = neighborOffsets[node]! + neighbors[node]!.length;
}

/** Read the actual connected components after each hypothetical placement. */
export class Connections {
  private component = new Uint8Array(size);
  private masks = new Uint8Array(size + 1);
  private queue = new Uint8Array(size);

  private adjacentMasks = new Uint8Array(size);
  private freeIndices = new Int16Array(size);
  private adjacentTargets = new Int32Array((size + 1) * words);
  private sideTargets = new Int32Array(8 * words);

  prepareForks(free: readonly number[]) {
    const { adjacentMasks, freeIndices, adjacentTargets, sideTargets, component, masks } = this;
    freeIndices.fill(-1);
    adjacentTargets.fill(0);
    sideTargets.fill(0);
    // Store targets in caller order so simultaneous wins preserve seeded ties.
    for (let index = 0; index < free.length; index++) {
      const node = free[index]!;
      freeIndices[node] = index;
      const word = index >>> 5;
      const bit = 1 << (index & 31);
      let mask = sideMasks[node]!;
      for (let i = neighborOffsets[node]!; i < neighborOffsets[node + 1]!; i++) {
        const id = component[neighborCells[i]!]!;
        mask |= masks[id]!;
        if (id) adjacentTargets[id * words + word]! |= bit;
      }
      adjacentMasks[node] = mask;
      // The target contributes every side that the move was missing.
      for (let missing = mask; ; missing = (missing - 1) & mask) {
        sideTargets[missing * words + word]! |= bit;
        if (missing === 0) break;
      }
    }
  }

  winningReplies(move: number, free: readonly number[], output: Uint8Array, limit: number): number {
    const { adjacentMasks, freeIndices, adjacentTargets, sideTargets, component } = this;
    const self = freeIndices[move]!;
    const sideOffset = (7 ^ adjacentMasks[move]!) * words;
    let count = 0;
    for (let word = 0; word < words; word++) {
      const sideMatches = sideTargets[sideOffset + word]!;
      if (!sideMatches) continue;
      let linked = 0;
      for (let i = neighborOffsets[move]!; i < neighborOffsets[move + 1]!; i++) {
        const neighbor = neighborCells[i]!;
        const index = freeIndices[neighbor]!;
        if (index >= 0 && (index >>> 5) === word) linked |= 1 << (index & 31);
        linked |= adjacentTargets[component[neighbor]! * words + word]!;
      }
      let wins = linked & sideMatches;
      if ((self >>> 5) === word) wins &= ~(1 << (self & 31));
      while (wins) {
        const index = word * 32 + 31 - Math.clz32(wins & -wins);
        output[count++] = free[index]!;
        if (count === limit) return count;
        wins &= wins - 1;
      }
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
