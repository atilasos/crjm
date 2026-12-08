import type { AIMoveCandidate } from './types';

interface CancellableClient {
  cancel(): void;
  terminate(): void;
}

/** A v1 adapter either borrows a client (the caller terminates it) or owns the one it creates. */
export abstract class ClientV1Adapter<C extends CancellableClient> {
  protected readonly client: C;
  private readonly ownsClient: boolean;

  protected constructor(client: C | undefined, create: () => C) {
    this.ownsClient = !client;
    this.client = client ?? create();
  }

  cancel(): void {
    this.client.cancel();
  }

  terminate(): void {
    if (this.ownsClient) this.client.terminate();
  }
}

/** Maps a score into [floor, floor + 0.5]; 0.5 when every candidate scores the same. */
export function spreadConfidence(score: number, max: number, min: number, floor: number): number {
  if (max === min) return 0.5;
  return Number((((score - min) / (max - min)) * 0.5 + floor).toFixed(2));
}

/** Top three: the engine's move first, then the best-scoring distinct candidates. */
export function rankTopMoves<M>({ candidates, bestMove, score, same, reason, floor }: {
  candidates: M[];
  bestMove: M | null;
  score: (move: M) => number;
  same: (a: M, b: M) => boolean;
  reason: (move: M) => string;
  floor: number;
}): AIMoveCandidate<M>[] {
  const ranked = candidates.map((move) => ({ move, score: score(move) })).sort((a, b) => b.score - a.score);
  const selected: Array<{ move: M; score: number }> = bestMove ? [{ move: bestMove, score: score(bestMove) }] : [];
  for (const entry of ranked) {
    if (selected.length >= 3) break;
    if (!selected.some((candidate) => same(candidate.move, entry.move))) selected.push(entry);
  }

  const maxScore = selected[0]?.score ?? 1;
  const minScore = selected[selected.length - 1]?.score ?? maxScore;
  return selected.slice(0, 3).map((entry, index) => ({
    move: entry.move,
    rank: (index + 1) as 1 | 2 | 3,
    score: entry.score,
    confidence: spreadConfidence(entry.score, maxScore, minScore, floor),
    reasonShort: reason(entry.move),
  }));
}
