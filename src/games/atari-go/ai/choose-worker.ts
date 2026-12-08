import { searchBudget } from './worker-channel';

type Request = { type: string; id: number; timeBudgetMs?: number };
type Result = { elapsedMs: number; usedWasm: boolean; explain?: string };

export function serveChooseWorker<Req extends Request, Wasm, MoveKey extends string, Move>(
  label: string,
  initialize: () => Promise<Wasm>,
  key: MoveKey,
  defaultBudget: (req: Req) => number,
  wasmMove: (wasm: Wasm, req: Req, timeMs: number) => { move: Move | null; explain?: string },
  fallbackMove: (req: Req, timeMs: number) => Move | null,
  noMove: string,
): void {
  const wasmReady = initialize().then(
    (wasm) => {
      console.log(`[${label}] WASM engine initialized`);
      return wasm;
    },
    (error) => {
      console.warn(`[${label}] WASM not available, using fallback:`, error);
      return null;
    },
  );
  void wasmReady.then((wasm) => self.postMessage({ type: 'ready', usedWasm: wasm !== null }));
  self.onmessage = async ({ data: req }: MessageEvent<Req>) => {
    if (req.type !== 'choose') return;
    const wasm = await wasmReady;
    const timeMs = searchBudget(req.timeBudgetMs, defaultBudget(req));
    const start = performance.now();
    try {
      const move = wasm ? wasmMove(wasm, req, timeMs) : { move: fallbackMove(req, timeMs) };
      const stats: Result = {
        elapsedMs: performance.now() - start,
        usedWasm: wasm !== null,
        explain: wasm ? move.explain : move.move ? 'Fallback estratégico TypeScript' : noMove,
      };
      self.postMessage({ type: 'result', id: req.id, [key]: move.move, ...stats });
    } catch (error) {
      self.postMessage({ type: 'error', id: req.id, message: error instanceof Error ? error.message : String(error) });
    }
  };
}
