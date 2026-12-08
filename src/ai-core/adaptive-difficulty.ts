import { clampDifficultyLevel } from './difficulty';
import type { DifficultyLevel } from './types';

export interface AdaptiveDifficultyEvidence {
  criticalDecisions: number; successfulCriticalDecisions: number; hintsUsed: number;
  repeatedErrors: number; frustrationSignals?: number; changedThisSession?: boolean;
}
export interface AdaptiveDecisionEvidence { successful: boolean; usedHint?: boolean; repeatedError?: boolean; frustrationSignal?: boolean; }
export interface DifficultyRecommendation { currentLevel: DifficultyLevel; recommendedLevel: DifficultyLevel; direction: 'up' | 'down' | 'keep'; successRate: number | null; reason: string; }

const safeCount = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.trunc(v)) : 0);

export const createAdaptiveEvidence = (): AdaptiveDifficultyEvidence => ({
  criticalDecisions: 0, successfulCriticalDecisions: 0, hintsUsed: 0, repeatedErrors: 0, frustrationSignals: 0, changedThisSession: false,
});

export function recordAdaptiveDecision(current: AdaptiveDifficultyEvidence, d: AdaptiveDecisionEvidence): AdaptiveDifficultyEvidence {
  return {
    criticalDecisions: safeCount(current.criticalDecisions) + 1,
    successfulCriticalDecisions: safeCount(current.successfulCriticalDecisions) + (d.successful ? 1 : 0),
    hintsUsed: safeCount(current.hintsUsed) + (d.usedHint ? 1 : 0),
    repeatedErrors: safeCount(current.repeatedErrors) + (d.repeatedError ? 1 : 0),
    frustrationSignals: safeCount(current.frustrationSignals ?? 0) + (d.frustrationSignal ? 1 : 0),
    changedThisSession: current.changedThisSession ?? false,
  };
}

export function recommendDifficulty(currentLevel: number | DifficultyLevel, evidence: AdaptiveDifficultyEvidence): DifficultyRecommendation {
  const current = clampDifficultyLevel(currentLevel);
  const decisions = safeCount(evidence.criticalDecisions);
  const successes = Math.min(decisions, safeCount(evidence.successfulCriticalDecisions));
  const hints = safeCount(evidence.hintsUsed), repeatedErrors = safeCount(evidence.repeatedErrors);
  const frustrationSignals = safeCount(evidence.frustrationSignals ?? 0);
  const successRate = decisions > 0 ? successes / decisions : null;
  const result = (recommendedLevel: DifficultyLevel, direction: 'up' | 'down' | 'keep', reason: string): DifficultyRecommendation =>
    ({ currentLevel: current, recommendedLevel, direction, successRate, reason });

  if (evidence.changedThisSession) return result(current, 'keep', 'O nível já foi ajustado nesta sessão.');
  if (decisions < 4 || successRate === null) return result(current, 'keep', 'Ainda são necessárias mais decisões para recomendar uma mudança.');
  if (frustrationSignals > 0 || successRate < 0.4 || repeatedErrors >= 2) {
    const next = clampDifficultyLevel(current - 1);
    return next === current ? result(current, 'keep', 'N1 já oferece o apoio máximo.') : result(next, 'down', 'Mais apoio pode ajudar a consolidar este padrão sem frustração.');
  }
  if (successRate > 0.6 && hints === 0 && repeatedErrors === 0) {
    const next = clampDifficultyLevel(current + 1);
    return next === current ? result(current, 'keep', 'N5 já é o desafio máximo.') : result(next, 'up', 'As decisões autónomas estão consistentes; o nível seguinte é um bom desafio.');
  }
  return result(current, 'keep', 'O desafio está adequado ao desempenho observado.');
}
