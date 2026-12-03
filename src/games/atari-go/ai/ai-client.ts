import { atariGoWorkerPath } from '../../../atari-go-worker-path';
import { getDifficultyProfile, type ExtendedDifficultyLevel } from '../../../ai-core/difficulty';
import type { DifficultyLevel } from '../../../ai-core/types';
import { calcularJogadasValidas } from '../logic';
import type { AtariGoState, Posicao } from '../types';
import type {
  AIComputeOverrides,
  AIDifficulty,
  AIMetrics,
  AIMoveOutcome,
  AIRequest,
  AIResponse,
} from './types';
import { DIFFICULTY_PRESETS, INITIAL_METRICS, packState } from './types';
import { chooseFallbackMoveIndex } from './fallback-engine';
import { isTsLevelProven } from './engine-proof';

export const SERVER_AI_BASE_URL = '/api/ai/atari-go';
export const SERVER_AI_TOTAL_TIMEOUT_MS = 2500;
/** Servidor (2,5 s) + fallback local N5 (2 s) + margem de UI. */
export const SERVER_AI_WITH_FALLBACK_TIMEOUT_MS = 5000;
const LOCAL_WORKER_READY_TIMEOUT_MS = 1000;
/** Nível que ativa o caminho servidor (rede neuronal, N6 «Mestre»). */
const SERVER_AI_LEVEL = 6;
/** Perfil usado no recuo local quando o servidor falha. */
const SERVER_FALLBACK_LEVEL: DifficultyLevel = 5;
const MAX_METADATA_LENGTH = 96;

interface ServerMoveStats {
  sims?: unknown;
  elapsedMs?: unknown;
  device?: unknown;
  deviceName?: unknown;
  modelHash?: unknown;
  rulesVersion?: unknown;
}

interface ServerMoveResponse {
  move?: unknown;
  value?: unknown;
  stats?: ServerMoveStats;
}

interface ServerMoveResult {
  move: number;
  sims?: number;
  elapsedMs?: number;
  device?: string;
  deviceName?: string;
  modelHash?: string;
  totalMs: number;
}

export interface AIClientOptions {
  onReady?: () => void;
  onMetricsUpdate?: (m: AIMetrics) => void;
  /** Base do serviço de inferência (default: proxy `/api/ai/atari-go`). */
  serverBaseUrl?: string;
  /** Timeout total do caminho servidor (um único POST /move, sem health por lance). */
  serverTimeoutMs?: number;
  /** Injeção de fetch para testes. */
  serverFetch?: typeof fetch;
  /** Força o caminho inline (sem worker) — usado em testes e scripts. */
  disableWorker?: boolean;
}

export function idxToPos(idx: number): Posicao {
  return { linha: Math.floor(idx / 9), coluna: idx % 9 };
}

function metadataString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_METADATA_LENGTH
    ? value
    : undefined;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** Nível pedido: o explícito, ou o do preset legado quando o chamador só passa `difficulty`. */
function resolveRequestedLevel(
  difficulty: AIDifficulty,
  level: AIComputeOverrides['level'],
): ExtendedDifficultyLevel {
  return level ?? DIFFICULTY_PRESETS[difficulty].level;
}

function legalMovesOf(state: AtariGoState): Posicao[] {
  // Um estado terminal nunca produz coordenadas de lance.
  if (state.estado !== 'a-jogar') return [];
  return state.jogadasValidas.length > 0
    ? state.jogadasValidas
    : calcularJogadasValidas(state.tabuleiro, state.jogadorAtual, state.rulesVersion);
}

function isLegalIndex(state: AtariGoState, index: number): boolean {
  return legalMovesOf(state).some((p) => p.linha * 9 + p.coluna === index);
}

interface PendingRequest {
  resolve: (outcome: AIMoveOutcome | null) => void;
  reject: (error: Error) => void;
  state: AtariGoState;
  level: DifficultyLevel;
  runFallback: () => AIMoveOutcome | null;
}

export class AtariGoAIClient {
  private worker: Worker | null = null;
  private isReady = false;
  private readonly readinessWaiters = new Set<() => void>();
  private nextId = 1;
  private pending = new Map<number, PendingRequest>();
  private currentMetrics: AIMetrics = { ...INITIAL_METRICS };
  private options: AIClientOptions;
  private serverAbortController: AbortController | null = null;
  private operationGeneration = 0;

  constructor(options: AIClientOptions = {}) {
    this.options = options;
    this.initWorker();
  }

