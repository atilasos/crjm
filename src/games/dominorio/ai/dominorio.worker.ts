/**
 * Dominório AI Web Worker
 *
 * Runs the AI engine off the UI thread: Rust/WASM when it loads, otherwise the shared
 * TypeScript search.
 */

import type { AIRequest, AIResponse, AIError, AIReady, Side, DifficultyParams } from './types';
import { DIFFICULTY_PRESETS } from './types';
import { createRandom, positionKey, quickMove, searchTS } from './search';

interface WasmEngine {
  search(
    occupied_low: number,
    occupied_high: number,
    side: number,
    time_budget_ms: number,
    max_depth: number,
    top_n: number,
    score_delta: number
  ): {
    best_move: number;
    depth_reached: number;
    nodes_searched: bigint;
    elapsed_ms: number;
    tt_hits: bigint;
    tt_probes: bigint;
    score: number;
  };
  clear_tt(): void;
}

interface WasmModule {
  default: (opts: { module_or_path: URL | string }) => Promise<unknown>;
  DominorioEngine: new(tt_size_bits: number) => WasmEngine;
}

let wasmEngine: WasmEngine | null = null;
let useWasm = false;
let initDone = false;

async function init(): Promise<void> {
  try {
    const wasmModule = (await import('./wasm/pkg/dominorio_ai.js')) as WasmModule;
    const wasmUrl = new URL('./wasm/pkg/dominorio_ai_bg.wasm', import.meta.url);
    await wasmModule.default({ module_or_path: wasmUrl });
    wasmEngine = new wasmModule.DominorioEngine(18); // 256K entries TT
    useWasm = true;
    console.log('[DominorioAI] WASM engine initialized');
  } catch (e) {
    console.warn('[DominorioAI] WASM not available, using TypeScript fallback:', e);
    useWasm = false;
  } finally {
    initDone = true;
  }

  const ready: AIReady = { type: 'ready', usedWasm: useWasm };
  self.postMessage(ready);
}

function searchWASM(engine: WasmEngine, id: number, low: number, high: number, side: Side, params: DifficultyParams): AIResponse {
  const startTime = performance.now();
  const result = engine.search(low, high, side, params.timeBudgetMs, params.maxDepth, params.topN, params.scoreDelta);
  const ttProbes = Number(result.tt_probes);
  return {
    type: 'result',
    id,
    bestMove: result.best_move,
    depthReached: result.depth_reached,
    nodesSearched: Number(result.nodes_searched),
    principalVariation: result.best_move >= 0 ? [result.best_move] : [],
    elapsedMs: performance.now() - startTime,
    ttHitRate: ttProbes > 0 ? Number(result.tt_hits) / ttProbes : 0,
    score: result.score,
    fromBook: false,
    usedWasm: true,
  };
}

function handleSearch(request: AIRequest): AIResponse {
  const { id, occupiedLow: low, occupiedHigh: high, sideToMove: side, plyCount, difficulty } = request;
  const random = createRandom(request.seed, positionKey(low, high, side, plyCount, difficulty));
  const quick = quickMove(id, low, high, side, plyCount, difficulty, random);
  if (quick) return quick;

  const preset = DIFFICULTY_PRESETS[difficulty];
  const params: DifficultyParams = { ...preset, timeBudgetMs: request.timeBudgetMs || preset.timeBudgetMs };
  return useWasm && wasmEngine
    ? searchWASM(wasmEngine, id, low, high, side, params)
    : searchTS(id, low, high, side, params, random);
}

self.onmessage = (event: MessageEvent<AIRequest>) => {
  void (async () => {
    if (!initDone) {
      await initPromise;
    }

    try {
      const request = event.data;
      if (request.type === 'search') {
        self.postMessage(handleSearch(request));
      }
    } catch (e) {
      const error: AIError = {
        type: 'error',
        id: event.data?.id,
        message: e instanceof Error ? e.message : String(e),
      };
      self.postMessage(error);
    }
  })();
};

const initPromise = init().catch(e => {
  console.error('[DominorioAI] Initialization failed:', e);
  // Still signal ready so fallback can work
  initDone = true;
  const ready: AIReady = { type: 'ready', usedWasm: false };
  self.postMessage(ready);
});
