import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { Worker } from 'node:worker_threads';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beginner, RULES } from './referee.mjs';
import { fileHash, rng, sha256 } from './openings.mjs';

export const BUDGET = [0, 100, 250, 500, 1000, 2000, 2000];
export const BASELINE = '/tmp/crjm-atari-dec/baseline';
const HIST_WASM = '642fb1073da444ed39320fd6f7c06f5a94e7af08a374ded5d6b1a57708a53f22';
const HIST_GLUE = '4f9ae9346116c3a7870e7fc074ebc9ab49fd8f7d08c7f2c6bc1b91e5cffb17ad';
const HIST_WORKER = '3c410c0c84ca8343279bff777fcee0ce56d1f6a660a26ec007768d328c151828';
const HIST_MODEL = 'a27901ef01499da222ebe4ef5b4b4323bb5711088e8bcb6a63ac6dc3ce17d651';

export function wasmIdentity(dir, worker) {
  const pkg = resolve(dir);
  const glue = fileHash(join(pkg, 'atari_go_ai.js'));
  const wasm = fileHash(join(pkg, 'atari_go_ai_bg.wasm'));
  return { pkg, glue, wasm, ...(worker && { worker: resolve(worker), workerSha256: fileHash(worker) }) };
}

export function historicalIdentity(directory = BASELINE) {
  const identity = wasmIdentity(join(directory, 'local/wasm/pkg'), join(directory, 'public-worker.js'));
  if (identity.wasm !== HIST_WASM || identity.glue !== HIST_GLUE || identity.workerSha256 !== HIST_WORKER) {
    throw new Error('Production WASM, glue or worker hash has changed');
  }
  return identity;
}

export async function makeWasm(identity, level, rulesVersion) {
  const glue = readFileSync(join(identity.pkg, 'atari_go_ai.js'));
  const bytes = readFileSync(join(identity.pkg, 'atari_go_ai_bg.wasm'));
  if (sha256(glue) !== identity.glue || sha256(bytes) !== identity.wasm) throw new Error('WASM changed after hashing');
  // wasm-bindgen keeps its instance in module state. Bun can reuse that state
  // for two URLs that differ only by a query, so import identical bytes at a
  // distinct private path for each engine.
  const instance = mkdtempSync(join(tmpdir(), 'atari-arena-glue-'));
  let api;
  let exports;
  try {
    const source = join(instance, 'atari_go_ai.mjs');
    writeFileSync(source, glue, { mode: 0o600 });
    api = await import(pathToFileURL(source).href);
    exports = api.initSync({ module: bytes });
  } finally {
    rmSync(instance, { recursive: true, force: true });
  }
  if (rulesVersion) api.set_rules_version(1);
  return {
    api,
    exports,
    choose(state, seed, budgetMs) {
      api.init(seed);
      api.set_position(state.board, state.side - 1);
      const move = api.best_move(budgetMs, level);
      return { move, stats: api.stats?.(), engine: 'rust-wasm' };
    },
  };
}

function expectFields(actual, expected, path = 'health') {
  for (const [key, value] of Object.entries(expected)) {
    if (JSON.stringify(actual?.[key]) !== JSON.stringify(value)) {
      throw new Error(`${path}.${key}: expected ${JSON.stringify(value)}, got ${JSON.stringify(actual?.[key])}`);
    }
  }
}

export function getServerDescriptor(config, historical) {
  if (!config || !config.checkpoint || !config.files?.length || !config.health?.model) {
    throw new Error('A server needs a checkpoint path, source/config files and an expected health.model');
  }
  const checkpoint = fileHash(config.checkpoint);
  if (historical && checkpoint !== HIST_MODEL) throw new Error('Historical N6 checkpoint hash changed');
  if (!historical && (config.health.modelHash !== checkpoint || !config.health.rulesVersions?.includes(RULES))) {
    throw new Error('Candidate health must advertise the frozen checkpoint SHA-256');
  }
  return {
    endpoint: `http://127.0.0.1:${historical ? 18100 : 18101}`,
    checkpoint,
    files: config.files.map((path) => ({ path: resolve(path), sha256: fileHash(path) })),
    health: { status: 'ok', ...config.health },
    response: historical ? (config.response ?? {}) : { ...(config.response ?? {}), modelHash: checkpoint, rulesVersion: RULES },
    rulesVersion: historical ? null : RULES,
  };
}

