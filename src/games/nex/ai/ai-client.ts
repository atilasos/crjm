import type { NexState } from '../types';
import { FallbackWorkerClient, type WorkerAIClientOptions } from '../../../ai-core/worker-client';
import type { AIDifficulty, AIRequest, AIMetrics, NexAiAction } from './types';
import { INITIAL_METRICS, isValidAiAction, packState } from './types';
import { chooseFallbackActionFromState } from './fallback-engine';

export type AIClientOptions = WorkerAIClientOptions<AIMetrics>;

export class NexAIClient extends FallbackWorkerClient<NexAiAction, AIMetrics> {
  constructor(options: AIClientOptions = {}) {
    super({
      label: 'NexAI',
      initialMetrics: INITIAL_METRICS,
      readyOnFallback: true,
      readResult: (msg) => (msg as { action: NexAiAction | null }).action,
      createWorker: () => {
        try {
          return new Worker(new URL('./ai/nex/nex.worker.js', import.meta.url), { type: 'module' });
        } catch {
          return new Worker(new URL('./nex.worker.ts', import.meta.url), { type: 'module' });
        }
      },
    }, options);
  }

  getBestAction(
    state: NexState,
    difficulty: AIDifficulty,
    options: { timeBudgetMs?: number; seed?: number } = {},
  ): Promise<NexAiAction | null> {
    return this.dispatch(
      (id): AIRequest => ({
        type: 'choose',
        id,
        state: packState(state),
        difficulty,
        timeBudgetMs: options.timeBudgetMs,
        seed: options.seed ?? (((Date.now() >>> 0) + id) >>> 0),
      }),
      () => chooseFallbackActionFromState(state, difficulty, options),
      (action) => (isValidAiAction(state, action) ? action : null),
    );
  }
}
