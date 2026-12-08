import { serveChooseWorker } from '../../atari-go/ai/choose-worker';
import { chooseFallbackPackedMove } from './fallback-engine';
import { DIFFICULTY_PRESETS, type AIRequest, type AIDifficulty, type ProdutoPackedMove } from './types';

const LEVEL: Record<AIDifficulty, number> = { easy: 0, medium: 1, hard: 2, 'very-hard': 3, max: 4 };

serveChooseWorker(
  'ProdutoAI',
  async () => {
    const wasm = await import('./wasm/pkg/produto_ai.js');
    await wasm.default({ module_or_path: new URL('./wasm/pkg/produto_ai_bg.wasm', import.meta.url) });
    wasm.init_ai(Date.now() >>> 0);
    return wasm;
  },
  'move',
  (req: Extract<AIRequest, { type: 'choose' }>) => DIFFICULTY_PRESETS[req.difficulty].timeMs,
  (wasm, { seed, state, difficulty }, timeMs) => {
    const { candidateK, endgameEmptyN } = DIFFICULTY_PRESETS[difficulty];
    const move = (wasm.choose_move(state, {
      difficulty: LEVEL[difficulty], timeMs, candidateK, endgameEmptyN, seed: seed ?? (Date.now() >>> 0),
    }) as ProdutoPackedMove) ?? null;
    return { move, explain: wasm.explain_last?.() };
  },
  (req, timeMs) => chooseFallbackPackedMove(req.state, req.difficulty, req.seed ?? (Date.now() >>> 0), timeMs),
  'Sem jogada estratégica disponível',
);