export async function checkServer(identity) {
  const response = await fetch(identity.endpoint + '/health', { signal: AbortSignal.timeout(2500) });
  if (!response.ok) throw new Error(`Health status ${response.status} at ${identity.endpoint}`);
  const body = await response.json();
  expectFields(body, identity.health);
  return body;
}

export async function moveServer(identity, state, budgetMs) {
  const response = await fetch(identity.endpoint + '/move', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(2500),
    body: JSON.stringify({
      board: Array.from(state.board),
      toPlay: state.side,
      lastMove: state.lastMove,
      timeBudgetMs: budgetMs,
      ...(identity.rulesVersion && { rulesVersion: identity.rulesVersion }),
    }),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${identity.endpoint}: ${(await response.text()).slice(0, 400)}`);
  const body = await response.json();
  expectFields(body.stats, { engine: 'server-nn', ...identity.response }, 'move.stats');
  return { move: body.move, stats: body.stats, engine: 'server-nn' };
}

export function levelInfo(engine) {
  if (engine === 'beginner') return { source: 'beginner', level: 1, effectiveLevel: 1, budgetMs: 100 };
  const level = Number(engine.slice(1));
  if (!/^[ch][1-6]$/.test(engine)) throw new Error(`Unknown engine ${engine}`);
  return {
    source: engine[0] === 'h' ? 'historical' : 'candidate',
    level,
    effectiveLevel: engine[0] === 'h' && level === 5 ? 4 : level,
    budgetMs: BUDGET[level],
  };
}

export function describeEngine(id, config) {
  const descriptor = { id, ...levelInfo(id) };
  const { source, level } = descriptor;
  if (source === 'beginner') return { ...descriptor, kind: 'beginner', policy: 'beginner-v1' };
  const historical = source === 'historical';
  if (level === 6 && (historical || config.candidateN6 === 'server')) {
    return { ...descriptor, kind: 'http', identity: getServerDescriptor(config[source + 'Server'], historical) };
  }
  if (!historical && (!config.candidatePkg || (level === 6 && !Number.isInteger(config.candidateLocalN6Level)))) {
    throw new Error('Candidate WASM and local N6 profile must be explicit');
  }
  return {
    ...descriptor,
    effectiveLevel: !historical && level === 6 ? config.candidateLocalN6Level : descriptor.effectiveLevel,
    rulesVersion: historical ? null : RULES,
    kind: 'wasm',
    identity: historical ? historicalIdentity(config.historicalAssets) : wasmIdentity(config.candidatePkg, config.candidateWorker),
  };
}

export async function openEngine(descriptor) {
  const { identity, effectiveLevel, kind, rulesVersion } = descriptor;
  if (kind === 'beginner') {
    return { choose: (state, seed) => ({ move: beginner(state, rng(seed)), engine: 'beginner-v1' }) };
  }
  if (kind === 'http') {
    const health = await checkServer(identity);
    return { choose: (state, _seed, ms) => moveServer(identity, state, ms), health };
  }
  const worker = new Worker(new URL('./wasm-thread.mjs', import.meta.url), {
    workerData: { identity, effectiveLevel, rulesVersion },
  });
  let failure;
  worker.on('error', (error) => { failure = error; });
  worker.on('exit', (code) => { failure ??= new Error(`WASM worker exited with code ${code}`); });
  const result = (deadline, message) => new Promise((resolve, reject) => {
    if (failure) return reject(failure);
    const cleanup = () => {
      clearTimeout(timer);
      worker.off('message', onMessage);
      worker.off('error', onError);
      worker.off('exit', onExit);
    };
    const onMessage = (reply) => {
      cleanup();
      if (reply.error) reject(new Error(reply.error));
      else resolve(reply);
    };
    const onError = (error) => { cleanup(); reject(error); };
    const onExit = (code) => onError(new Error(`WASM worker exited with code ${code}`));
    const timer = setTimeout(() => {
      onError(new Error(`WASM worker timeout after ${deadline} ms`));
      void worker.terminate();
    }, deadline);
    worker.once('message', onMessage);
    worker.once('error', onError);
    worker.once('exit', onExit);
    if (message) worker.postMessage(message);
  });
  try {
    await result(10_000);
  } catch (error) {
    await worker.terminate();
    throw error;
  }
  return {
    choose: (state, seed, budgetMs) => result(budgetMs + 250, {
      state: { board: state.board, side: state.side }, seed, budgetMs,
    }),
    close: () => worker.terminate(),
  };
}
