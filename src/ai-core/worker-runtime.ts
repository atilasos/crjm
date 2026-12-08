import type { AIRequestV1, AIResponseV1, AIWorkerRequestMessage, AIWorkerResponseMessage } from './types';

/** Worker side of `requestDedicatedWorkerMove`: answer each compute request once. */
export function serveDedicatedWorker<S, M>(compute: (request: AIRequestV1<S, M>) => AIResponseV1<M>, failure: string): void {
  self.onmessage = (event: MessageEvent<AIWorkerRequestMessage<S, M>>) => {
    if (event.data.type !== 'compute') return;
    const request = event.data.payload;
    let response: AIWorkerResponseMessage<M>;
    try {
      response = { type: 'result', payload: compute(request) };
    } catch {
      response = { type: 'error', requestId: request.requestId, message: failure, recoverable: true };
    }
    self.postMessage(response);
  };
}
