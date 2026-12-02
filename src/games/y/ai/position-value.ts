import { bridges, neighbors, opposite, sideMasks, sideNeighbors, sideNodes, size, type Stone } from './indexed-board';

export type YVariant = 'distance' | 'bridges';

const emptyCost = 16;
const unreachable = 512;

export class PositionValue {
  private distances = sideNodes.map(() => new Int16Array(size));
  private queue = new Uint8Array(size);
  private queued = new Uint8Array(size);
  private costs = new Int16Array(size);
  private activeBridges = neighbors.map(() => [] as number[]);
  private breachedBridge = new Uint8Array(size);

  constructor(private board: Uint8Array, private variant: YVariant) {}

  score(color: Stone): number {
    return this.connection(color) - this.connection(opposite(color));
  }

  /** For every meeting point, sum the shortest routes to all three edges. */
  private connection(color: Stone): number {
    const { board, costs, activeBridges } = this;
    const enemy = opposite(color);
    for (let node = 0; node < size; node++) {
      costs[node] = board[node] === color ? 0 : board[node] === enemy ? unreachable : emptyCost;
      activeBridges[node]!.length = 0;
    }

    let bridgeCount = 0;
    for (let node = 0; node < size; node++) {
      if (board[node] !== color) continue;
      for (const { end, first, second } of bridges[node]!) {
        if (board[end] !== color || board[first] || board[second]) continue;
        activeBridges[node]!.push(end);
        bridgeCount++;
      }
    }

    const bridgeCost = this.variant === 'bridges' ? 7 : 12;
    for (let side = 0; side < sideNodes.length; side++) {
      this.distanceToSide(side, bridgeCost);
    }
    const [upper, left, right] = this.distances;
    let best = unreachable;
    let nextBest = unreachable;
    for (let node = 0; node < size; node++) {
      if (costs[node] === unreachable) continue;
      const cost = upper![node]! + left![node]! + right![node]! - 2 * costs[node]!;
      if (cost < best) {
        nextBest = best;
        best = cost;
      } else if (cost < nextBest) {
        nextBest = cost;
      }
    }

    let surplus = 0;
    for (let node = 0; node < size; node++) {
      if (costs[node] === unreachable) continue;
      const extra = upper![node]! + left![node]! + right![node]! - 2 * costs[node]! - best;
      surplus += Math.max(0, emptyCost - extra);
    }
    return -best * 4 - nextBest * 0.4 + surplus * 0.035 + bridgeCount * 0.15;
  }

  private distanceToSide(side: number, bridgeCost: number) {
    const { distances, queue, queued, costs, activeBridges } = this;
    const distance = distances[side]!;
    distance.fill(unreachable);
    queued.fill(0);
    let head = 0;
    let end = 0;
    let length = 0;

    for (const node of sideNodes[side]!) {
      if (costs[node] === unreachable) continue;
      distance[node] = costs[node]!;
      queued[node] = 1;
      queue[end++] = node;
      length++;
    }
    for (let node = 0; node < size; node++) {
      if (costs[node] !== 0 || distance[node] === 0) continue;
      let free = 0;
      for (const next of sideNeighbors[node]![side]!) free += Number(costs[next] === emptyCost);
      if (free < 2) continue;
      distance[node] = bridgeCost;
      queued[node] = 1;
      queue[end++] = node;
      length++;
    }
    while (length) {
      const current = queue[head]!;
      head = (head + 1) % size;
      length--;
      queued[current] = 0;
      const base = distance[current]!;
      for (const next of neighbors[current]!) {
        const candidate = base + costs[next]!;
        if (candidate >= distance[next]!) continue;
        distance[next] = candidate;
        if (!queued[next]) {
          queued[next] = 1;
          queue[end] = next;
          end = (end + 1) % size;
          length++;
        }
      }
      for (const next of activeBridges[current]!) {
        const candidate = base + bridgeCost;
        if (candidate >= distance[next]!) continue;
        distance[next] = candidate;
        if (!queued[next]) {
          queued[next] = 1;
          queue[end] = next;
          end = (end + 1) % size;
          length++;
        }
      }
    }
  }

  /** A bridge with one cell cut can be converted into a solid connection. */
  repairs(color: Stone): Uint8Array {
    const enemy = opposite(color);
    const { board, breachedBridge } = this;
    breachedBridge.fill(0);
    for (let node = 0; node < size; node++) {
      if (board[node] !== color) continue;
      for (const { end, first, second } of bridges[node]!) {
        if (end <= node || board[end] !== color) continue;
        if (board[first] === enemy && !board[second]) breachedBridge[second]!++;
        if (board[second] === enemy && !board[first]) breachedBridge[first]!++;
      }
      for (let side = 0; side < sideNodes.length; side++) {
        if (sideMasks[node]! & (1 << side)) continue;
        const cells = sideNeighbors[node]![side]!;
        if (cells.length !== 2) continue;
        const [first, second] = cells;
        if (board[first!] === enemy && !board[second!]) breachedBridge[second!]!++;
        if (board[second!] === enemy && !board[first!]) breachedBridge[first!]!++;
      }
    }
    return breachedBridge;
  }
}
