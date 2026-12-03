import { parentPort, workerData } from 'node:worker_threads';
import { makeWasm } from './engines.mjs';

const { identity, effectiveLevel, rulesVersion } = workerData;
const engine = await makeWasm(identity, effectiveLevel, rulesVersion);
parentPort.postMessage({ ready: true });
parentPort.on('message', ({ state, seed, budgetMs }) => {
  try {
    const started = performance.now();
    const result = engine.choose(state, seed, budgetMs);
    parentPort.postMessage({ ...result, directMs: performance.now() - started });
  } catch (error) {
    parentPort.postMessage({ error: String(error) });
  }
});
