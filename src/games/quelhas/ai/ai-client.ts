import { createGameWorker, searchBudget, WorkerRequests } from '../../atari-go/ai/worker-channel';
import type { QuelhasState, Segmento } from '../types';
import type { AIRequest, AIResponse, AIDifficulty, AIMetrics } from './types';
import { DIFFICULTY_PRESETS, INITIAL_METRICS } from './types';
import { calcularJogadasValidas, getOrientacaoJogador } from '../logic';
import { searchBestMove, trySolveEndgameMove } from './engine';

export const QUELHAS_SERVER_AI_BASE_URL = '/api/ai/quelhas';
export const QUELHAS_SERVER_AI_TOTAL_TIMEOUT_MS = 2500;
/** Espera máxima do N6 incluindo fallback local (servidor + N5). */
export const QUELHAS_SERVER_AI_WITH_FALLBACK_TIMEOUT_MS = 5000;
const SERVER_AI_HEALTH_TIMEOUT_MS = 600;
const BOARD_SIZE = 10;

function actionToSegmento(action: number, orientacao: 'vertical' | 'horizontal'): Segmento {
  const start = Math.floor(action / 9);
  return {
    inicio: { linha: Math.floor(start / BOARD_SIZE), coluna: start % BOARD_SIZE },
    comprimento: (action % 9) + 2,
    orientacao,
  };
}

function sameSegmento(a: Segmento, b: Segmento): boolean {
  return (
    a.inicio.linha === b.inicio.linha &&
    a.inicio.coluna === b.inicio.coluna &&
    a.comprimento === b.comprimento &&
    a.orientacao === b.orientacao
  );
}

