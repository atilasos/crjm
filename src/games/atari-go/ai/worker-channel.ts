export function createGameWorker(bundle: URL, source: URL): Worker {
  try {
    return new Worker(bundle, { type: 'module' });
  } catch {
    return new Worker(source, { type: 'module' });
  }
}

export function searchBudget(override: number | undefined, defaultMs: number): number {
  return override !== undefined && Number.isFinite(override) ? Math.max(1, Math.trunc(override)) : defaultMs;
}

type Pending<Reply> = {
  receive: (reply: Reply) => void;
  reject: (error: unknown) => void;
  fallback: () => void;
  cancel: (error: Error) => void;
};

/** Correlates replies and settles each request exactly once, including worker failure. */
export class WorkerRequests<Reply, Move> {
  private id = 0;
  private readonly pending = new Map<number, Pending<Reply>>();

  get size(): number {
    return this.pending.size;
  }

  send(
    post: (id: number) => void,
    receive: (reply: Reply) => Move,
    fallback: () => Move,
    onFailure: (error: unknown) => void,
    onCancel?: () => Move,
  ): Promise<Move> {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const settle = (getMove: () => Move) => {
        try {
          resolve(getMove());
        } catch (error) {
          reject(error);
        }
      };
      this.pending.set(id, {
        receive: (reply) => settle(() => receive(reply)),
        reject,
        fallback: () => settle(fallback),
        cancel: (error) => onCancel ? settle(onCancel) : reject(error),
      });
      try {
        post(id);
      } catch (error) {
        onFailure(error);
      }
    });
  }

  receive(id: number | undefined, reply: Reply): void {
    this.take(id)?.receive(reply);
  }

  reject(id: number | undefined, error: Error, beforeReject: () => void): void {
    const request = this.take(id);
    if (!request) return;
    try {
      beforeReject();
    } finally {
      request.reject(error);
    }
  }

  fallback(): void {
    for (const request of this.drain()) request.fallback();
  }

  cancel(error: Error): void {
    for (const request of this.drain()) request.cancel(error);
  }

  clear(): void {
    this.pending.clear();
  }

  private take(id: number | undefined) {
    if (id === undefined) return;
    const request = this.pending.get(id);
    this.pending.delete(id);
    return request;
  }

  private drain() {
    const requests = [...this.pending.values()];
    this.pending.clear();
    return requests;
  }
}
