import { readFileSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { BUDGET, historicalIdentity, makeWasm, wasmIdentity } from './engines.mjs';
import { captures, play, replay, RULES } from './referee.mjs';
import { canonicalMoves, fileHash, seed32 } from './openings.mjs';
import { mean } from './stats.mjs';

const difficulty = ['easy', 'easy', 'medium', 'hard', 'very-hard', 'very-hard', 'very-hard'];
export const percentile = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * p) - 1] ?? null;
};


const WORK_REPEATS = 16;
const WORK_CEILING_MS = 8_000;

async function fixedWork(identity, config, document, level) {
  const engine = await makeWasm(identity, level === 6 ? config.candidateLocalN6Level : level, RULES);
  const positions = document.openings.slice(0, 8).map((opening) => ({ opening, state: replay(opening.moves) }));
  const rows = [];
  for (let repeat = 0; repeat < WORK_REPEATS; repeat += 1) {
    for (const { opening, state } of positions) {
      const start = performance.now();
      const result = engine.choose(state, opening.seed, WORK_CEILING_MS);
      const duration = performance.now() - start;
      play(state, result.move);
      rows.push({ repeat, family: opening.family, seed: opening.seed, move: result.move, nodes: result.stats?.nodes, duration });
      if (duration >= WORK_CEILING_MS - 500) return { rows, complete: false };
    }
  }
  return { rows, complete: true };
}

function compareFixedWork(normal, slow) {
  if (!normal?.complete || !slow?.complete || normal.rows.length !== WORK_REPEATS * 8 ||
      slow.rows.length !== normal.rows.length) return null;
  let nodes = 0;
  let normalMs = 0;
  let slowMs = 0;
  for (const [i, row] of normal.rows.entries()) {
    const reduced = slow.rows[i];
    if (!Number.isSafeInteger(row.nodes) || !Number.isFinite(row.duration) || !Number.isFinite(reduced.duration) ||
        ['repeat', 'family', 'seed', 'move', 'nodes'].some((key) => row[key] !== reduced[key])) return null;
    nodes += row.nodes;
    normalMs += row.duration;
    slowMs += reduced.duration;
  }
  if (nodes <= 0 || normalMs < 250 || slowMs <= 0) return null;
  return { nodes, normalMs, slowMs, slowdown: slowMs / normalMs, method: 'identical-search-work' };
}

function workerRequest(worker, predicate, timeout, message) {
  return new Promise((resolve, reject) => {
    const clean = () => {
      clearTimeout(timer);
      worker.off('message', onMessage);
      worker.off('error', onError);
      worker.off('exit', onExit);
    };
    const onMessage = (data) => {
      if (!predicate(data)) return;
      clean();
      resolve(data);
    };
    const onError = (error) => { clean(); reject(error); };
    const onExit = (code) => onError(new Error(`Production worker exited with code ${code}`));
    const timer = setTimeout(() => onError(new Error(`Production worker timeout after ${timeout} ms`)), timeout);
    worker.on('message', onMessage);
    worker.once('error', onError);
    worker.once('exit', onExit);
    if (message) worker.postMessage(message);
  });
}

export async function workerProbe(config, document, profile, smoke = false) {
  if (!config.candidateWorker) throw new Error('candidateWorker must name the versioned production worker');
  const identity = wasmIdentity(config.candidatePkg, config.candidateWorker);
  const worker = new Worker(new URL('./worker-thread.mjs', import.meta.url), {
    workerData: { path: identity.worker, wasm: identity.wasm },
  });
  let wasmVerified = false;
  worker.on('message', (message) => { wasmVerified ||= message.wasmVerified === true; });
  try {
    const ready = await workerRequest(worker, (r) => r.type === 'ready', 10_000);
    if (!ready.usedWasm || !wasmVerified) throw new Error('Production worker did not load the frozen WASM');
    const samples = [];
    let id = 0;
    async function choose(state, level, seed, family) {
      id += 1;
      const request = {
        type: 'choose', id, difficulty: difficulty[level], coreLevel: level,
        timeBudgetMs: BUDGET[level], seed, rulesVersion: RULES,
        state: { board: state.board, toPlay: state.side - 1, rulesVersion: RULES },
      };
      const start = performance.now();
      const reply = await workerRequest(worker, (r) => r.id === id, BUDGET[level] + 250, request);
      const wallMs = performance.now() - start;
      const effectiveLevel = level === 6 ? config.candidateLocalN6Level : level;
      if (reply.type !== 'result' || reply.usedWasm !== true || reply.level !== effectiveLevel || wallMs > BUDGET[level] + 250 ||
          !Number.isFinite(reply.elapsedMs)) {
        throw new Error(`Invalid production worker response at N${level}, sample ${family}`);
      }
      play(state, reply.move);
      return {
        family, level, seed, position: Array.from(state.board).join(''), toPlay: state.side,
        move: reply.move, wallMs, elapsedMs: reply.elapsedMs, nodes: reply.stats?.nodes ?? null,
      };
    }
    const lastLocal = config.candidateN6 === 'local' ? 6 : 5;
    if (smoke) {
      const fixture = replay([9, 0, 80, 70]);
      for (let level = 1; level <= lastLocal; level += 1) {
        const sample = await choose(fixture, level, 17, 'forced-capture');
        if (sample.move !== 1) throw new Error(`N${level} did not take the forced capture`);
        samples.push(sample);
      }
      return { schema: 1, profile: 'smoke', identity, samples };
    }
    for (let level = 1; level <= lastLocal; level += 1) {
      for (const opening of document.openings.slice(0, 40)) {
        const state = replay(opening.moves);
        if (captures(state).length) throw new Error('Unexpected capture in validation opening');
        samples.push(await choose(state, level, opening.seed, opening.family));
      }
    }
    const diversity = [];
    const historicalDiversity = [];
    if (profile === 'normal') {
      const historical = await makeWasm(historicalIdentity(config.historicalAssets), 1, null);
      for (let i = 0; i < 20; i += 1) {
        const seed = seed32('arena-diversity-v1', i);
        const state = replay([]);
        const decision = await choose(state, 1, seed, 'empty');
        diversity.push({ ...decision, symmetryClass: canonicalMoves([decision.move]) });
        const old = historical.choose(state, seed, BUDGET[1]);
        play(state, old.move);
        historicalDiversity.push({ seed, move: old.move, symmetryClass: canonicalMoves([old.move]) });
      }
    }
    // Always collect the same workload in both profiles if either needs it.
    // Reaching the safety ceiling ends this probe and leaves the timed rates available.
    const workload = await fixedWork(identity, config, document, lastLocal);
    return {
      schema: 1, profile, identity, node: process.version,
      cpuControl: profile === 'slow' ? fileHash(config.slowProfile.record) : null,
      samples, diversity, historicalDiversity, workload,
    };
  } finally {
    await worker.terminate();
  }
}

