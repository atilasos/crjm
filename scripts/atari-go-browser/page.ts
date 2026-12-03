import { AtariGoAIClient, idxToPos, SERVER_AI_WITH_FALLBACK_TIMEOUT_MS } from '../../src/games/atari-go/ai/ai-client';
import { decideAiMove } from '../../src/games/atari-go/ai/play-move';
import { packState, type AIRequest, type AIResponse } from '../../src/games/atari-go/ai/types';
import { colocarPedra, criarEstadoInicial } from '../../src/games/atari-go/logic';
import { REGRAS_CRJM_2027 } from '../../src/games/atari-go/types';
import { getDifficultyProfile } from '../../src/ai-core/difficulty';
import type { DifficultyLevel } from '../../src/ai-core/types';
import { withTimeout } from '../../src/utils/withTimeout';

interface Opening {
  family: string;
  moves: number[];
  seed: number;
  legal: number[];
}

function gameState(opening: Opening) {
  return opening.moves.reduce((state, index) => colocarPedra(state, idxToPos(index)),
    criarEstadoInicial('vs-computador', REGRAS_CRJM_2027));
}

function waitFor<T extends AIResponse>(worker: Worker, accepts: (data: AIResponse) => data is T,
  timeout: number, send?: AIRequest) {
  return new Promise<T>((resolve, reject) => {
    const clean = () => {
      clearTimeout(timer);
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
    };
    const onMessage = ({ data }: MessageEvent<AIResponse>) => {
      if (!accepts(data)) return;
      clean();
      resolve(data);
    };
    const onError = (error: ErrorEvent) => { clean(); reject(new Error(error.message || 'Worker error')); };
    const timer = setTimeout(() => { clean(); reject(new Error('Worker timeout')); }, timeout);
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    if (send) worker.postMessage(send);
  });
}

let worker: Worker | undefined;
let id = 0;
async function startWorker(path: string) {
  worker?.terminate();
  const start = performance.now();
  worker = new Worker(path, { type: 'module' });
  const reply = await waitFor(worker, (r): r is Extract<AIResponse, { type: 'ready' }> => r.type === 'ready', 10_000);
  return { elapsedMs: performance.now() - start, ...reply };
}

async function sample(opening: Opening, level: DifficultyLevel) {
  if (!worker) throw new Error('Start the test worker first');
  const state = gameState(opening);
  const productionLegal = state.jogadasValidas.map(({ linha, coluna }) => linha * 9 + coluna);
  if (state.estado !== 'a-jogar' || productionLegal.length !== opening.legal.length ||
      productionLegal.some((move) => !opening.legal.includes(move))) {
    throw new Error('The production and independent referees disagree on ' + opening.family);
  }
  const timeBudgetMs = getDifficultyProfile(level, 'atari-go').timeBudgetMs;
  const deadlineMs = timeBudgetMs + 250;
  const request: AIRequest = {
    type: 'choose', id: ++id, state: packState(state), difficulty: 'hard',
    coreLevel: level, timeBudgetMs, seed: opening.seed,
  };
  const identity = { family: opening.family, level, seed: opening.seed,
    position: Array.from(request.state.board).join(''), toPlay: request.state.toPlay, timeBudgetMs, deadlineMs };
  const start = performance.now();
  try {
    const reply = await waitFor(worker, (r): r is Exclude<AIResponse, { type: 'ready' }> =>
      r.type !== 'ready' && r.id === request.id, deadlineMs, request);
    const roundTripMs = performance.now() - start;
    if (reply.type === 'error') return { ...identity, failure: reply.message, roundTripMs };
    const legal = reply.move !== null && opening.legal.includes(reply.move);
    return { ...identity, roundTripMs, legal, actualLevel: reply.level ?? null, usedWasm: reply.usedWasm,
      move: reply.move, workerElapsedMs: reply.elapsedMs, nodes: reply.stats?.nodes ?? null,
      searchDepth: reply.stats?.depth ?? null, directWasmMs: reply.stats?.elapsedMs ?? null };
  } catch (error) {
    worker.terminate();
    worker = undefined;
    return { ...identity, failure: String(error), roundTripMs: performance.now() - start };
  }
}

async function measure(path: string, openings: Opening[], level: DifficultyLevel) {
  const rows = [];
  for (const opening of openings) {
    if (!worker) {
      const ready = await startWorker(path);
      if (!ready.usedWasm) throw new Error('Replacement worker failed to load WASM');
    }
    rows.push(await sample(opening, level));
  }
  return rows;
}

