import { clampDifficultyLevel, type ExtendedDifficultyLevel } from '../../../ai-core/difficulty';
import { calcularJogadasValidas, jogadaComputador } from '../logic';
import type { AtariGoState } from '../types';
import { chooseFallbackMoveIndex } from './fallback-engine';
import { isTsLevelProven } from './engine-proof';
import type { AIDifficulty, AIEngine, AIMoveOutcome } from './types';
import { withTimeout } from '../../../utils/withTimeout';

/** Orçamento máximo do recuo TS síncrono na thread principal. */
const LOCAL_FALLBACK_BUDGET_MS = 150;

export type AiMovePath =
  | 'engine'
  | 'fallback-null'
  | 'fallback-timeout'
  | 'fallback-error'
  | 'fallback-illegal';

export interface AiMoveDecision {
  move: number;
  path: AiMovePath;
  engine: AIEngine;
  effectiveLevel: ExtendedDifficultyLevel;
  /** TS sem prova: partida sem crédito por nível. */
  assisted: boolean;
  device?: string;
  deviceName?: string;
  modelHash?: string;
}

export interface AiMoveClient {
  waitForLocalReady?(): Promise<void>;
  getMove(
    state: AtariGoState,
    difficulty: AIDifficulty,
    overrides?: { timeBudgetMs?: number; level?: ExtendedDifficultyLevel; seed?: number },
  ): Promise<AIMoveOutcome | null>;
  cancel(): void;
}

export interface DecideAiMoveInput {
  client: AiMoveClient | null;
  state: AtariGoState;
  difficulty: AIDifficulty;
  level: ExtendedDifficultyLevel;
  timeBudgetMs: number;
  maxWaitMs: number;
  /** Devolve true quando o lance já não interessa (novo jogo, desmontagem). */
  isCancelled?: () => boolean;
}

function legalIndexSet(state: AtariGoState): Set<number> {
  if (state.estado !== 'a-jogar') return new Set();
  const legal = state.jogadasValidas.length > 0
    ? state.jogadasValidas
    : calcularJogadasValidas(state.tabuleiro, state.jogadorAtual, state.rulesVersion);
  return new Set(legal.map((p) => p.linha * 9 + p.coluna));
}

/**
 * Escolhe o lance do computador. Em qualquer falha do motor (null, timeout,
 * erro, jogada ilegal) responde a política TS local do nível pedido e
 * identifica-a como assistida — nunca como um nível creditável.
 * Devolve `null` quando não existe lance (estado terminal / reserva esgotada).
 */
export async function decideAiMove(input: DecideAiMoveInput): Promise<AiMoveDecision | null> {
  const { client, state, difficulty, level, timeBudgetMs, maxWaitMs, isCancelled } = input;
  const legal = legalIndexSet(state);
  if (legal.size === 0 || isCancelled?.()) return null;

  let failure: Exclude<AiMovePath, 'engine'> = 'fallback-null';
  if (client) {
    try {
      if (level !== 6) await client.waitForLocalReady?.();
      if (isCancelled?.()) return null;
      const outcome = await withTimeout(
        client.getMove(state, difficulty, { timeBudgetMs, level }),
        maxWaitMs,
        () => client.cancel(),
      );
      if (isCancelled?.()) return null;
      if (outcome !== null) {
        if (legal.has(outcome.move)) {
          return {
            move: outcome.move,
            path: 'engine',
            engine: outcome.engine,
            effectiveLevel: outcome.effectiveLevel,
            assisted: outcome.assisted,
            device: outcome.device,
            deviceName: outcome.deviceName,
            modelHash: outcome.modelHash,
          };
        }
        failure = 'fallback-illegal';
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return null;
      failure = error instanceof Error && error.name === 'TimeoutError'
        ? 'fallback-timeout'
        : 'fallback-error';
    }
  }
  if (isCancelled?.()) return null;
  return localFallback(state, level, timeBudgetMs, failure, legal);
}

function localFallback(
  state: AtariGoState,
  level: ExtendedDifficultyLevel,
  timeBudgetMs: number,
  path: Exclude<AiMovePath, 'engine'>,
  legal: Set<number>,
): AiMoveDecision | null {
  // O recuo TS cobre o perfil local; o N6 (rede) recua para o N5.
  const tsLevel = clampDifficultyLevel(level);
  let move = chooseFallbackMoveIndex(state, {
    level: tsLevel,
    timeBudgetMs: Math.min(timeBudgetMs, LOCAL_FALLBACK_BUDGET_MS),
  });
  if (move === null || !legal.has(move)) {
    // Último recurso: heurística legada (continua assistida).
    const next = jogadaComputador(state);
    move = next.ultimaJogada ? next.ultimaJogada.linha * 9 + next.ultimaJogada.coluna : null;
  }
  if (move === null || !legal.has(move)) move = [...legal][0] ?? null;
  if (move === null) return null;
  return {
    move,
    path,
    engine: 'ts-fallback',
    effectiveLevel: tsLevel,
    assisted: !isTsLevelProven(tsLevel),
  };
}
