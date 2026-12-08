import { createGameWorker, searchBudget, WorkerRequests } from '../../atari-go/ai/worker-channel';
import type { AIError, AIRequest, AIReady, AIResponse, AIDifficulty, AIMetrics } from './types';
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
  private currentMetrics: AIMetrics = { ...INITIAL_METRICS };
  private readonly pending = new WorkerRequests<AIResponse, Domino | null>();

  constructor(private readonly options: AIClientOptions = {}) {
    try {
      const worker = createGameWorker(
        new URL('./ai/dominorio/dominorio.worker.js', import.meta.url),
        new URL('./dominorio.worker.ts', import.meta.url),
      );
      this.worker = worker;
      worker.onmessage = ({ data }: MessageEvent<AIResponse | AIError | AIReady>) => this.onMessage(data);
      worker.onerror = () => this.fallbackToInline('worker-error');
    } catch {
      this.isReady = true;
      options.onReady?.();
    }
  }

  private publish(metrics: AIMetrics): void {
    this.currentMetrics = metrics;
    this.options.onMetricsUpdate?.(metrics);
  }

  private fallbackToInline(reason: unknown): void {
    if (this.worker) {
      try { this.worker.terminate(); } catch { /* The worker may already be stopped. */ }
      this.worker = null;
      this.isReady = true;
      console.warn?.('[DominorioAI] Falling back to inline engine:', reason);
      this.pending.fallback();
    }
    this.options.onReady?.();
  }

  private onMessage(message: AIResponse | AIError | AIReady): void {
    if (message.type === 'ready') {
      this.isReady = true;
      this.publish({ ...this.currentMetrics, usedWasm: message.usedWasm });
      this.options.onReady?.();
    } else if (message.type === 'result') {
      this.pending.receive(message.id, message);
    } else if (message.type === 'error') {
      this.pending.reject(message.id, new Error(message.message), () => this.publish({ ...INITIAL_METRICS }));
    }
  }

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

    this.publish({ ...this.currentMetrics, isThinking: true });
    const read = (result: AIResponse) => {
      this.updateMetrics(result);
      return result.bestMove < 0 ? null : bitboard.anchorToDomino(result.bestMove, side);
    };
    const quick = quickMove(0, occupiedLow, occupiedHigh, side, plyCount, difficulty, random);
    if (quick) return read(quick);

    const preset = DIFFICULTY_PRESETS[difficulty];
    const timeBudgetMs = searchBudget(overrides.timeBudgetMs, preset.timeBudgetMs);
    const runInline = () => read(searchTS(0, occupiedLow, occupiedHigh, side, { ...preset, timeBudgetMs }, random));
    const worker = this.worker;
    if (!worker) return runInline();
    return this.pending.send(
      id => worker.postMessage({
        type: 'search', id, occupiedLow, occupiedHigh, sideToMove: side,
        difficulty, timeBudgetMs, plyCount, seed: overrides.seed,
      } satisfies AIRequest),
      read,
      runInline,
      error => this.fallbackToInline(error),
    );
  }

  private updateMetrics(response: AIResponse): void {
    this.publish({
      isThinking: false, lastDepth: response.depthReached, lastNodes: response.nodesSearched,
      lastTimeMs: response.elapsedMs, lastTTHitRate: response.ttHitRate, lastScore: response.score,
      fromBook: response.fromBook, usedWasm: response.usedWasm,
    });
  }

  cancel(): void {
    this.publish({ ...INITIAL_METRICS });
  }

  /** Stops the worker; pending searches are dropped. */
  terminate(): void {
    this.pending.clear();
    this.worker?.terminate();
    this.worker = null;
    this.isReady = false;
  }
  
  get ready(): boolean {
    return this.isReady;
  }
  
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
  return clientInstance ??= new DominorioAIClient(options);
}

export function resetDominorioAIClient(): void {
  clientInstance?.terminate();
  clientInstance = null;
}
