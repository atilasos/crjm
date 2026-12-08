import { createGameWorker, searchBudget, WorkerRequests } from '../../atari-go/ai/worker-channel';
import { emptyStats } from './search-stats';
import { getDifficultyProfile } from '../../../ai-core/difficulty';
import type { GatosCaesState, Posicao } from '../types';
import { computeBestMove } from './engine';
import type { SearchStats, WorkerMessage, WorkerResponse } from './types';

export interface AIComputeOverrides {
  timeLimitMs?: number;
}

interface WorkerLike {
  onmessage: ((event: MessageEvent<WorkerResponse>) => void) | null;
  onerror: Worker['onerror'];
  postMessage(message: WorkerMessage): void;
  terminate(): void;
}

type ComputeInline = typeof computeBestMove;

export interface GatosCaesAIClientOptions {
  workerFactory?: () => WorkerLike | null;
  computeInline?: ComputeInline;
}

interface AIResult {
  move: Posicao | null;
  stats: SearchStats;
}

function createBrowserWorker(): WorkerLike | null {
  try {
    return createGameWorker(
      new URL('./ai/gatos-caes/gatos-caes.worker.js?v=perf-20261208', import.meta.url),
      new URL('./gatos-caes.worker.ts', import.meta.url),
    );
  } catch {
    return null;
  }
}

export class GatosCaesAIClient {
  private worker: WorkerLike | null;
  private readonly computeInline: ComputeInline;
  private readonly pending = new WorkerRequests<Extract<WorkerResponse, { type: 'move_result' }>, AIResult>();
  private ready: boolean;

  constructor(options: GatosCaesAIClientOptions = {}) {
    this.computeInline = options.computeInline ?? computeBestMove;
    this.worker = options.workerFactory ? options.workerFactory() : createBrowserWorker();
    this.ready = this.worker === null;

    if (this.worker) {
      this.worker.onmessage = (event) => this.handleMessage(event.data);
      this.worker.onerror = () => this.fallbackPendingInline();
    }
  }

  init(): Promise<void> {
    return Promise.resolve();
  }

  async computeMove(
    state: GatosCaesState,
    difficulty = 3,
    overrides: AIComputeOverrides = {},
  ): Promise<AIResult> {
    const timeLimitMs = searchBudget(overrides.timeLimitMs, getDifficultyProfile(difficulty).timeBudgetMs);
    const fallback = () => {
      const result = this.computeInline(state, difficulty, { timeLimit: timeLimitMs });
      return { ...result, stats: { ...result.stats, runtime: 'inline' as const } };
    };
    const worker = this.worker;
    if (!worker) return fallback();
    return this.pending.send(
      (requestId) => worker.postMessage({ type: 'compute_move', state, difficulty, requestId, timeLimitMs }),
      ({ move, stats }) => ({ move, stats: { ...stats, runtime: 'worker' } }),
      fallback,
      () => this.fallbackPendingInline(),
      () => ({ move: null, stats: emptyStats('worker') }),
    );
  }

  cancel(): void {
    this.worker?.postMessage({ type: 'cancel' });
    this.pending.cancel(new Error('cancelled'));
  }

  terminate(): void {
    this.cancel();
    this.worker?.terminate();
    this.worker = null;
    this.ready = false;
  }

  get isReady(): boolean {
    return this.ready;
  }

  private handleMessage(message: WorkerResponse): void {
    if (message.type === 'ready') {
      this.ready = true;
      return;
    }

    this.pending.receive(message.requestId, message);
  }

  private fallbackPendingInline(): void {
    try {
      this.worker?.terminate();
    } catch {
      // A worker that already failed may also reject termination.
    }
    this.worker = null;
    this.ready = true;

    this.pending.fallback();
  }
}

let sharedClient: GatosCaesAIClient | null = null;

function getSharedClient(): GatosCaesAIClient {
  sharedClient ??= new GatosCaesAIClient();
  return sharedClient;
}

export function initAI(): Promise<void> {
  return getSharedClient().init();
}

export function computeMove(
  state: GatosCaesState,
  difficulty = 3,
  overrides: AIComputeOverrides = {},
): Promise<AIResult> {
  return getSharedClient().computeMove(state, difficulty, overrides);
}

export function cancelComputation(): void {
  sharedClient?.cancel();
}

export function terminateAI(): void {
  sharedClient?.terminate();
  sharedClient = null;
}

export function isAIReady(): boolean {
  return sharedClient?.isReady ?? false;
}
