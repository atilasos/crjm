import type { AIResponseV1 } from './types';

export type TutorHintLevel = 'H1' | 'H2' | 'H3';

export interface HintAdjustmentSignals {
  struggleStreak: number;
  stableStreak: number;
  h3Streak: number;
}

export interface QuickReviewItem {
  title: string;
  insight: string;
}

const isHintLevel = (value: unknown): value is TutorHintLevel => value === 'H1' || value === 'H2' || value === 'H3';
const increaseHintLevel = (level: TutorHintLevel): TutorHintLevel => (level === 'H1' ? 'H2' : 'H3');
const decreaseHintLevel = (level: TutorHintLevel): TutorHintLevel => (level === 'H3' ? 'H2' : 'H1');

/** Nível sugerido pela resposta do tutor, ou `fallback`. */
export function resolveHintLevel<M, S>(
  response: AIResponseV1<M, S> | null,
  fallback: TutorHintLevel = 'H2',
): TutorHintLevel {
  const suggested = response?.pedagogy?.hintLevelSuggested;
  return isHintLevel(suggested) ? suggested : fallback;
}

/** Ajuste adaptativo do nível de dica a partir de sinais de dificuldade/estabilidade (Dominório). */
export function computeAdaptiveHintLevel<M, S>(
  response: AIResponseV1<M, S>,
  currentLevel: TutorHintLevel,
  signals: HintAdjustmentSignals,
): TutorHintLevel {
  let next = resolveHintLevel(response, currentLevel);
  const severeThreat = response.criticalThreats?.some((threat) => threat.severity === 'high');
  const confidence = response.confidence ?? 0.5;

  // Subida: repetição de dificuldades, ameaça alta ou confiança baixa.
  if (signals.struggleStreak >= 2 || severeThreat || confidence < 0.45) next = increaseHintLevel(next);
  // Descida: estabilidade com confiança alta.
  if (!severeThreat && signals.stableStreak >= 3 && confidence >= 0.75) next = decreaseHintLevel(next);
  // Evitar dependência de H3 prolongada.
  if (currentLevel === 'H3' && next === 'H3' && signals.h3Streak >= 4 && signals.stableStreak >= 1) next = 'H2';
  return next;
}

/** Até dois momentos para rever: a resposta de menor confiança e a mais recente. */
export function buildQuickReviewItems<M, S>(history: Array<AIResponseV1<M, S>>): QuickReviewItem[] {
  if (history.length === 0) return [];

  const ranked = [...history].sort((a, b) => (a.confidence ?? 0.5) - (b.confidence ?? 0.5));
  const weakest = ranked[0];
  const latest = history[history.length - 1];
  const unique = new Map<string, AIResponseV1<M, S>>();

  if (weakest === undefined) throw new TypeError('Quick review history has no weakest response.');
  unique.set(weakest.requestId, weakest);
  if (latest === undefined) throw new TypeError('Quick review history has no latest response.');
  unique.set(latest.requestId, latest);

  return [...unique.values()].slice(0, 2).map((entry, index) => ({
    title: `Momento ${index + 1}`,
    insight: entry.explainText,
  }));
}
