/**
 * Transposition Table for Gatos & Cães
 *
 * Uses Zobrist hashing for position identification.
 * Stores search results to avoid re-computing the same positions.
 */

import { ctz64 } from './eval';
import { type TTEntry, TTFlag } from './types';

// The same deterministic LCG supplies the per-piece keys and side-to-move key.
let seed = 0x12345678n;
function nextKey(): bigint {
  seed = (seed * 6364136223846793005n + 1442695040888963407n) & 0xFFFFFFFFFFFFFFFFn;
  return seed;
}

const keys = Array.from({ length: 64 }, () => [nextKey(), nextKey()] as const);
const ZOBRIST_GATO = keys.map(([cat]) => cat);
const ZOBRIST_CAO = keys.map(([, dog]) => dog);
const ZOBRIST_SIDE = nextKey();

function sideHash(bits: bigint, keys: bigint[], kind: string): bigint {
  let hash = 0n;
  while (bits !== 0n) {
    const key = keys[ctz64(bits)];
    if (key === undefined) throw new TypeError(`Missing ${kind} Zobrist key for board square.`);
    hash ^= key;
    bits &= bits - 1n;
  }
  return hash;
}

export function computeHash(gatos: bigint, caes: bigint, isGatosMove: boolean): bigint {
  return sideHash(gatos, ZOBRIST_GATO, 'gato') ^ sideHash(caes, ZOBRIST_CAO, 'cão') ^ (isGatosMove ? ZOBRIST_SIDE : 0n);
}

export function hashAfterMove(hash: bigint, move: number, isGatosMove: boolean): bigint {
  return hash ^ (isGatosMove ? ZOBRIST_GATO[move]! : ZOBRIST_CAO[move]!) ^ ZOBRIST_SIDE;
}

/**
 * Transposition Table implementation
 */
export class TranspositionTable {
  private entries: (TTEntry | null)[];
  private mask: bigint;
  private hits: number = 0;
  private probes: number = 0;

  constructor(size: number) {
    // Round up to power of 2
    let capacity = 1;
    while (capacity < size) capacity <<= 1;
    this.mask = BigInt(capacity - 1);
    this.entries = new Array(capacity);
  }

  private index(hash: bigint): number {
    return Number(hash & this.mask);
  }

  probe(hash: bigint): TTEntry | null {
    this.probes++;
    const idx = this.index(hash);
    const entry = this.entries[idx];

    if (entry && entry.hash === hash) {
      this.hits++;
      return entry;
    }
    return null;
  }

  /**
   * Store an entry in the table
   * Replaces shallower results for the same position.
   */
  store(
    hash: bigint,
    depth: number,
    score: number,
    flag: TTFlag,
    bestMove: number | null
  ): void {
    const idx = this.index(hash);
    const existing = this.entries[idx];

    // Replace if: empty, different position, or deeper/equal search
    if (!existing || existing.hash !== hash || existing.depth <= depth) {
      this.entries[idx] = { hash, depth, score, flag, bestMove };
    }
  }

  getBestMove(hash: bigint): number | null {
    const entry = this.probe(hash);
    return entry?.bestMove ?? null;
  }

  clear(): void {
    this.entries.fill(null);
    this.hits = 0;
    this.probes = 0;
  }

  getStats(): { hits: number; probes: number; hitRate: number } {
    return {
      hits: this.hits,
      probes: this.probes,
      hitRate: this.probes > 0 ? this.hits / this.probes : 0,
    };
  }
}
