import type { ProdutoState, Posicao } from '../types';
import { gerarPosicoesValidas, posToKey } from '../types';
import { FallbackWorkerClient, type WorkerAIClientOptions } from '../../../ai-core/worker-client';
import type { AIRequest, AIDifficulty, AIMetrics, ProdutoPackedMove } from './types';
import { buildIndexMaps, packState, INITIAL_METRICS } from './types';
import { chooseFallbackMoveFromState, packMove } from './fallback-engine';

export type AIClientOptions = WorkerAIClientOptions<AIMetrics>;

export interface DecodedMove {
  pos1: Posicao;
  cor1: 'preta' | 'branca';
  pos2: Posicao | null;
  cor2: 'preta' | 'branca' | null;
}

const INDEX_MAPS = buildIndexMaps(gerarPosicoesValidas, posToKey);

export function decodeMove(move: ProdutoPackedMove, idxToPos: Posicao[]): DecodedMove | null {
  const pos1 = idxToPos[move.posA];
  if (!pos1) return null;
  const cor1 = move.colorA === 0 ? 'preta' : 'branca';

  if (move.posB < 0) {
    return { pos1, cor1, pos2: null, cor2: null };
  }

  const pos2 = idxToPos[move.posB];
  if (!pos2) return null;
  const cor2 = move.colorB === 0 ? 'preta' : 'branca';
  return { pos1, cor1, pos2, cor2 };
}

export class ProdutoAIClient extends FallbackWorkerClient<ProdutoPackedMove, AIMetrics> {
  constructor(options: AIClientOptions = {}) {
    super({
      label: 'ProdutoAI',
      initialMetrics: INITIAL_METRICS,
      readyOnFallback: false,
      readResult: (msg) => (msg as { move: ProdutoPackedMove | null }).move,
      createWorker: () => {
        // Production (GitHub Pages build): worker bundle lives under `dist/ai/...`
        try {
          return new Worker(new URL('./ai/produto/produto.worker.js', import.meta.url), { type: 'module' });
        } catch {
          // Dev (`bun --hot src/index.ts`): load worker directly from source.
          return new Worker(new URL('./produto.worker.ts', import.meta.url), { type: 'module' });
        }
      },
    }, options);
  }

  getBestMove(
    state: ProdutoState,
    difficulty: AIDifficulty = 'hard',
    options: { timeBudgetMs?: number; seed?: number } = {},
  ): Promise<ProdutoPackedMove | null> {
    const requestSeed = options.seed ?? (((Date.now() >>> 0) + this.nextId) >>> 0);
    const fallback = () => {
      const move = chooseFallbackMoveFromState(state, difficulty, requestSeed, options.timeBudgetMs);
      return move ? packMove(move) : null;
    };
    return this.dispatch(
      (id): AIRequest => ({
        type: 'choose',
        id,
        state: packState(state, INDEX_MAPS.keyToIdx),
        difficulty,
        timeBudgetMs: options.timeBudgetMs,
        seed: requestSeed,
      }),
      fallback,
    );
  }

  get idxToPos(): Posicao[] {
    return INDEX_MAPS.idxToPos;
  }
}
