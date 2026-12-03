import type { DifficultyLevel } from '../../../ai-core/types';

/**
 * Níveis cuja política TypeScript (sem WASM) passou os mesmos testes de força e
 * competência do nível anunciado. Enquanto não houver prova, o TS é «Treino
 * assistido» e a partida é registada sem crédito por nível, em qualquer caminho
 * (worker sem WASM, sem worker, recuo do N6, null/timeout/erro/lance ilegal).
 * Acrescentar um nível aqui só com a prova de força arquivada.
 */
export const TS_PROVEN_LEVELS: ReadonlySet<DifficultyLevel> = new Set<DifficultyLevel>();

export function isTsLevelProven(level: number): boolean {
  return (TS_PROVEN_LEVELS as ReadonlySet<number>).has(level);
}
