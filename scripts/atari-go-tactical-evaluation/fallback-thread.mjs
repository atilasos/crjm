import { parentPort, workerData } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';
import { fileHash } from '../atari-go-matches/openings.mjs';

if (fileHash(workerData.path) !== workerData.sha256) throw new Error('Production worker changed after freezing');
globalThis.fetch = async () => { throw new Error('WASM unavailable for the fallback evaluation'); };
globalThis.self = globalThis;
globalThis.postMessage = (data) => parentPort.postMessage(data);
parentPort.on('message', (data) => globalThis.onmessage?.({ data }));
await import(pathToFileURL(workerData.path));
