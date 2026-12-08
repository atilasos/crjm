import type { AIResponseV1 } from './types';

export const AI_RESPONSE_V1_LIMITS = {
  topMoves: 3,
  explainText: 160,
  criticalThreats: 2,
  turningPoints: 3,
} as const;

function limitItems<T>(items: T[], max: number): T[] {
  return items.length > max ? items.slice(0, max) : items;
}

function normalizeExplainText(text: string): string {
  const wellFormed = text.toWellFormed();
  // Empty stays empty: each game UI renders `explainText || <localised fallback>`.
  if (wellFormed.length <= AI_RESPONSE_V1_LIMITS.explainText) return wellFormed;

  const maxPrefixLength = AI_RESPONSE_V1_LIMITS.explainText - 1;
  const trimmed = wellFormed.trimStart();
  const prefix = trimmed.slice(0, maxPrefixLength);
  const completeWords = /\S/.test(trimmed.charAt(maxPrefixLength))
    ? prefix.replace(/\s+\S*$/, '')
    : prefix;
  // A single word may exceed the budget. Keep its prefix without splitting a surrogate pair.
  return (completeWords || prefix).trimEnd().replace(/[\uD800-\uDBFF]$/, '').toWellFormed() + '…';
}

export function normalizeAIResponseV1<T extends AIResponseV1<unknown, unknown>>(r: T): T {
  const limits = AI_RESPONSE_V1_LIMITS;
  const topMoves = limitItems(r.topMoves, r.bestMove === null ? 0 : limits.topMoves);
  const criticalThreats = r.criticalThreats && limitItems(r.criticalThreats, limits.criticalThreats);
  const turningPoints = r.turningPoints && limitItems(r.turningPoints, limits.turningPoints);
  const explainText = normalizeExplainText(r.explainText);
  const stats = r.stats.engine === 'ts-fallback' && r.stats.usedWasm
    ? { ...r.stats, usedWasm: false }
    : r.stats;

  if (topMoves === r.topMoves && criticalThreats === r.criticalThreats &&
      turningPoints === r.turningPoints && explainText === r.explainText && stats === r.stats) {
    return r;
  }

  return {
    ...r,
    topMoves,
    ...(criticalThreats && { criticalThreats }),
    ...(turningPoints && { turningPoints }),
    explainText,
    stats,
  };
}

export function aiResponseV1Violations(r: AIResponseV1<unknown, unknown>): string[] {
  const limits = AI_RESPONSE_V1_LIMITS;
  const violations: string[] = [];

  if (r.topMoves.length > limits.topMoves) {
    violations.push(`topMoves must contain at most ${limits.topMoves} entries`);
  }
  if (r.bestMove === null && r.topMoves.length > 0) {
    violations.push('topMoves must be empty when bestMove is null');
  }
  if (r.explainText.length > limits.explainText) {
    violations.push(`explainText must contain at most ${limits.explainText} characters`);
  }
  if (!r.explainText.isWellFormed()) {
    violations.push('explainText must contain well-formed UTF-16');
  }
  if ((r.criticalThreats?.length ?? 0) > limits.criticalThreats) {
    violations.push(`criticalThreats must contain at most ${limits.criticalThreats} entries`);
  }
  if ((r.turningPoints?.length ?? 0) > limits.turningPoints) {
    violations.push(`turningPoints must contain at most ${limits.turningPoints} entries`);
  }
  if (r.stats.engine === 'ts-fallback' && r.stats.usedWasm) {
    violations.push('stats.usedWasm must be false when stats.engine is ts-fallback');
  }

  return violations;
}