async function fixedWork(openings: Opening[], repetitions: number, level: DifficultyLevel = 5) {
  if (!worker) throw new Error('Start the test worker first');
  const active = worker;
  const budgetMs = 12_000;
  const cases = openings.map((opening) => ({ ...opening, state: packState(gameState(opening)) }));
  const jobs = Array.from({ length: repetitions }, () => cases).flat().map((opening) => ({
    opening, request: {
      type: 'choose', id: ++id, difficulty: 'hard', timeBudgetMs: budgetMs, coreLevel: level,
      state: opening.state, seed: opening.seed,
    } satisfies AIRequest,
  }));
  const indices = new Map(jobs.map(({ request }, index) => [request.id, index]));
  return new Promise<{
    elapsedMs: number;
    results: { move: number | null; nodes: number | null; depth: number | null; elapsedMs: number }[];
  }>((resolve, reject) => {
    const results: { move: number | null; nodes: number | null; depth: number | null; elapsedMs: number }[] = [];
    function clean() {
      clearTimeout(timer);
      active.removeEventListener('message', onMessage);
      active.removeEventListener('error', onError);
    }
    function fail(message: string) { clean(); reject(new Error(message)); }
    function onError(error: ErrorEvent) { fail(error.message || 'Calibration worker failed'); }
    function onMessage({ data }: MessageEvent<AIResponse>) {
      if (data.type === 'ready') return;
      const index = indices.get(data.id);
      if (index === undefined) return;
      const opening = jobs[index]?.opening;
      if (index !== results.length || data.type !== 'result' || data.level !== level || !data.usedWasm ||
          data.move === null || !opening?.legal.includes(data.move) || !Number.isFinite(data.elapsedMs) ||
          data.elapsedMs >= budgetMs - 250) {
        fail('Invalid calibration reply for ' + opening?.family);
        return;
      }
      results.push({ move: data.move, nodes: data.stats?.nodes ?? null, depth: data.stats?.depth ?? null,
        elapsedMs: data.elapsedMs });
      if (results.length === jobs.length) {
        const elapsedMs = performance.now() - start;
        clean();
        resolve({ elapsedMs, results });
      }
    }
    const timer = setTimeout(() => fail('Calibration queue timed out'), 120_000);
    active.addEventListener('message', onMessage);
    active.addEventListener('error', onError);
    const start = performance.now();
    // Keep the worker busy across cgroup periods even for sub-millisecond jobs.
    for (const { request } of jobs) active.postMessage(request);
  });
}

type Fault = 'no-wasm' | 'runtime-trap' | 'timeout' | 'remote-503';
async function fault(opening: Opening, kind: Fault, workerUrl: string) {
  const NativeWorker = globalThis.Worker;
  let workerCount = 0;
  let client: AtariGoAIClient | undefined;
  const injections: string[] = [];
  let markReady = () => {};
  const ready = new Promise<void>((resolve) => { markReady = resolve; });
  globalThis.Worker = class extends NativeWorker {
    constructor(url: string | URL, options?: WorkerOptions) {
      const replace = kind !== 'remote-503' && workerCount === 0;
      super(replace ? workerUrl : url, options);
      workerCount += 1;
      this.addEventListener('message', ({ data }) => {
        if (typeof data?.probe === 'string') injections.push(data.probe);
      });
    }
  };
  try {
    client = new AtariGoAIClient({ onReady: markReady, serverBaseUrl: '/offline' });
    await withTimeout(ready, 10_000);
    const level = kind === 'remote-503' ? 6 : 5;
    const timeBudgetMs = getDifficultyProfile(level, 'atari-go').timeBudgetMs;
    const maxWaitMs = level === 6 ? SERVER_AI_WITH_FALLBACK_TIMEOUT_MS : timeBudgetMs + 250;
    const state = gameState(opening);
    const start = performance.now();
    const decision = await decideAiMove({ client, difficulty: 'hard', level, state, timeBudgetMs, maxWaitMs });
    const elapsedMs = performance.now() - start;
    const legal = decision !== null && opening.legal.includes(decision.move);
    const retryStart = performance.now();
    const retry = kind === 'timeout' ? await withTimeout(
      client.getMove(state, 'hard', { level: 5, seed: opening.seed, timeBudgetMs }), maxWaitMs) : null;
    return { kind, level, elapsedMs, deadlineMs: maxWaitMs, decision, legal, workerCount, retry, injections,
      retryElapsedMs: retry === null ? null : performance.now() - retryStart, retryLegal: retry !== null && opening.legal.includes(retry.move) };
  } finally {
    globalThis.Worker = NativeWorker;
    client?.terminate();
  }
}

Object.assign(globalThis, { atariProbe: { startWorker, sample, measure, fixedWork, fault } });
