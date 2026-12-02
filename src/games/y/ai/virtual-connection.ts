import { bridges, neighbors, sideMasks, sideNeighbors, size, type Stone } from './indexed-board';

const boundaryBridges = sideNeighbors.flatMap((sides, node) => sides.flatMap((cells, side) => {
  const mask = 1 << side;
  return cells.length === 2 && !(sideMasks[node]! & mask)
    ? [{ node, mask, first: cells[0]!, second: cells[1]! }]
    : [];
}));

/** A sufficient condition for a virtual win. Two cells per bridge are
 * reserved exclusively for that bridge, so every cut has an immediate reply.
 * Boundary attachments add a side to a group without joining separate groups. */
export class VirtualConnection {
  private parent = new Uint8Array(size);
  private masks = new Uint8Array(size);
  private claimed = new Uint8Array(size);

  private find(node: number): number {
    while (this.parent[node] !== node) {
      this.parent[node] = this.parent[this.parent[node]!]!;
      node = this.parent[node]!;
    }
    return node;
  }

  provesWin(board: Uint8Array, color: Stone): boolean {
    const { parent, masks, claimed } = this;
    claimed.fill(0);
    for (let node = 0; node < size; node++) {
      if (board[node] !== color) continue;
      parent[node] = node;
      let mask = sideMasks[node]!;
      for (const neighbor of neighbors[node]!) {
        if (neighbor >= node || board[neighbor] !== color) continue;
        const root = this.find(neighbor);
        if (root === node) continue;
        mask |= masks[root]!;
        parent[root] = node;
      }
      masks[node] = mask;
      if (mask === 7) return true;
    }

    for (let node = 0; node < size; node++) {
      if (board[node] !== color) continue;
      for (const { end, first, second } of bridges[node]!) {
        if (end <= node || board[end] !== color || board[first] || board[second] || claimed[first] || claimed[second]) continue;
        const a = this.find(node);
        const b = this.find(end);
        if (a === b) continue;
        claimed[first] = 1;
        claimed[second] = 1;
        parent[b] = a;
        masks[a] = masks[a]! | masks[b]!;
        if (masks[a] === 7) return true;
      }
    }

    for (const { node, mask, first, second } of boundaryBridges) {
      if (board[node] !== color || board[first] || board[second] || claimed[first] || claimed[second]) continue;
      const root = this.find(node);
      if (masks[root]! & mask) continue;
      claimed[first] = 1;
      claimed[second] = 1;
      masks[root] = masks[root]! | mask;
      if (masks[root] === 7) return true;
    }

    return false;
  }
}
