import type { AIResponseV1 } from './types';

export type TutorHintLevel = 'H1' | 'H2' | 'H3';
export interface HintAdjustmentSignals { struggleStreak: number; stableStreak: number; h3Streak: number; }
export interface QuickReviewItem { title: string; insight: string; }

const isHintLevel = (v: unknown): v is TutorHintLevel => v === 'H1' || v === 'H2' || v === 'H3';

export const resolveHintLevel = <M, S>(response: AIResponseV1<M, S> | null, fallback: TutorHintLevel = 'H2'): TutorHintLevel =>
  isHintLevel(response?.pedagogy?.hintLevelSuggested) ? response.pedagogy.hintLevelSuggested : fallback;

export function computeAdaptiveHintLevel<M, S>(response: AIResponseV1<M, S>, currentLevel: TutorHintLevel, signals: HintAdjustmentSignals): TutorHintLevel {
  let next = resolveHintLevel(response, currentLevel);
  const severe = response.criticalThreats?.some(t => t.severity === 'high');
  const confidence = response.confidence ?? 0.5;
  if (signals.struggleStreak >= 2 || severe || confidence < 0.45) next = next === 'H1' ? 'H2' : 'H3';
  if (!severe && signals.stableStreak >= 3 && confidence >= 0.75) next = next === 'H3' ? 'H2' : 'H1';
  if (currentLevel === 'H3' && next === 'H3' && signals.h3Streak >= 4 && signals.stableStreak >= 1) next = 'H2';
  return next;
}

export function buildQuickReviewItems<M, S>(history: Array<AIResponseV1<M, S>>): QuickReviewItem[] {
  if (!history.length) return [];
  const weakest = [...history].sort((a, b) => (a.confidence ?? 0.5) - (b.confidence ?? 0.5))[0];
  const latest = history[history.length - 1];
  if (!weakest || !latest) throw new TypeError('Quick review history has a missing selected response.');
  const unique = new Map<string, AIResponseV1<M, S>>([[weakest.requestId, weakest], [latest.requestId, latest]]);
  return [...unique.values()].slice(0, 2).map((entry, i) => ({ title: `Momento ${i + 1}`, insight: entry.explainText }));
}
