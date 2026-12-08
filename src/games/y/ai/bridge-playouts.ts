import { bridges, neighborCells, neighborOffsets, opposite, sideMasks, sideNeighbors, size, type Stone } from './indexed-board';

const replies: number[][] = Array.from({ length: size }, () => []);
function addBridge(a: number, b: number, first: number, second: number) {
  replies[first]!.push(a, b, second);
  replies[second]!.push(a, b, first);
}

for (let node = 0; node < size; node++) {
  for (const { end, first, second } of bridges[node]!) {
    if (node < end) addBridge(node, end, first, second);
  }
  for (let side = 0; side < 3; side++) {
    const cells = sideNeighbors[node]![side]!;
    if (cells.length === 2 && !(sideMasks[node]! & (1 << side))) {
      // A boundary bridge only needs one friendly endpoint.
      addBridge(node, node, cells[0]!, cells[1]!);
    }
  }
}

const bridgeReplies = replies.map(cells => Uint8Array.from(cells));

export class PlayoutBoard {
  readonly board = new Uint8Array(size);
  readonly played: number[] = [];
  private parent = new Uint8Array(size);
  private mask = new Uint8Array(size);
  private rootParent = new Uint8Array(size);
  private rootMask = new Uint8Array(size);
  private available = new Uint8Array(size);
  private slot = new Uint8Array(size);
  private rootSlot = new Uint8Array(size);
  private length = 0;

  constructor(private initial: Uint8Array, private free: readonly number[]) {
    for (let node = 0; node < size; node++) {
      const color = initial[node];
      if (color === 1 || color === 2) this.place(node, color);
    }
    this.rootParent.set(this.parent);
    this.rootMask.set(this.mask);
    for (let i = 0; i < free.length; i++) this.rootSlot[free[i]!] = i;
  }

  reset() {
    this.board.set(this.initial);
    this.parent.set(this.rootParent);
    this.mask.set(this.rootMask);
    this.played.length = 0;
    this.available.set(this.free);
    this.length = this.free.length;
    this.slot.set(this.rootSlot);
  }

  play(node: number, color: Stone): boolean {
    const slot = this.slot[node]!;
    const last = this.available[--this.length]!;
    this.available[slot] = last;
    this.slot[last] = slot;
    this.played.push(node);
    return this.place(node, color);
  }

  get remaining(): number {
    return this.length;
  }

  freeAt(index: number): number {
    return this.available[index]!;
  }

  repairAt(last: number, color: Stone): number {
    if (last < 0) return -1;
    const alternatives = bridgeReplies[last]!;
    const board = this.board;
    for (let i = 0; i < alternatives.length; i += 3) {
      const other = alternatives[i + 2]!;
      if (!board[other] && board[alternatives[i]!] === color && board[alternatives[i + 1]!] === color) return other;
    }
    return -1;
  }

  connectionAt(node: number, color: Stone): number {
    let mask = sideMasks[node]!;
    let connected = 0;
    for (let i = neighborOffsets[node]!; i < neighborOffsets[node + 1]!; i++) {
      const next = neighborCells[i]!;
      if (this.board[next] !== color) continue;
      mask |= this.mask[this.find(next)]!;
      connected++;
    }
    return connected * 8 + mask;
  }

  private find(node: number): number {
    while (this.parent[node] !== node) {
      this.parent[node] = this.parent[this.parent[node]!]!;
      node = this.parent[node]!;
    }
    return node;
  }

  private place(node: number, color: Stone): boolean {
    this.board[node] = color;
    this.parent[node] = node;
    let mask = sideMasks[node]!;
    for (let i = neighborOffsets[node]!; i < neighborOffsets[node + 1]!; i++) {
      const next = neighborCells[i]!;
      if (this.board[next] !== color) continue;
      const root = this.find(next);
      this.parent[root] = node;
      mask |= this.mask[root]!;
    }
    this.mask[node] = mask;
    return mask === 7;
  }

  winsAt(node: number, color: Stone): boolean {
    let mask = sideMasks[node]!;
    for (let i = neighborOffsets[node]!; i < neighborOffsets[node + 1]!; i++) {
      const next = neighborCells[i]!;
      if (this.board[next] === color) mask |= this.mask[this.find(next)]!;
    }
    return mask === 7;
  }

  finish(
    color: Stone,
    last: number,
    random: () => number,
    protectBridges: boolean,
    priorities?: readonly Float32Array[],
  ): Stone | 0 {
    let guidedMoves = Math.max(0, 9 - this.played.length);
    while (this.length) {
      let node = protectBridges ? this.repairAt(last, color) : -1;
      if (priorities && this.length <= 18) {
        let block = -1;
        const enemy = opposite(color);
        for (let i = 0; i < this.length; i++) {
          const candidate = this.available[i]!;
          if (this.winsAt(candidate, color)) {
            this.play(candidate, color);
            return color;
          }
          if (block < 0 && this.winsAt(candidate, enemy)) block = candidate;
        }
        if (block >= 0) node = block;
      }
      if (node < 0) {
        node = this.available[Math.floor(random() * this.length)]!;
        if (priorities && guidedMoves > 0) {
          const priority = priorities[color - 1]!;
          for (let i = 0; i < 2; i++) {
            const alternative = this.available[Math.floor(random() * this.length)]!;
            if (priority[alternative]! > priority[node]!) node = alternative;
          }
        }
      }
      guidedMoves--;
      if (this.play(node, color)) return color;
      color = opposite(color);
      last = node;
    }
    return 0;
  }
}
