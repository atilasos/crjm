/**
 * AI Client - Interface between UI and AI Worker
 *
 * Uses the Dominório worker when available so the adapter can activate the
 * Rust/WASM engine in production, while preserving the inline TypeScript
 * fallback for dev / restricted environments.
 */

import type { AIError, AIRequest, AIReady, AIResponse, AIDifficulty, AIMetrics, Side } from './types';
import { INITIAL_METRICS, DIFFICULTY_PRESETS } from './types';
import * as bitboard from './bitboard';
import type { DominorioState, Domino } from '../types';
import { createRandom, positionKey, quickMove, searchTS } from './search';

export interface AIClientOptions {
  onMetricsUpdate?: (metrics: AIMetrics) => void;
  onReady?: () => void;
}

export interface AIRuntimeInfo {
  engine: 'rust-wasm' | 'ts-fallback';
  usedWasm: boolean;
  fromBook: boolean;
}

export interface AIComputeOverrides {
  timeBudgetMs?: number;
  seed?: number;
  benchmarkMode?: boolean;
}

export class DominorioAIClient {
  private worker: Worker | null = null;
  private isReady = false;
  private nextId = 1;
  private options: AIClientOptions;
  private currentMetrics: AIMetrics = { ...INITIAL_METRICS };
  private pending = new Map<
    number,
    {
      side: Side;
      resolve: (move: Domino | null) => void;
      reject: (error: Error) => void;
      runInline: () => Domino | null;
    }
  >();
  
  constructor(options: AIClientOptions = {}) {
    this.options = options;
    this.initWorker();
  }

  private initWorker(): void {
    try {
      try {
        this.worker = new Worker(new URL('./ai/dominorio/dominorio.worker.js', import.meta.url), {
          type: 'module',
        });
      } catch {
        this.worker = new Worker(new URL('./dominorio.worker.ts', import.meta.url), {
          type: 'module',
        });
      }

      this.worker.onmessage = (event: MessageEvent<AIResponse | AIError | AIReady>) =>
        this.onMessage(event.data);
      this.worker.onerror = () => this.fallbackToInline('worker-error');
      this.isReady = false;
    } catch {
      this.worker = null;
      this.isReady = true;
      this.options.onReady?.();
    }
  }

  private fallbackToInline(reason: string): void {
    if (!this.worker) {
      this.isReady = true;
      this.options.onReady?.();
      return;
    }

    try {
      this.worker.terminate();
    } catch {
      // ignore
    }

    this.worker = null;
    this.isReady = true;
    console.warn?.('[DominorioAI] Falling back to inline engine:', reason);

    for (const [id, request] of this.pending) {
      this.pending.delete(id);
      try {
        request.resolve(request.runInline());
      } catch (error) {
        request.reject(error instanceof Error ? error : new Error(String(error)));
      }
    }

    this.options.onReady?.();
  }

  private onMessage(message: AIResponse | AIError | AIReady): void {
    if (message.type === 'ready') {
      this.isReady = true;
      this.currentMetrics = { ...this.currentMetrics, usedWasm: message.usedWasm };
      this.options.onMetricsUpdate?.(this.currentMetrics);
      this.options.onReady?.();
      return;
    }

    if (message.type === 'result') {
      const request = this.pending.get(message.id);
      if (!request) return;
      this.pending.delete(message.id);

      this.updateMetrics(message);
      request.resolve(
        message.bestMove >= 0 ? bitboard.anchorToDomino(message.bestMove, request.side) : null,
      );
      return;
    }

    if (message.type === 'error' && message.id !== undefined) {
      const request = this.pending.get(message.id);
      if (!request) return;
      this.pending.delete(message.id);
      this.currentMetrics = { ...INITIAL_METRICS };
      this.options.onMetricsUpdate?.(this.currentMetrics);
      request.reject(new Error(message.message));
    }
  }
  