  private initWorker(): void {
    if (this.options.disableWorker) {
      this.worker = null;
      this.isReady = true;
      this.options.onReady?.();
      return;
    }
    this.spawnWorker();
  }

  private spawnWorker(): void {
    try {
      let worker: Worker;
      // Produção: bundle imutável em `dist/ai/atari-go/<revisão>/` (o build substitui o marcador).
      try {
        worker = new Worker(new URL(atariGoWorkerPath, import.meta.url), { type: 'module' });
      } catch {
        // Dev (`bun --hot src/index.ts`): carrega o worker diretamente da fonte.
        worker = new Worker(new URL('./atari-go.worker.ts', import.meta.url), { type: 'module' });
      }
      this.worker = worker;
      worker.onmessage = (event: MessageEvent<AIResponse>) => {
        if (this.worker === worker) this.onMessage(event.data);
      };
      worker.onerror = () => {
        if (this.worker === worker) this.fallbackToNoWorker('worker-error');
      };
      this.isReady = false; // passa a true no 'ready' do worker
    } catch {
      this.worker = null;
      this.isReady = true; // a UI avança com o fallback TS
      this.options.onReady?.();
    }
  }

  private fallbackToNoWorker(reason: string): void {
    if (!this.worker) return;
    try {
      this.worker.terminate();
    } catch {
      // ignore
    }
    this.worker = null;
    const pending = [...this.pending.values()];
    this.pending.clear();
    const wasReady = this.isReady;
    this.isReady = true;
    this.finishReadinessWaits();
    if (!wasReady) this.options.onReady?.();
    if (pending.length === 0) this.publish({ ...INITIAL_METRICS });
    for (const request of pending) request.resolve(request.runFallback());
    console.warn?.('[AtariGoAI] Falling back (no worker):', reason);
  }

  private publish(metrics: AIMetrics): void {
    this.currentMetrics = metrics;
    this.options.onMetricsUpdate?.(metrics);
  }

  private tsOutcome(move: number, level: DifficultyLevel): AIMoveOutcome {
    return {
      move,
      engine: 'ts-fallback',
      effectiveLevel: level,
      assisted: !isTsLevelProven(level),
    };
  }

  private onMessage(msg: AIResponse): void {
    if (msg.type === 'ready') {
      this.isReady = true;
      this.finishReadinessWaits();
      this.options.onReady?.();
      return;
    }

    const request = this.pending.get(msg.id);
    if (!request) return; // resposta tardia de um pedido já cancelado

    if (msg.type === 'result') {
      this.pending.delete(msg.id);
      if (msg.move === null) {
        // Sem lance legal (terminal / reserva esgotada): nunca inventar coordenadas.
        this.publish({ ...INITIAL_METRICS, lastTimeMs: msg.elapsedMs });
        request.resolve(null);
        return;
      }
      if (!isLegalIndex(request.state, msg.move)) {
        // Jogada ilegal do motor: trata como falha e responde a política TS (assistida).
        request.resolve(request.runFallback());
        return;
      }
      const level = msg.level ?? request.level;
      const outcome: AIMoveOutcome = msg.usedWasm
        ? { move: msg.move, engine: 'rust-wasm', effectiveLevel: level, assisted: false }
        : this.tsOutcome(msg.move, level);
      this.publish({
        isThinking: false,
        lastTimeMs: msg.elapsedMs,
        usedWasm: msg.usedWasm,
        lastEngine: outcome.engine,
        lastStats: msg.stats,
        effectiveLevel: outcome.effectiveLevel,
        assisted: outcome.assisted,
      });
      request.resolve(outcome);
      return;
    }

    if (msg.type === 'error') {
      this.pending.delete(msg.id);
      request.resolve(request.runFallback());
    }
  }

