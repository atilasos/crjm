import assert from 'node:assert/strict';
import { realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Worker } from 'node:worker_threads';
import { BUDGET, makeWasm, wasmIdentity } from '../atari-go-matches/engines.mjs';
import { asInput, paths, readJson } from '../atari-go-matches/experiment.mjs';
import { sha256 } from '../atari-go-matches/openings.mjs';
import { RULES, play, replay } from '../atari-go-matches/referee.mjs';
import { DATA, assets } from './preflight.mjs';

const DIFFICULTY = ['easy', 'easy', 'medium', 'hard', 'very-hard', 'very-hard'];
const ENTRY = new URL('./equivalence-worker.mjs', import.meta.url);
const OPENINGS = fileURLToPath(new URL('../../artifacts/atari-go-2027/arena/openings-commitment.json', import.meta.url));
const { values } = parseArgs({ options: Object.fromEntries(['assets', 'candidate-release', 'candidate-release-sha256', 'out']
  .map((key) => [key, { type: 'string' }])) });
assert.ok(values['candidate-release'] && values['candidate-release-sha256'] && values.out,
  'Use --candidate-release, --candidate-release-sha256 and --out');
const release = asInput(values['candidate-release']);
assert.equal(release.sha256, values['candidate-release-sha256'], 'Reviewed release digest differs');
const dataRoot = realpathSync(values.assets ?? DATA);
const oldAsset = assets(dataRoot);
const candidateAsset = assets(dataRoot, readJson(release.path));
const old = wasmIdentity(oldAsset.candidatePkg, oldAsset.candidateWorker);
const candidate = wasmIdentity(candidateAsset.candidatePkg, candidateAsset.candidateWorker);
const committed = paths({ commitment: OPENINGS });
const samples = [
  { family: 'empty', moves: [], seed: 1717 },
  { family: 'forced-capture', moves: [9, 0, 80, 70], seed: 2717 },
  ...committed.read('development').openings.slice(0, 12),
].map(({ family, moves, seed }) => ({ family, state: replay(moves), seed }));

function wait(worker, predicate, request) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error('Equivalence worker did not answer')), 60_000);
    function finish(error, reply) {
      clearTimeout(timer);
      worker.off('message', receive);
      worker.off('error', finish);
      worker.off('exit', exited);
      if (error) reject(error);
      else resolve(reply);
    }
    function exited(code) { finish(new Error(`Equivalence worker exited with code ${code}`)); }
    function receive(reply) { if (predicate(reply)) finish(null, reply); }
    worker.on('message', receive);
    worker.once('error', finish);
    worker.once('exit', exited);
    if (request) worker.postMessage(request);
  });
}

const signature = ({ move, stats = {} }) => ({ move, nodes: stats.nodes ?? null, depth: stats.depth ?? null,
  cutoffs: stats.cutoffs ?? null });

async function workerSignatures(identity, fallback) {
  const worker = new Worker(ENTRY, { workerData: { path: identity.worker, sha256: identity.workerSha256,
    wasm: identity.wasm, fallback } });
  let loadedExpectedWasm = false;
  worker.on('message', (message) => { loadedExpectedWasm ||= message.wasmVerified === true; });
  try {
    const ready = await wait(worker, ({ type }) => type === 'ready');
    assert.equal(ready.usedWasm, !fallback, 'Worker readied an unexpected backend');
    assert.equal(loadedExpectedWasm, !fallback, 'Worker loaded a different WASM backend');
    let id = 0;
    const found = [];
    for (const level of fallback ? [2, 3] : [2, 3, 4, 5]) {
      for (const { family, state, seed } of samples) {
        id++;
        const reply = await wait(worker, (result) => result.id === id, {
          type: 'choose', id, difficulty: DIFFICULTY[level], coreLevel: level, timeBudgetMs: BUDGET[level], seed,
          rulesVersion: RULES, state: { board: state.board, toPlay: state.side - 1, rulesVersion: RULES },
        });
        assert.ok(reply.type === 'result' && reply.usedWasm === !fallback && reply.level === level, 'Worker decision identity differs');
        play(state, reply.move);
        found.push({ level, family, seed, ...signature(reply) });
      }
    }
    return found;
  } finally {
    await worker.terminate();
  }
}

async function arenaSignatures(identity) {
  const found = [];
  for (const level of [2, 3, 4, 5]) {
    const engine = await makeWasm(identity, level, RULES);
    for (const { family, state, seed } of samples) {
      const result = engine.choose(state, seed, BUDGET[level]);
      play(state, result.move);
      found.push({ level, family, seed, ...signature(result) });
    }
  }
  return found;
}

Object.defineProperty(globalThis, 'performance', { value: { now: () => 0 } });
const comparisons = {};
for (const [route, compare] of Object.entries({ arena: arenaSignatures,
  worker: (identity) => workerSignatures(identity, false), fallback: (identity) => workerSignatures(identity, true) })) {
  const before = await compare(old);
  const after = await compare(candidate);
  assert.deepEqual(after, before, `N2–N5 decision signatures differ on the ${route} route`);
  comparisons[route] = { decisions: after.length, levels: [...new Set(after.map(({ level }) => level))],
    sha256: sha256(JSON.stringify(after)) };
}
const source = [import.meta.url, ENTRY, new URL('../atari-go-matches/worker-thread.mjs', import.meta.url),
  new URL('../atari-go-tactical-evaluation/fallback-thread.mjs', import.meta.url)].map((url) => asInput(fileURLToPath(url)));
writeFileSync(values.out, JSON.stringify({ schema: 1, pass: true, method: 'deterministic-clock-public-position-sample',
  old, candidate, release, openings: asInput(OPENINGS), rulesVersion: RULES, source,
  positions: samples.length, comparisons,
}, null, 2) + '\n', { flag: 'wx', mode: 0o400 });
