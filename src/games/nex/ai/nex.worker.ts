import { serveChooseWorker } from '../../atari-go/ai/choose-worker';
import { chooseFallbackActionFromPacked } from './fallback-engine';
import { DIFFICULTY_PRESETS, type AIRequest, type NexAiAction } from './types';

serveChooseWorker(
  'NexAI',
  async () => {
    const wasm = await import('./wasm/pkg/nex_ai.js');
    await wasm.default({ module_or_path: new URL('./wasm/pkg/nex_ai_bg.wasm', import.meta.url) });
    return wasm;
  },
  'action',
  (req: AIRequest) => DIFFICULTY_PRESETS[req.difficulty].timeMs,
  (wasm, { seed, state, difficulty }, timeMs) => ({
    move: (wasm.choose_move(
      state.board, state.toPlay, state.flags, timeMs, DIFFICULTY_PRESETS[difficulty].level,
      seed ?? (Date.now() >>> 0),
    ) as NexAiAction) ?? null,
  }),
  (req, timeBudgetMs) => chooseFallbackActionFromPacked(req.state, req.difficulty, { timeBudgetMs, seed: req.seed }),
  'Sem ação estratégica disponível',
);