  /**
   * Get the best move for the current position
   */
  async getBestMove(
    state: DominorioState,
    difficulty: AIDifficulty = 'medium',
    overrides: AIComputeOverrides = {},
  ): Promise<Domino | null> {
    // Convert board state to bitboard
    const [occupiedLow, occupiedHigh] = bitboard.boardToBitboard(state.tabuleiro);
    const side = bitboard.playerToSide(state.jogadorAtual);
    const plyCount = state.dominosColocados.length;
    
    const benchmarkMode =
      overrides.benchmarkMode === true ||
      (typeof overrides.seed === 'number' && Number.isFinite(overrides.seed));
    const random = createRandom(
      overrides.seed,
      positionKey(occupiedLow, occupiedHigh, side, plyCount, difficulty),
      benchmarkMode,
    );

    this.currentMetrics = { ...this.currentMetrics, isThinking: true };
    this.options.onMetricsUpdate?.(this.currentMetrics);

    const quick = quickMove(0, occupiedLow, occupiedHigh, side, plyCount, difficulty, random);
    if (quick) {
      this.updateMetrics(quick);
      return bitboard.anchorToDomino(quick.bestMove, side);
    }

    const params = DIFFICULTY_PRESETS[difficulty];
    const timeBudgetMs =
      typeof overrides.timeBudgetMs === 'number' && Number.isFinite(overrides.timeBudgetMs)
        ? Math.max(1, Math.trunc(overrides.timeBudgetMs))
        : params.timeBudgetMs;

    // Inline fallback (no worker): the shared TypeScript search, run synchronously.
    const runInline = (): Domino | null => {
      const response = searchTS(0, occupiedLow, occupiedHigh, side, { ...params, timeBudgetMs }, random);
      this.updateMetrics(response);
      return response.bestMove < 0 ? null : bitboard.anchorToDomino(response.bestMove, side);
    };

    if (!this.worker) return runInline();

    const request: AIRequest = {
      type: 'search',
      id: this.nextId++,
      occupiedLow,
      occupiedHigh,
      sideToMove: side,
      timeBudgetMs,
      difficulty,
      plyCount,
      seed: overrides.seed,
    };
    return await new Promise<Domino | null>((resolve, reject) => {
      this.pending.set(request.id, { side, resolve, reject, runInline });
      try {
        this.worker?.postMessage(request);
      } catch (error) {
        this.pending.delete(request.id);
        try {
          resolve(runInline());
        } catch (inlineError) {
          reject(inlineError instanceof Error ? inlineError : new Error(String(inlineError)));
        }
        this.fallbackToInline(error instanceof Error ? error.message : String(error));
      }
    });
  }

  /**
   * Update metrics from search result
   */
  private updateMetrics(response: AIResponse): void {
    this.currentMetrics = {
      isThinking: false,
      lastDepth: response.depthReached,
      lastNodes: response.nodesSearched,
      lastTimeMs: response.elapsedMs,
      lastTTHitRate: response.ttHitRate,
      lastScore: response.score,
      fromBook: response.fromBook,
      usedWasm: response.usedWasm,
    };
    this.options.onMetricsUpdate?.(this.currentMetrics);
  }
  
  /**
   * Cancel current search
   */
  cancel(): void {
    this.currentMetrics = { ...INITIAL_METRICS };
    this.options.onMetricsUpdate?.(this.currentMetrics);
  }
  
  /** Stops the worker; pending searches are dropped. */
  terminate(): void {
    this.pending.clear();
    this.worker?.terminate();
    this.worker = null;
    this.isReady = false;
  }
  
  /**
   * Check if ready
   */
  get ready(): boolean {
    return this.isReady;
  }
  
  /**
   * Get current metrics
   */
  get metrics(): AIMetrics {
    return this.currentMetrics;
  }

  get runtimeInfo(): AIRuntimeInfo {
    return {
      engine: this.currentMetrics.usedWasm ? 'rust-wasm' : 'ts-fallback',
      usedWasm: this.currentMetrics.usedWasm,
      fromBook: this.currentMetrics.fromBook,
    };
  }
}

/**
 * Create a singleton AI client instance
 */
let clientInstance: DominorioAIClient | null = null;

export function getDominorioAIClient(options?: AIClientOptions): DominorioAIClient {
  if (!clientInstance) {
    clientInstance = new DominorioAIClient(options);
  }
  return clientInstance;
}

export function resetDominorioAIClient(): void {
  if (clientInstance) {
    clientInstance.terminate();
    clientInstance = null;
  }
}
