import type { AtariGoRulesVersion, AtariGoState, Celula } from '../types';
import type { DifficultyLevel } from '../../../ai-core/types';
import type { ExtendedDifficultyLevel } from '../../../ai-core/difficulty';

export type AIDifficulty = 'easy' | 'medium' | 'hard' | 'very-hard';

export type AIEngine = 'rust-wasm' | 'ts-fallback' | 'server-nn';

export interface AtariGoPackedState {
  board: Uint8Array; // 81 cells: 0 empty, 1 black, 2 white
  toPlay: 0 | 1; // 0 = pretas (jogador1), 1 = brancas (jogador2)
  /** Ausente = regras legadas de torneio. */
  rulesVersion?: AtariGoRulesVersion;
}

export interface AISearchStats {
  nodes?: number;
  depth?: number;
  ttHits?: number;
  ttProbes?: number;
  cutoffs?: number;
  elapsedMs?: number;
}

/**
 * Nível efetivamente enfrentado no último lance (1..6). No N6 com recuo é 5;
 * a política TS sem prova de força/competência é `assisted` e não credita nível.
 */
export interface AIMetrics {
  isThinking: boolean;
  lastTimeMs: number;
  usedWasm: boolean;
  lastEngine?: AIEngine;
  lastStats?: AISearchStats;
  effectiveLevel?: ExtendedDifficultyLevel;
  assisted?: boolean;
  /** Metadados reais da resposta do servidor (stats.device / stats.deviceName / stats.modelHash). */
  device?: string;
  deviceName?: string;
  modelHash?: string;
}

/** Resultado identificado de um lance escolhido pelo cliente de IA. */
export interface AIMoveOutcome {
  move: number;
  engine: AIEngine;
  /** Nível realmente enfrentado: 1..5 local, 6 só quando respondeu a rede do servidor. */
  effectiveLevel: ExtendedDifficultyLevel;
  /** Política TS sem prova: partida registada sem crédito por nível. */
  assisted: boolean;
  device?: string;
  deviceName?: string;
  modelHash?: string;
}

export const INITIAL_METRICS: AIMetrics = {
  isThinking: false,
  lastTimeMs: 0,
  usedWasm: false,
};

export interface DifficultyPreset {
  timeMs: number;
  level: 1 | 2 | 3 | 4;
}

export interface AIComputeOverrides {
  timeBudgetMs?: number;
  seed?: number;
  level?: ExtendedDifficultyLevel;
}

export const DIFFICULTY_PRESETS: Record<AIDifficulty, DifficultyPreset> = {
  easy: { timeMs: 3000, level: 1 },
  medium: { timeMs: 6000, level: 2 },
  hard: { timeMs: 10000, level: 3 },
  'very-hard': { timeMs: 15000, level: 4 },
};

export type AIRequest =
  | {
      type: 'choose';
      id: number;
      state: AtariGoPackedState;
      difficulty: AIDifficulty;
      timeBudgetMs?: number;
      seed?: number;
      /** Nível real 1..5 enviado ao WASM / política TS. */
      coreLevel?: DifficultyLevel;
    }
  | { type: 'cancel'; id: number };

export type AIResponse =
  | { type: 'ready'; usedWasm: boolean }
  | {
      type: 'result';
      id: number;
      move: number | null; // 0..80
      elapsedMs: number;
      usedWasm: boolean;
      /** Nível 1..5 realmente usado pelo motor que respondeu. */
      level?: DifficultyLevel;
      stats?: AISearchStats;
    }
  | { type: 'error'; id: number; message: string };

export function packBoard(tabuleiro: Celula[][]): Uint8Array {
  const out = new Uint8Array(81);
  let k = 0;
  for (let linha = 0; linha < 9; linha++) {
    for (let coluna = 0; coluna < 9; coluna++) {
      const c = tabuleiro[linha]?.[coluna] ?? 'vazia';
      out[k++] = c === 'vazia' ? 0 : c === 'preta' ? 1 : 2;
    }
  }
  return out;
}

export function packState(state: AtariGoState): AtariGoPackedState {
  return {
    board: packBoard(state.tabuleiro),
    toPlay: state.jogadorAtual === 'jogador1' ? 0 : 1,
    ...(state.rulesVersion === undefined ? {} : { rulesVersion: state.rulesVersion }),
  };
}
