import type { AIRequestV1, AIResponseV1, AIWorkerResponseMessage } from './types';

/**
 * One worker per request (Y, Faísca). Aborting terminates the running search, not
 * just a queued cancel message that a synchronous search cannot process.
 */
export function requestDedicatedWorkerMove<S, M>(
  workerPath: string,
  label: string,
  request: AIRequestV1<S, M>,
  signal: AbortSignal,
): Promise<AIResponseV1<M>> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
    const worker = new Worker(new URL(workerPath, document.baseURI), { type: 'module' });
    const cleanup = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); worker.terminate(); };
    const fail = (error: Error) => { cleanup(); reject(error); };
    const abort = () => fail(new DOMException('Aborted', 'AbortError'));
    const timer = setTimeout(() => fail(new Error(`${label} worker timeout`)), 5000);
    signal.addEventListener('abort', abort, { once: true });
    worker.onerror = () => fail(new Error(`${label} worker unavailable`));
    worker.onmessage = (event: MessageEvent<AIWorkerResponseMessage<M>>) => {
      const message = event.data;
      if (message.type === 'error' && message.requestId === request.requestId) fail(new Error(message.message));
      if (message.type === 'result' && message.payload.requestId === request.requestId) {
        cleanup(); resolve(message.payload);
      }
    };
    try { worker.postMessage({ type: 'compute', payload: request }); }
    catch (error) { fail(error instanceof Error ? error : new Error(`${label} worker unavailable`)); }
  });
}

export interface WorkerAIMetrics {
  isThinking: boolean;
  lastTimeMs: number;
  usedWasm: boolean;
  lastExplain?: string;
}

export interface WorkerAIClientOptions<Metrics extends WorkerAIMetrics = WorkerAIMetrics> {
  onReady?: () => void;
  onMetricsUpdate?: (m: Metrics) => void;
}

interface PendingRequest<Out> {
  resolve: (out: Out | null) => void;
  reject: (e: Error) => void;
  runFallback: () => Out | null;
}

const FALLBACK_EXPLAIN = 'Fallback estratégico local';

/**
 * Long-lived WASM worker with an id-correlated request map and a local fallback engine.
 * If the worker fails, every pending request is answered by its own fallback.
 */
export abstract class FallbackWorkerClient<Out, Metrics extends WorkerAIMetrics = WorkerAIMetrics> {
  protected worker: Worker | null = null;
  protected nextId = 1;
  private isReady = false;
  private readonly pending = new Map<number, PendingRequest<Out>>();
  private currentMetrics: Metrics;

  protected constructor(
    private readonly config: {
      label: string;
      initialMetrics: Metrics;
      createWorker: () => Worker;
      /** Produto keeps waiting for 'ready' after a fallback; Nex reports ready at once. */
      readyOnFallback: boolean;
      readResult: (message: unknown) => Out | null;
    },
    protected readonly options: WorkerAIClientOptions<Metrics> = {},
  ) {
    this.currentMetrics = { ...config.initialMetrics };
    try {
      this.worker = config.createWorker();
      this.worker.onmessage = (event: MessageEvent) => this.onMessage(event.data);
      this.worker.onerror = () => this.fallbackToNoWorker('worker-error');
    } catch {
      this.worker = null;
      this.isReady = true;
      this.options.onReady?.();
    }
  }

  private setMetrics(metrics: Metrics): void {
    this.currentMetrics = metrics;
    this.options.onMetricsUpdate?.(metrics);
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
    for (const request of pending) request.resolve(request.runFallback());
    this.setMetrics({ ...this.config.initialMetrics, lastExplain: FALLBACK_EXPLAIN });
    console.warn?.(`[${this.config.label}] Falling back (no worker):`, reason);
    if (this.config.readyOnFallback) {
      this.isReady = true;
      this.options.onReady?.();
    }
  }

  private onMessage(msg: { type: string; id?: number; elapsedMs?: number; usedWasm?: boolean; explain?: string; message?: string }): void {
    if (msg.type === 'ready') {
      this.isReady = true;
      this.options.onReady?.();
      return;
    }
    const p = msg.id === undefined ? undefined : this.pending.get(msg.id);
    if (!p || msg.id === undefined) return;
    if (msg.type === 'result') {
      this.pending.delete(msg.id);
      this.setMetrics({
        ...this.currentMetrics,
        isThinking: false,
        lastTimeMs: msg.elapsedMs ?? 0,
        usedWasm: Boolean(msg.usedWasm),
        lastExplain: msg.explain,
      });
      p.resolve(this.config.readResult(msg));
    } else if (msg.type === 'error') {
      this.pending.delete(msg.id);
      this.setMetrics({ ...this.config.initialMetrics });
      p.reject(new Error(msg.message));
    }
  }

  /** Sends `request` (built with the allocated id) or, without a worker, answers locally. */
  protected dispatch(
    buildRequest: (id: number) => unknown,
    runFallback: () => Out | null,
    accept: (out: Out | null) => Out | null = (out) => out,
  ): Promise<Out | null> {
    this.setMetrics({ ...this.currentMetrics, isThinking: true });
    if (!this.worker) {
      const out = runFallback();
      this.setMetrics({ ...this.config.initialMetrics, lastExplain: FALLBACK_EXPLAIN });
      return Promise.resolve(out);
    }
    const id = this.nextId++;
    const request = buildRequest(id);
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: (out) => resolve(accept(out)), reject, runFallback });
      this.worker!.postMessage(request);
    });
  }

  cancel(): void {
    for (const [id, p] of this.pending) {
      this.pending.delete(id);
      p.reject(new Error('cancelled'));
    }
    this.setMetrics({ ...this.config.initialMetrics });
  }

  terminate(): void {
    this.cancel();
    this.worker?.terminate();
    this.worker = null;
    this.isReady = false;
  }

  get ready(): boolean {
    return this.isReady;
  }

  get metrics(): Metrics {
    return this.currentMetrics;
  }
}