export interface QuelhasWorkerPort {
  onmessage: ((event: MessageEvent<AIResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(request: AIRequest): void;
  terminate(): void;
}

export interface AIClientOptions {
  workerFactory?: () => QuelhasWorkerPort;
  onReady?: () => void;
  onMetricsUpdate?: (m: AIMetrics) => void;
  serverBaseUrl?: string;
  serverTimeoutMs?: number;
  serverFetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}

export interface AIRequestOverrides {
  timeBudgetMs?: number;
}

export class QuelhasAIClient {
  private worker: QuelhasWorkerPort | null = null;
  private isReady = false;
  private readonly pending = new WorkerRequests<Extract<AIResponse, { type: 'result' }>, Segmento | null>();
  private currentMetrics: AIMetrics = { ...INITIAL_METRICS };
  private options: AIClientOptions;

  constructor(options: AIClientOptions = {}) {
    this.options = options;
    this.initWorker();
  }

  private initWorker(): void {
    try {
      this.worker = this.options.workerFactory?.() ?? createGameWorker(
        new URL('./ai/quelhas/quelhas.worker.js?v=perf-20261208', import.meta.url),
        new URL('./quelhas.worker.ts', import.meta.url),
      );
      this.worker.onmessage = (event: MessageEvent<AIResponse>) => this.onMessage(event.data);
      this.worker.onerror = () => this.fallbackToInline('worker-error');
      // Considerar pronto imediatamente: o worker sinaliza "ready" cedo e usa TS fallback se o WASM ainda estiver a carregar.
      this.isReady = true;
      this.options.onReady?.();
    } catch {
      // Fallback: sem worker (dev / ambiente limitado)
      this.worker = null;
      this.isReady = true;
      this.options.onReady?.();
    }
  }

  private fallbackToInline(reason: string): void {
    // Se já estamos em fallback, não repetir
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

    this.pending.fallback();
    console.warn?.('[QuelhasAI] Falling back to inline engine:', reason);
    this.options.onReady?.();
  }

  private onMessage(msg: AIResponse): void {
    if (msg.type === 'ready') {
      this.isReady = true;
      this.options.onReady?.();
      return;
    }

    if (msg.type === 'result') this.pending.receive(msg.id, msg);
    if (msg.type === 'error') this.pending.reject(msg.id, new Error(msg.message), () => this.publish({ ...INITIAL_METRICS }));
  }

  private publish(metrics: AIMetrics): void {
    this.currentMetrics = metrics;
    this.options.onMetricsUpdate?.(metrics);
  }

  private report(
    result: ReturnType<typeof searchBestMove>,
    lastEngine: AIMetrics['lastEngine'],
    lastUsedWasm: AIMetrics['lastUsedWasm'],
  ): Segmento | null {
    this.publish({
      isThinking: false, lastDepth: result.depthReached, lastNodes: result.nodesSearched,
      lastTimeMs: result.elapsedMs, lastTTHitRate: result.ttHitRate, lastScore: result.score,
      fromBook: result.fromBook, lastEngine, lastUsedWasm,
    });
    return result.bestMove;
  }

  async getBestMove(
    state: QuelhasState,
    difficulty: AIDifficulty = 'hard',
    overrides: AIRequestOverrides = {},
  ): Promise<Segmento | null> {
    const { tabuleiro, jogadorAtual } = state;
    const orientacaoIA = getOrientacaoJogador(state, jogadorAtual);
    const orientacaoAdv = getOrientacaoJogador(state, jogadorAtual === 'jogador1' ? 'jogador2' : 'jogador1');
    const preset = DIFFICULTY_PRESETS[difficulty];
    const timeBudgetMs = searchBudget(overrides.timeBudgetMs, preset.timeBudgetMs);
    const runInline = () => this.report(
      searchBestMove(tabuleiro, orientacaoIA, { ...preset, timeBudgetMs }), 'ts-fallback', false,
    );
    this.publish({ ...this.currentMetrics, isThinking: true });

    const worker = this.worker;
    if (!worker) return runInline();
    return this.pending.send(
      (id) => worker.postMessage({ type: 'search', id, tabuleiro, orientacaoIA, orientacaoAdv, timeBudgetMs, difficulty }),
      (msg) => this.report(msg, msg.engine, msg.usedWasm),
      runInline,
      () => this.fallbackToInline('worker-post-error'),
    );
  }

  private serverGeneration = 0;
  private serverController: AbortController | null = null;

  /**
   * Nível 6 «Mestre»: tenta a rede az-quelhas no servidor (health rápido +
   * POST /move, jogada validada como legal); em qualquer falha degrada em
   * silêncio para o N5 local (worker WASM/TS). `cancel()` invalida a geração.
   */
  async getBestMoveN6(state: QuelhasState, overrides: AIRequestOverrides = {}): Promise<Segmento | null> {
    const generation = ++this.serverGeneration;
    this.serverController?.abort();
    const started = performance.now();
    const solved = trySolveEndgameMove(state.tabuleiro, getOrientacaoJogador(state, state.jogadorAtual), 50);
    if (solved) {
      this.publish({ ...INITIAL_METRICS, lastEngine: 'exact-endgame', lastTimeMs: performance.now() - started });
      return solved;
    }
    const controller = new AbortController();
    this.serverController = controller;
    const serverMove = await this.tryServerMove(state, overrides, controller.signal, generation);
    if (generation !== this.serverGeneration) return null;
    if (serverMove) {
      this.publish({ ...this.currentMetrics, isThinking: false, lastEngine: 'server-nn', lastUsedWasm: false });
      return serverMove;
    }
    return this.getBestMove(state, 'master', overrides);
  }

  private async tryServerMove(
    state: QuelhasState,
    overrides: AIRequestOverrides,
    signal: AbortSignal,
    generation: number,
  ): Promise<Segmento | null> {
    const fetchFn = this.options.serverFetch ?? globalThis.fetch?.bind(globalThis);
    if (!fetchFn) return null;
    const base = this.options.serverBaseUrl ?? QUELHAS_SERVER_AI_BASE_URL;
    const totalTimeoutMs = this.options.serverTimeoutMs ?? QUELHAS_SERVER_AI_TOTAL_TIMEOUT_MS;
    const started = Date.now();
    try {
      const health = await fetchFn(`${base}/health`, {
        signal: AbortSignal.any([
          signal,
          AbortSignal.timeout(Math.min(SERVER_AI_HEALTH_TIMEOUT_MS, totalTimeoutMs)),
        ]),
      });
      if (signal.aborted || generation !== this.serverGeneration || !health.ok) return null;

      const remainingMs = totalTimeoutMs - (Date.now() - started);
      if (remainingMs <= 100) return null;

      const board = state.tabuleiro.flat().map((c) => (c === 'vazia' ? 0 : 1));
      const budgetMs = Math.max(
        100,
        Math.min(
          typeof overrides.timeBudgetMs === 'number' && Number.isFinite(overrides.timeBudgetMs)
            ? Math.trunc(overrides.timeBudgetMs)
            : 2000,
          remainingMs - 200,
        ),
      );
      const response = await fetchFn(`${base}/move`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          board,
          toPlay: getOrientacaoJogador(state, state.jogadorAtual) === 'vertical' ? 1 : 2,
          timeBudgetMs: budgetMs,
        }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(remainingMs)]),
      });
      if (signal.aborted || generation !== this.serverGeneration || !response.ok) return null;

      const data = (await response.json()) as { move?: number };
      if (signal.aborted || generation !== this.serverGeneration) return null;
      const action = data?.move;
      if (typeof action !== 'number' || !Number.isInteger(action) || action < 0 || action > 899) {
        return null;
      }
      const orientacao = getOrientacaoJogador(state, state.jogadorAtual);
      const move = actionToSegmento(action, orientacao);
      const legal = calcularJogadasValidas(state.tabuleiro, orientacao);
      return legal.some((m) => sameSegmento(m, move)) ? move : null;
    } catch {
      return null;
    }
  }

  cancel(): void {
    this.serverGeneration += 1;
    this.serverController?.abort();
    this.serverController = null;
    const restartWorker = this.pending.size > 0 && this.worker !== null;
    if (restartWorker) {
      this.worker?.terminate();
      this.worker = null;
    }
    this.pending.cancel(new Error('cancelled'));
    this.publish({ ...INITIAL_METRICS });
    if (restartWorker) this.initWorker();
  }

  terminate(): void {
    this.worker?.terminate();
    this.worker = null;
    this.cancel();
    this.isReady = false;
  }

  get ready(): boolean {
    return this.isReady;
  }

  get metrics(): AIMetrics {
    return this.currentMetrics;
  }
}
