import { workerData } from 'node:worker_threads';

// A deterministic clock tests identical policies without comparing machine time.
Object.defineProperty(globalThis, 'performance', { value: { now: () => 0 } });
if (workerData.fallback) await import('../atari-go-tactical-evaluation/fallback-thread.mjs');
else await import('../atari-go-matches/worker-thread.mjs');
