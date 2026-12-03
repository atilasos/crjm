import type { DifficultyLevel } from '../../../ai-core/types';
import { chooseFallbackMoveIndexFromPacked } from './fallback-engine';
import type { AIRequest, AIResponse } from './types';
import { DIFFICULTY_PRESETS } from './types';
import { PEDRAS_POR_COR, REGRAS_CRJM_2027 } from '../types';

/** Superfície mínima do módulo WASM (`wasm-bindgen`) usada pelo worker. */
export interface AtariGoWasmEngine {
  init(seed: number): void;
  set_position(board: Uint8Array, toPlay: number): void;
  best_move(timeMs: number, level: number): number;
  stats?: () => unknown;
  /** 1 = crjm-2027, 0 = legado. Ausente em binários WASM anteriores à regra versionada. */
  set_rules_version?: (version: number) => void;
}

export interface WorkerCoreDeps {
  loadWasm: () => Promise<AtariGoWasmEngine>;
  post: (message: AIResponse) => void;
  now?: () => number;
}

type ChooseRequest = Extract<AIRequest, { type: 'choose' }>;

function legacyLevel(difficulty: ChooseRequest['difficulty']): DifficultyLevel {
  return DIFFICULTY_PRESETS[difficulty].level;
}

/** Nível real 1..5; só cai no preset legado quando o chamador não indica nível. */
export function resolveWorkerLevel(req: ChooseRequest): DifficultyLevel {
  const level = req.coreLevel;
  if (typeof level === 'number' && Number.isInteger(level) && level >= 1 && level <= 5) {
    return level as DifficultyLevel;
  }
  return legacyLevel(req.difficulty);
}

function reserveSpent(req: ChooseRequest): boolean {
  if (req.state.rulesVersion !== REGRAS_CRJM_2027) return false;
  const own = req.state.toPlay === 0 ? 1 : 2;
  let count = 0;
  for (const cell of req.state.board) if (cell === own) count += 1;
  return count >= PEDRAS_POR_COR;
}

export function createWorkerCore(deps: WorkerCoreDeps) {
  const now = deps.now ?? (() => performance.now());
  let wasm: AtariGoWasmEngine | null = null;
  let initDone = false;

  const ready = (async () => {
    try {
      wasm = await deps.loadWasm();
      wasm.init((Date.now() >>> 0) as number);
    } catch {
      wasm = null;
    } finally {
      initDone = true;
      deps.post({ type: 'ready', usedWasm: wasm !== null });
    }
  })();

  async function handleChoose(req: ChooseRequest): Promise<void> {
    if (!initDone) await ready;

    const level = resolveWorkerLevel(req);
    const preset = DIFFICULTY_PRESETS[req.difficulty];
    const timeBudgetMs =
      typeof req.timeBudgetMs === 'number' && Number.isFinite(req.timeBudgetMs)
        ? Math.max(1, Math.trunc(req.timeBudgetMs))
        : preset.timeMs;
    const start = now();
    const newRules = req.state.rulesVersion === REGRAS_CRJM_2027;

    // Sem reserva (crjm-2027) não há lance: nunca devolver coordenadas.
    if (reserveSpent(req)) {
      deps.post({ type: 'result', id: req.id, move: null, elapsedMs: now() - start, usedWasm: false, level });
      return;
    }

    try {
      // Um WASM sem `set_rules_version` não conhece a regra nova: não responde por ela.
      const wasmServes =
        wasm !== null && (!newRules || typeof wasm.set_rules_version === 'function');
      if (wasm !== null && wasmServes) {
        try {
          const engine = wasm;
          engine.init(req.seed ?? ((Date.now() >>> 0) as number));
          engine.set_rules_version?.(newRules ? 1 : 0);
          engine.set_position(req.state.board, req.state.toPlay);
          const mv = engine.best_move(timeBudgetMs, level);
          deps.post({
            type: 'result',
            id: req.id,
            move: mv >= 0 ? mv : null,
            elapsedMs: now() - start,
            usedWasm: true,
            level,
            stats: engine.stats?.() as AIResponseStats,
          });
          return;
        } catch {
          // WASM falhou a meio: responde a política TS, identificada como não-WASM.
        }
      }
      const mv = chooseFallbackMoveIndexFromPacked(req.state, {
        level,
        seed: req.seed,
        timeBudgetMs,
      });
      deps.post({
        type: 'result',
        id: req.id,
        move: mv,
        elapsedMs: now() - start,
        usedWasm: false,
        level,
      });
    } catch (e) {
      deps.post({
        type: 'error',
        id: req.id,
        message: e instanceof Error ? e.message : String(e),
      });
    }
  }

  return {
    ready,
    handle(req: AIRequest): Promise<void> {
      if (req.type !== 'choose') return Promise.resolve();
      return handleChoose(req);
    },
  };
}

type AIResponseStats = Extract<AIResponse, { type: 'result' }>['stats'];
