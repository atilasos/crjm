import { NOS } from '../board';
import type { YMove, YState } from '../types';
import { Connections, indexedPosition, stone } from './indexed-board';
import { solveTactics } from './tactics';
import type { YVariant } from './position-value';

export type YPhase = 'opening' | 'midgame' | 'endgame';

export function getYPhase(placements: number): YPhase {
  if (placements <= 2) return 'opening';
  return placements < 32 ? 'midgame' : 'endgame';
}

export interface YSearchOptions {
  workLimit?: number;
  variant?: YVariant;
}

export interface YSearchStats {
  nodes: number;
  phase: YPhase;
  workLimit: number;
  deadlineReached: boolean;
}

export interface SearchInput<Options = YSearchOptions> {
  state: YState;
  seed: number;
  deadline: number;
  options: Options;
}

export const place = (node: number): YMove => ({ type: 'place', node: NOS[node]!.id });

export function searchWork({ state, deadline, options }: SearchInput, limits: Readonly<Record<YPhase, number>>) {
  const phase = getYPhase(state.colocacoes);
  const requested = options.workLimit ?? limits[phase];
  const workLimit = Number.isFinite(requested) ? Math.max(0, Math.floor(requested)) : limits[phase];
  const stats: YSearchStats = { nodes: 0, phase, workLimit, deadlineReached: false };
  return {
    stats,
    available() {
      if (stats.nodes >= workLimit || stats.deadlineReached) return false;
      stats.deadlineReached = performance.now() >= deadline;
      return !stats.deadlineReached;
    },
    complete() { stats.nodes++; },
  };
}

export function searchPosition(state: YState, seed: number) {
  let randomSeed = seed >>> 0;
  const random = () => {
    randomSeed = (Math.imul(randomSeed, 1664525) + 1013904223) >>> 0;
    return randomSeed / 4294967296;
  };
  const board = indexedPosition(state);
  const free: number[] = [];
  for (let node = 0; node < NOS.length; node++) if (!board[node]) free.push(node);
  for (let i = free.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [free[i], free[j]] = [free[j]!, free[i]!];
  }
  return { board, free, random, color: stone(state.cores[state.jogadorAtual]) };
}

export function tacticalRoot(
  { board, free, color }: ReturnType<typeof searchPosition>,
  { available, complete }: ReturnType<typeof searchWork>,
  connections = new Connections(),
) {
  const tactical = solveTactics({ board, color, free, connections, available, complete });
  return { forced: tactical.move, safe: tactical.safe.length ? tactical.safe : free };
}
