import type { QuelhasEngine } from './wasm/pkg/quelhas_wasm.js';
import type { AIRequest, AIResponse } from './types';
import { DIFFICULTY_PRESETS } from './types';
import { applyDifficultySelection, boardToOcc, moveToSegmento, searchBestMove, trySolveEndgameMove } from './engine';

let wasmEngine: QuelhasEngine | null = null;

async function init(): Promise<void> {
  const wasmUrl = new URL('./wasm/pkg/quelhas_wasm_bg.wasm', import.meta.url);
  try {
    const wasm = await import('./wasm/pkg/quelhas_wasm.js');
    await wasm.default({ module_or_path: wasmUrl });
    wasmEngine = new wasm.QuelhasEngine(18);
    console.log('[QuelhasAI] WASM engine initialized');
  } catch (error) {
    console.warn('[QuelhasAI] WASM not available, using TypeScript fallback:', error);
    try {
      const response = await fetch(wasmUrl);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const magic = bytes.length >= 4 ? Array.from(bytes.subarray(0, 4), b => b.toString(16).padStart(2, '0')).join(' ') : '';
      console.warn('[QuelhasAI] WASM diagnostics:', {
        wasmUrl: wasmUrl.href, ok: response.ok, status: response.status,
        contentType: response.headers.get('content-type') ?? '', magic,
      });
    } catch (diagnosticError) {
      console.warn('[QuelhasAI] WASM diagnostics failed:', diagnosticError);
    }
  }
}

function search(request: AIRequest): AIResponse {
  const { id, tabuleiro, orientacaoIA: orientation, difficulty } = request;
  const preset = DIFFICULTY_PRESETS[difficulty];
  const budgetMs = request.timeBudgetMs ?? preset.timeBudgetMs;
  const start = performance.now();
  const elapsed = () => performance.now() - start;

  if (difficulty === 'hard' || difficulty === 'master') {
    const bestMove = trySolveEndgameMove(tabuleiro, orientation, Math.min(50, budgetMs * 0.1));
    if (bestMove) return {
      type: 'result', id, bestMove, depthReached: 0, nodesSearched: 0, elapsedMs: elapsed(),
      ttHitRate: 0, score: 0, fromBook: false, engine: 'exact-endgame', usedWasm: false,
    };
  }
  const timeBudgetMs = Math.max(1, budgetMs - elapsed());
  if (!wasmEngine) {
    const result = searchBestMove(tabuleiro, orientation, { ...preset, timeBudgetMs });
    return { type: 'result', id, ...result, elapsedMs: elapsed(), engine: 'ts-fallback', usedWasm: false };
  }

  const { low, high } = boardToOcc(tabuleiro);
  const u32 = (bits: bigint) => Number(bits & 0xffffffffn);
  const result = wasmEngine.search(
    u32(low), u32(low >> 32n), u32(high), u32(high >> 32n), orientation === 'vertical' ? 0 : 1,
    timeBudgetMs, preset.maxDepth, preset.topN, preset.scoreDelta,
  );
  const bestMove = applyDifficultySelection(tabuleiro, orientation,
    result.best_move >= 0 ? moveToSegmento(result.best_move) : null, preset.selectionQuantile);
  return {
    type: 'result', id, bestMove, depthReached: result.depth_reached, nodesSearched: Number(result.nodes_searched),
    elapsedMs: elapsed(), ttHitRate: result.tt_probes > 0n ? Number(result.tt_hits) / Number(result.tt_probes) : 0,
    score: result.score, fromBook: false, engine: 'rust-wasm', usedWasm: true,
  };
}

// The TypeScript engine can answer immediately while WASM loads.
self.postMessage({ type: 'ready' } satisfies AIResponse);
self.onmessage = ({ data }: MessageEvent<AIRequest>) => {
  if (data.type !== 'search') return;
  try {
    self.postMessage(search(data));
  } catch (error) {
    self.postMessage({
      type: 'error', id: data.id, message: error instanceof Error ? error.message : String(error),
    } satisfies AIResponse);
  }
};
void init();
