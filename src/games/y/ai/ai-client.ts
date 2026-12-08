import type { AIRequestV1, AIResponseV1 } from '../../../ai-core/types';
import { requestDedicatedWorkerMove } from '../../../ai-core/worker-client';
import type { YState, YMove } from '../types';

export function requestYMove(request: AIRequestV1<YState, YMove>, signal: AbortSignal): Promise<AIResponseV1<YMove>> {
  // Atualizar a versão na query ao alterar o worker.
  return requestDedicatedWorkerMove('./ai/y/y.worker.js?v=n5-final-20261202', 'Y', request, signal);
}
