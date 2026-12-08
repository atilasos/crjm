import type { AIRequestV1, AIResponseV1 } from '../../../ai-core/types';
import { requestDedicatedWorkerMove } from '../../../ai-core/worker-client';
import type { FaiscaState, Jogada } from '../types';

export function requestFaiscaMove(request: AIRequestV1<FaiscaState, Jogada>, signal: AbortSignal): Promise<AIResponseV1<Jogada>> {
  return requestDedicatedWorkerMove('./ai/faisca/faisca.worker.js', 'Faísca', request, signal);
}