  /**
   * Caminho servidor (N6): um único POST /move dentro do timeout total — sem
   * health-check sequencial e sem `seed`. Devolve o lance validado como legal
   * mais os metadados reais da resposta, ou null em qualquer falha (timeout,
   * 503, 429, offline, resposta inválida, versão de regras não confirmada ou
   * jogada ilegal).
   */
  private async tryServerMove(
    state: AtariGoState,
    overrides: AIComputeOverrides,
    signal: AbortSignal,
    generation: number,
  ): Promise<ServerMoveResult | null> {
    const fetchFn = this.options.serverFetch ?? globalThis.fetch?.bind(globalThis);
    if (!fetchFn) return null;
    const base = this.options.serverBaseUrl ?? SERVER_AI_BASE_URL;
    const totalTimeoutMs = this.options.serverTimeoutMs ?? SERVER_AI_TOTAL_TIMEOUT_MS;
    const started = Date.now();
    try {
      const packed = packState(state);
      const budgetMs = Math.max(
        100,
        Math.min(
          typeof overrides.timeBudgetMs === 'number' && Number.isFinite(overrides.timeBudgetMs)
            ? Math.trunc(overrides.timeBudgetMs)
            : getDifficultyProfile(SERVER_AI_LEVEL, 'atari-go').timeBudgetMs,
          totalTimeoutMs - 200,
        ),
      );
      const response = await fetchFn(`${base}/move`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          board: Array.from(packed.board),
          toPlay: packed.toPlay === 0 ? 1 : 2,
          lastMove: state.ultimaJogada
            ? state.ultimaJogada.linha * 9 + state.ultimaJogada.coluna
            : null,
          timeBudgetMs: budgetMs,
          // `seed` é deliberadamente omitido: acrescentaria ruído ausente no jogo real.
          // `rulesVersion` omitido = regras legadas de torneio.
          ...(state.rulesVersion === undefined ? {} : { rulesVersion: state.rulesVersion }),
        }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(totalTimeoutMs)]),
      });
      if (signal.aborted || generation !== this.operationGeneration || !response.ok) return null;

      const data = (await response.json()) as ServerMoveResponse;
      if (signal.aborted || generation !== this.operationGeneration) return null;
      const move = data?.move;
      if (typeof move !== 'number' || !Number.isInteger(move) || move < 0 || move > 80) {
        return null;
      }
      const stats = data.stats;
      const device = metadataString(stats?.device);
      const deviceName = metadataString(stats?.deviceName);
      const modelHash = metadataString(stats?.modelHash);
      if (state.rulesVersion !== undefined && (
        stats?.rulesVersion !== state.rulesVersion || !device || !deviceName ||
        !modelHash || !/^(?:sha256:)?[0-9a-f]{64}$/i.test(modelHash)
      )) {
        return null;
      }
      if (!isLegalIndex(state, move)) return null;
      if (signal.aborted || generation !== this.operationGeneration) return null;

      return {
        move,
        sims: finiteNumber(stats?.sims),
        elapsedMs: finiteNumber(stats?.elapsedMs),
        device,
        deviceName,
        modelHash,
        totalMs: Date.now() - started,
      };
    } catch {
      return null;
    }
  }

  /** Lance com identificação do motor e do nível efetivamente enfrentado. */
  async getMove(
    state: AtariGoState,
    difficulty: AIDifficulty = 'hard',
    overrides: AIComputeOverrides = {},
  ): Promise<AIMoveOutcome | null> {
    // Estado terminal / sem colocação legal: nunca produz coordenadas nem toca no servidor.
    if (legalMovesOf(state).length === 0) {
      this.cancel();
      return null;
    }

    const requested = resolveRequestedLevel(difficulty, overrides.level);
    const generation = ++this.operationGeneration;
    this.finishReadinessWaits();
    this.serverAbortController?.abort();
    this.serverAbortController = null;
    this.publish({ ...this.currentMetrics, isThinking: true });

    let localLevel: DifficultyLevel;
    let localOverrides: AIComputeOverrides = overrides;

    if (requested === SERVER_AI_LEVEL) {
      const controller = new AbortController();
      this.serverAbortController = controller;
      const server = await this.tryServerMove(state, overrides, controller.signal, generation);
      if (this.serverAbortController === controller) this.serverAbortController = null;
      if (server !== null) {
        this.publish({
          isThinking: false,
          lastTimeMs: server.totalMs,
          usedWasm: false,
          lastEngine: 'server-nn',
          lastStats: { nodes: server.sims, elapsedMs: server.elapsedMs },
          effectiveLevel: SERVER_AI_LEVEL,
          assisted: false,
          device: server.device,
          deviceName: server.deviceName,
          modelHash: server.modelHash,
        });
        return {
          move: server.move,
          engine: 'server-nn',
          effectiveLevel: SERVER_AI_LEVEL,
          assisted: false,
          device: server.device,
          deviceName: server.deviceName,
          modelHash: server.modelHash,
        };
      }
      if (controller.signal.aborted || generation !== this.operationGeneration) {
        throw new DOMException('cancelled', 'AbortError');
      }
      // Recuo identificado: perfil N5 local (o nível efetivo passa a 5).
      localLevel = SERVER_FALLBACK_LEVEL;
      localOverrides = {
        ...overrides,
        level: SERVER_FALLBACK_LEVEL,
        timeBudgetMs: getDifficultyProfile(SERVER_FALLBACK_LEVEL).timeBudgetMs,
      };
    } else {
      localLevel = requested;
    }

    return this.computeLocal(state, localLevel, localOverrides);
  }

  private computeLocal(
    state: AtariGoState,
    level: DifficultyLevel,
    overrides: AIComputeOverrides,
  ): Promise<AIMoveOutcome | null> {
    const timeBudgetMs =
      typeof overrides.timeBudgetMs === 'number' && Number.isFinite(overrides.timeBudgetMs)
        ? Math.max(1, Math.trunc(overrides.timeBudgetMs))
        : getDifficultyProfile(level, 'atari-go').timeBudgetMs;
    const runFallback = (): AIMoveOutcome | null => {
      const started = performance.now();
      const move = chooseFallbackMoveIndex(state, {
        level,
        seed: overrides.seed,
        timeBudgetMs,
      });
      if (move === null || !isLegalIndex(state, move)) {
        this.publish({ ...INITIAL_METRICS });
        return null;
      }
      const outcome = this.tsOutcome(move, level);
      this.publish({
        ...INITIAL_METRICS,
        lastTimeMs: performance.now() - started,
        lastEngine: 'ts-fallback',
        effectiveLevel: level,
        assisted: outcome.assisted,
      });
      return outcome;
    };

    if (!this.worker) return Promise.resolve(runFallback());

    const id = this.nextId++;
    const seed =
      typeof overrides.seed === 'number' && Number.isFinite(overrides.seed)
        ? Math.trunc(overrides.seed) >>> 0
        : ((Date.now() >>> 0) + id) >>> 0;
    const req: AIRequest = {
      type: 'choose',
      id,
      state: packState(state),
      difficulty: 'hard',
      timeBudgetMs,
      seed,
      coreLevel: level,
    };

    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, state, level, runFallback });
      this.worker!.postMessage(req);
    });
  }

  async getBestMove(
    state: AtariGoState,
    difficulty: AIDifficulty = 'hard',
    overrides: AIComputeOverrides = {},
  ): Promise<number | null> {
    try {
      const outcome = await this.getMove(state, difficulty, overrides);
      return outcome === null ? null : outcome.move;
    } catch (error) {
      if (overrides.level === SERVER_AI_LEVEL && error instanceof DOMException && error.name === 'AbortError') {
        return null;
      }
      throw error;
    }
  }

  /** O relógio de pesquisa local só começa depois da prontidão ou do recuo para TS. */
  async waitForLocalReady(): Promise<void> {
    const worker = this.worker;
    if (!worker || this.isReady) return;
    const generation = this.operationGeneration;
    await new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        this.readinessWaiters.delete(finish);
        resolve();
      };
      const timer = setTimeout(() => {
        if (generation === this.operationGeneration && this.worker === worker && !this.isReady) {
          this.fallbackToNoWorker('worker-startup-timeout');
        }
        finish();
      }, LOCAL_WORKER_READY_TIMEOUT_MS);
      this.readinessWaiters.add(finish);
    });
    if (generation !== this.operationGeneration) throw new DOMException('cancelled', 'AbortError');
  }

  private finishReadinessWaits(): void {
    for (const finish of this.readinessWaiters) finish();
  }

  private cancelAll(respawnWorker: boolean): void {
    this.operationGeneration += 1;
    this.finishReadinessWaits();
    this.serverAbortController?.abort();
    this.serverAbortController = null;
    const hadPending = this.pending.size > 0;
    for (const [id, p] of this.pending) {
      this.pending.delete(id);
      p.reject(new DOMException('cancelled', 'AbortError'));
    }
    this.currentMetrics = { ...INITIAL_METRICS };
    this.options.onMetricsUpdate?.(this.currentMetrics);
    // A pesquisa WASM é síncrona e não se interrompe por mensagem: um lance
    // cancelado reinicia o worker para que o próximo jogo não fique atrás dele.
    if (hadPending && this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // ignore
      }
      this.worker = null;
      if (respawnWorker) this.spawnWorker();
    }
  }

  cancel(): void {
    this.cancelAll(true);
  }

  terminate(): void {
    this.cancelAll(false);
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
}
