import { computeBestMove, cancelSearch } from './engine';
import { emptyStats } from './search-stats';
import type { WorkerMessage, WorkerResponse } from './types';

function post(message: WorkerResponse): void {
  self.postMessage(message);
}

self.onmessage = ({ data }: MessageEvent<WorkerMessage>) => {
  if (data.type === 'cancel') {
    cancelSearch();
    return;
  }
  if (data.type !== 'compute_move') return;
  const { state, difficulty, requestId, timeLimitMs } = data;
  try {
    const result = computeBestMove(state, difficulty, { timeLimit: timeLimitMs });
    post({ type: 'move_result', requestId, ...result });
  } catch (error) {
    console.error('AI worker error:', error);
    post({ type: 'move_result', requestId, move: null, stats: emptyStats() });
  }
};

post({ type: 'ready' });
