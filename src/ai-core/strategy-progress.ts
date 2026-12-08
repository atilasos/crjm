import type { StrategyEvidence, StrategyProgress } from '../types/strategy-practice';

export const RETENTION_DELAY_MS = 24 * 60 * 60 * 1000;
export const INDEPENDENT_TARGET = 3;

export function getStrategyProgress(evidence: readonly StrategyEvidence[]): StrategyProgress {
  const seen = new Map<string, number>(), credited = new Set<string>(), families = new Set<string>();
  let independent = 0, reviewAt: string | null = null, retained = false, needsPractice = false;
  for (const item of [...evidence].sort((a, b) => a.completedAt.localeCompare(b.completedAt))) {
    const time = Date.parse(item.completedAt);
    if (!Number.isFinite(time)) continue;
    const last = seen.get(item.contextId);
    const eligible = last === undefined || time - last >= RETENTION_DELAY_MS;
    seen.set(item.contextId, time);
    needsPractice = !item.correct || item.assisted;
    if (!eligible || !item.correct || item.assisted) continue;
    if (reviewAt && time >= Date.parse(reviewAt)) retained = true;
    credited.add(item.contextId); families.add(item.familyId);
    independent = Math.min(credited.size, families.size);
    if (independent >= INDEPENDENT_TARGET && !reviewAt) reviewAt = new Date(time + RETENTION_DELAY_MS).toISOString();
  }
  return {
    stage: retained ? 'retained' : independent >= INDEPENDENT_TARGET ? 'independent' : evidence.length ? 'practice' : 'start',
    independent, practiced: evidence.length, reviewAt, needsPractice,
  };
}