export function workerEvidence(normalPath, slowPath, config) {
  const [normal, slow] = [normalPath, slowPath].map((p) => JSON.parse(readFileSync(p)));
  const identity = wasmIdentity(config.candidatePkg, config.candidateWorker);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  if (normal.schema !== 1 || slow.schema !== 1 || normal.profile !== 'normal' || slow.profile !== 'slow' ||
      normal.node !== slow.node || !same(normal.identity, identity) || !same(slow.identity, identity) ||
      slow.cpuControl !== fileHash(config.slowProfile.record)) throw new Error('Worker evidence does not match the candidate or profile');
  const levels = [];
  const last = config.candidateN6 === 'local' ? 6 : 5;
  for (let level = 1; level <= last; level += 1) {
    const budget = BUDGET[level];
    const fast = normal.samples.filter((row) => row.level === level);
    const reduced = slow.samples.filter((row) => row.level === level);
    const p95Normal = percentile(fast.map((row) => row.wallMs), 0.95);
    const p95Slow = percentile(reduced.map((row) => row.wallMs), 0.95);
    const ratePairs = fast.flatMap((row, i) => {
      const match = reduced[i];
      if (!match || ['family', 'seed', 'position', 'toPlay'].some((key) => row[key] !== match[key])) {
        throw new Error('Throughput must replay the same positions and seeds');
      }
      if (!row.nodes || !match.nodes || row.elapsedMs < budget / 2 || match.elapsedMs < budget / 2) return [];
      return [[row.nodes / row.elapsedMs, match.nodes / match.elapsedMs]];
    });
    levels.push({
      level, p95Normal, p95Slow,
      validLatency: fast.length === 40 && reduced.length === 40 &&
        p95Normal <= budget + 150 && p95Slow <= budget + 150 &&
        [...fast, ...reduced].every((row) => Number.isFinite(row.wallMs) && row.wallMs >= 0 && row.wallMs <= budget + 250),
      throughputPairs: ratePairs.length,
      normalNodesPerMs: ratePairs.length ? mean(ratePairs.map(([fast]) => fast)) : null,
      slowNodesPerMs: ratePairs.length ? mean(ratePairs.map(([, slow]) => slow)) : null,
    });
  }
  // The deepest local profile offers the longest comparable full-budget searches.
  const throughput = levels.at(-1);
  const fixed = compareFixedWork(normal.workload, slow.workload);
  const timed = throughput.throughputPairs >= 8 ? {
    method: 'timed-node-rate',
    slowdown: throughput.normalNodesPerMs / throughput.slowNodesPerMs,
  } : null;
  const throughputEvidence = fixed ?? timed;
  const slowdown = throughputEvidence?.slowdown ?? null;
  const diversity = new Set(normal.diversity.map((row) => row.symmetryClass)).size;
  if (normal.diversity.length !== 20 || normal.historicalDiversity.length !== 20 || normal.diversity.some((row, i) =>
    row.seed !== seed32('arena-diversity-v1', i) || row.seed !== normal.historicalDiversity[i].seed ||
    row.symmetryClass !== canonicalMoves([row.move]) ||
    normal.historicalDiversity[i].symmetryClass !== canonicalMoves([normal.historicalDiversity[i].move]))) {
    throw new Error('Expected twenty fixed N1 seeds with reproducible symmetry classes');
  }
  const historicalDiversity = new Set(normal.historicalDiversity.map((row) => row.symmetryClass)).size;
  return {
    levels, slowdown, throughputEvidence, diversity, historicalDiversity, diversityGain: diversity - historicalDiversity, pass: slowdown >= 4 && levels.every((row) => row.validLatency) && diversity >= 3,
    inputs: [normalPath, slowPath].map((path) => ({ path, sha256: fileHash(path) })),
  };
}
