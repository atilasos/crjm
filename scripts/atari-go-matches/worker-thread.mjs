import { readFile } from 'node:fs/promises';
import { parentPort, workerData } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';
import { sha256 } from './openings.mjs';

const fetchOriginal = globalThis.fetch;
globalThis.fetch = async (input, options) => {
  const url = new URL(input);
  if (url.protocol !== 'file:') return fetchOriginal(input, options);
  const bytes = await readFile(url);
  if (url.pathname.endsWith('.wasm')) {
    if (sha256(bytes) !== workerData.wasm) throw new Error('Production worker fetched a different WASM binary');
    parentPort.postMessage({ wasmVerified: true });
    return new Response(bytes, { headers: { 'Content-Type': 'application/wasm' } });
  }
  return new Response(bytes);
};
globalThis.self = globalThis;
globalThis.postMessage = (data) => parentPort.postMessage(data);
parentPort.on('message', (data) => globalThis.onmessage?.({ data }));
await import(pathToFileURL(workerData.path));
