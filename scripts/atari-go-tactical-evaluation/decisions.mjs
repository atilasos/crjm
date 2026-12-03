import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
import { BUDGET, checkServer, openEngine } from '../atari-go-matches/engines.mjs';
import { asInput } from '../atari-go-matches/experiment.mjs';
import { seed32, json } from '../atari-go-matches/openings.mjs';
import { play, RULES } from '../atari-go-matches/referee.mjs';

const engines = { wasm: 'rust-wasm', http: 'server-nn', fallback: 'typescript-fallback' };

export function fallbackDescriptor(level, config) {
  return {
    id: 'ts' + level, kind: 'fallback', level, effectiveLevel: level,
    budgetMs: BUDGET[level], rulesVersion: RULES, identity: asInput(config.candidateWorker),
  };
}

function request(worker, deadline, message) {
  const life = new AbortController();
  const options = { signal: life.signal };
  const timer = setTimeout(() => life.abort(new DOMException('Worker timeout', 'TimeoutError')), deadline);
  const event = once(worker, 'message', options).then(([reply]) => reply);
  const exit = once(worker, 'exit', options).then(([code]) => { throw new Error(`Worker exited (${code})`); });
  if (message) worker.postMessage(message);
  return Promise.race([event, exit]).finally(() => {
    clearTimeout(timer);
    life.abort();
  });
}

async function openFallback(descriptor) {
  const worker = new Worker(new URL('./fallback-thread.mjs', import.meta.url), { workerData: descriptor.identity });
  worker.on('error', () => {}); // Request listeners handle errors while awaiting a result.
  let id = 0;
  try {
    const ready = await request(worker, 10_000);
    if (ready.type !== 'ready' || ready.usedWasm !== false) throw new Error('Production worker did not report WASM unavailable');
  } catch (error) {
    await worker.terminate();
    throw error;
  }
  return {
    async choose(state, seed, budgetMs) {
      id += 1;
      const { effectiveLevel } = descriptor;
      const reply = await request(worker, budgetMs + 250, {
        type: 'choose', id, coreLevel: effectiveLevel, difficulty: ['easy', 'easy', 'medium', 'hard'][effectiveLevel],
        timeBudgetMs: budgetMs, seed, state: { board: state.board, toPlay: state.side - 1, rulesVersion: RULES },
      });
      if (reply.type !== 'result' || reply.id !== id || reply.level !== effectiveLevel || reply.usedWasm !== false) {
        throw new Error(`Invalid fallback worker response: ${json(reply)}`);
      }
      return { move: reply.move, directMs: reply.elapsedMs, stats: reply.stats, engine: engines.fallback };
    },
    close: () => worker.terminate(),
  };
}

export function decisionMetadata(descriptor, item) {
  return {
    type: 'decision', id: item.id, family: item.family, motif: item.motif, engine: descriptor.id,
    effectiveLevel: descriptor.effectiveLevel, budgetMs: descriptor.budgetMs,
    seed: descriptor.kind === 'http' ? null : seed32('atari-tactics-v1', item.family, item.id),
  };
}

function checkDecision(descriptor, item, result) {
  const { elapsedMs, directMs, engineUsed, move } = result;
  const { kind, budgetMs } = descriptor;
  if (elapsedMs > (kind === 'http' ? 2500 : budgetMs + 250) ||
      (kind === 'wasm' && directMs > budgetMs + 100)) return 'timeout';
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0 ||
      (kind !== 'http' && (!Number.isFinite(directMs) || directMs < 0)) ||
      engineUsed !== engines[kind]) return 'invalid-engine-result';
  try {
    play(item.state, move);
  } catch {
    return 'illegal-move';
  }
  return null;
}

export async function decide(descriptor, item, open, onOpen) {
  const row = {
    ...decisionMetadata(descriptor, item),
    move: null, engineUsed: null, elapsedMs: null, directMs: null, stats: null, nodes: null,
    legal: null, passed: 0, invalid: null,
  };
  let started;
  try {
    const engine = open ?? await (descriptor.kind === 'fallback' ? openFallback(descriptor) : openEngine(descriptor));
    onOpen(engine);
    started = performance.now();
    const result = await engine.choose(item.state, row.seed, row.budgetMs);
    Object.assign(row, {
      move: result.move ?? null, engineUsed: result.engine, elapsedMs: performance.now() - started,
      directMs: result.directMs ?? result.stats?.elapsedMs ?? null,
      stats: result.stats ?? null, nodes: result.stats?.nodes ?? null,
    });
    try {
      play(item.state, row.move);
      row.legal = true;
    } catch {
      row.legal = false;
    }
    const invalid = checkDecision(descriptor, item, row);
    if (invalid) {
      row.invalid = { reason: invalid };
    } else {
      if (descriptor.kind === 'http') row.health = await checkServer(descriptor.identity);
      row.passed = Number(item.correctMoves.includes(row.move));
    }
  } catch (error) {
    if (started !== undefined) row.elapsedMs ??= performance.now() - started;
    row.invalid = {
      reason: error.name === 'TimeoutError' || /timeout/i.test(error.message) ? 'timeout' : 'engine-error',
      detail: String(error),
    };
  }
  return row;
}

export function validateDecision(descriptor, item, row) {
  const expected = decisionMetadata(descriptor, item);
  if (!Object.entries(expected).every(([key, value]) => row[key] === value) ||
      (row.invalid && row.passed !== 0) ||
      (!row.invalid && (row.legal !== true || checkDecision(descriptor, item, row) ||
        row.passed !== Number(item.correctMoves.includes(row.move)) ||
        row.nodes !== (row.stats?.nodes ?? null) ||
        (descriptor.kind === 'http' && !Object.entries(descriptor.identity.health)
          .every(([key, value]) => json(row.health?.[key]) === json(value)))))) {
    throw new Error(`Invalid journal decision ${row.engine} ${row.id}`);
  }
}
