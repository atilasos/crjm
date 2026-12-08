import type { DifficultyLevel, GameId } from './types';

export type ExtendedDifficultyLevel = DifficultyLevel | 6;
export interface DifficultyProfile {
  level: ExtendedDifficultyLevel; label: string; timeBudgetMs: number;
  searchIntensity: number; randomness: number; autoHintLevel: 'H0' | 'H1' | 'H2' | 'H3';
}

const SPECS: ReadonlyArray<[ExtendedDifficultyLevel, string, number, number, number, DifficultyProfile['autoHintLevel']]> = [
  [1, 'Explorar', 100, 0.35, 0.3, 'H3'],
  [2, 'Praticar', 250, 0.5, 0.22, 'H2'],
  [3, 'Desafiar', 500, 0.7, 0.12, 'H2'],
  [4, 'Competir', 1000, 0.88, 0.05, 'H1'],
  [5, 'Dominar', 2000, 1, 0, 'H1'],
  [6, 'Mestre', 2000, 1, 0, 'H1'],
];

export const DIFFICULTY_PROFILES = Object.fromEntries(
  SPECS.map(([level, label, timeBudgetMs, searchIntensity, randomness, autoHintLevel]) =>
    [level, { level, label, timeBudgetMs, searchIntensity, randomness, autoHintLevel }]),
) as Record<ExtendedDifficultyLevel, DifficultyProfile>;

export const DEFAULT_MAX_DIFFICULTY_LEVEL: ExtendedDifficultyLevel = 5;
export const Y_MAX_DIFFICULTY_LEVEL = 5;
export const MAX_DIFFICULTY_LEVEL_BY_GAME: Partial<Record<GameId, ExtendedDifficultyLevel>> = {
  'atari-go': 6, quelhas: 6, faisca: 2, y: Y_MAX_DIFFICULTY_LEVEL,
};

export const getMaxDifficultyLevel = (gameId?: GameId): ExtendedDifficultyLevel =>
  (gameId && MAX_DIFFICULTY_LEVEL_BY_GAME[gameId]) || DEFAULT_MAX_DIFFICULTY_LEVEL;

export const clampDifficultyLevel = (level: number): DifficultyLevel =>
  Math.min(5, Math.max(1, Math.trunc(level))) as DifficultyLevel;

export const clampDifficultyLevelForGame = (level: number, gameId?: GameId): ExtendedDifficultyLevel =>
  Math.min(getMaxDifficultyLevel(gameId), Math.max(1, Math.trunc(level))) as ExtendedDifficultyLevel;

export const getDifficultyProfile = (level: number | ExtendedDifficultyLevel, gameId?: GameId): DifficultyProfile =>
  DIFFICULTY_PROFILES[clampDifficultyLevelForGame(level, gameId)];

export function withDifficultyOverrides(level: number | ExtendedDifficultyLevel, overrides: Partial<Omit<DifficultyProfile, 'level'>>): DifficultyProfile {
  const base = getDifficultyProfile(level);
  return { ...base, ...overrides, level: base.level };
}
