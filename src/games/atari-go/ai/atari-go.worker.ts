import type { AIRequest, AIResponse } from './types';
import { createWorkerCore, type AtariGoWasmEngine } from './worker-core';

function post(msg: AIResponse) {
  self.postMessage(msg);
}

const core = createWorkerCore({
  post,
  loadWasm: async () => {
    const wasmModule = await import('./wasm/pkg/atari_go_ai.js');
    const wasmUrl = new URL('./wasm/pkg/atari_go_ai_bg.wasm', import.meta.url);
    await wasmModule.default({ module_or_path: wasmUrl });
    console.log('[AtariGoAI] WASM engine initialized');
    return wasmModule as unknown as AtariGoWasmEngine;
  },
});

core.ready.catch((e) => {
  console.error('[AtariGoAI] init failed:', e);
});

self.onmessage = (event: MessageEvent<AIRequest>) => {
  void core.handle(event.data);
};
