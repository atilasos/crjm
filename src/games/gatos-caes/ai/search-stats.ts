import type { SearchStats } from './types';

export function emptyStats(runtime?: SearchStats['runtime']): SearchStats {
  const stats: SearchStats = {
    nodes: 0, ttHits: 0, ttProbes: 0, cutoffs: 0, depth: 0, score: 0,
    bestMove: null, timeMs: 0, nodesPerSecond: 0,
  };
  if (runtime) stats.runtime = runtime;
  return stats;
}
