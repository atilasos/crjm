import { colocarPeca, getJogadasValidas } from '../logic';
import type { FaiscaState } from '../types';
import { encodeAction, readReplay, snapshot } from './replay';
import type { PositionCertificate, ProofEdge, ProofNode } from './types';
import { setImmediate } from 'node:timers/promises';

export interface SolveOptions {
  ply?: number;
  maxStates?: number;
  maxTimeMs?: number;
  phaseRemainingMs?: number;
  /** Absolute process heap ceiling, checked before expansion and export. */
  maxMemoryBytes?: number;
  signal?: AbortSignal;
  yieldEvery?: number;
  now?: () => number;
}
interface SearchStats {
  elapsed_ms: number; states: number; cache_hits: number; proof_nodes: number;
  limits: { states: number; time_ms: number; memory_bytes: number };
}
export type SolveResult = ({
  status: 'certified'; certificate: PositionCertificate;
} | { status: 'unknown'; reason: string }) & { stats: SearchStats };

class SearchStopped extends Error {}

function budget(value: number, cap: number): number {
  if (!Number.isFinite(value) || value < 0) throw new Error('Invalid search budget');
  return Math.min(value, cap);
}

// Occupancy and target plus all six reserves relative to the player to move.
// Turn is retained because exported snapshots identify the absolute players.
function key(state: FaiscaState): string {
  const position = snapshot(state);
  return JSON.stringify([position.board, position.target, position.to_play,
    position.reserves[position.to_play], position.reserves[1 - position.to_play]]);
}

export async function solveReplay(input: unknown, options: SolveOptions = {}): Promise<SolveResult> {
  const now = options.now ?? (() => performance.now());
  const started = now();
  const limits = {
    states: Math.floor(budget(options.maxStates ?? 1_000_000, 1_000_000)),
    time_ms: Math.min(budget(options.maxTimeMs ?? 30_000, 30_000),
      budget(options.phaseRemainingMs ?? 30_000, 30_000)),
    memory_bytes: budget(options.maxMemoryBytes ?? 256 * 1024 * 1024, 256 * 1024 * 1024),
  };
  const yieldEvery = options.yieldEvery ?? 128;
  if (!Number.isInteger(yieldEvery) || yieldEvery < 1 || yieldEvery > 128) throw new Error('Invalid yield interval');
  let states = 0;
  let cacheHits = 0;
  const stats = (proofNodes = 0): SearchStats => ({ elapsed_ms: now() - started,
    states, cache_hits: cacheHits, proof_nodes: proofNodes, limits });
  function check() {
    if (options.signal?.aborted) throw new SearchStopped('interrupted');
    if (now() - started >= limits.time_ms) throw new SearchStopped('time-limit');
    if (process.memoryUsage().heapUsed >= limits.memory_bytes) throw new SearchStopped('memory-limit');
  }
  const replay = readReplay(input, options.ply);
  if (replay.state.tabuleiro.flat().filter(cell => cell === null).length > 12) {
    return { status: 'unknown', reason: 'outside-endgame', stats: stats() };
  }
  const exact = new Map<string, ProofNode>();
  const nodes: ProofNode[] = [];
  async function search(state: FaiscaState): Promise<ProofNode> {
    check();
    const stateKey = key(state);
    const cached = exact.get(stateKey);
    if (cached) { cacheHits++; return cached; }
    if (states >= limits.states) throw new SearchStopped('state-limit');
    states++;
    if (states % yieldEvery === 0) { await setImmediate(); check(); }
    let outcome: ProofNode['outcome'] = 'loss';
    let edges: ProofEdge[] = [];
    for (const move of getJogadasValidas(state)) {
      const child = await search(colocarPeca(state, move));
      const edge = { action: encodeAction(move), to: child.id };
      if (child.outcome === 'loss') {
        outcome = 'win'; edges = [edge]; break;
      }
      edges.push(edge);
    }
    // Existential wins and exhaustive losses are exact. There are no bound
    // entries, heuristic leaves, or partial nodes in this transposition table.
    check();
    const node: ProofNode = { id: nodes.length, state: snapshot(state), outcome, edges };
    nodes.push(node);
    exact.set(stateKey, node);
    return node;
  }
  try {
    const root = await search(replay.state);
    const reachable = new Set<number>();
    function include(id: number) {
      check();
      if (reachable.has(id)) return;
      reachable.add(id);
      for (const edge of nodes[id]!.edges) include(edge.to);
    }
    include(root.id);
    const certificate: PositionCertificate = {
      format_version: 1, kind: 'proven-position', origin: replay.origin,
      root: root.id, outcome: root.outcome, nodes: nodes.filter(node => reachable.has(node.id)),
    };
    check();
    return { status: 'certified', certificate, stats: stats(certificate.nodes.length) };
  } catch (error) {
    if (!(error instanceof SearchStopped)) throw error;
    return { status: 'unknown', reason: error.message, stats: stats() };
  }
}
