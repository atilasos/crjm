import { chromium, type Page } from 'playwright';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { criarEstadoInicial, aplicarJogada, getJogadasValidas } from '../src/games/y/logic';
import { actionCode, canonical, isReserved, json, replay, sha256, stream } from './y-arena-data';
import { categories, type TacticalCase } from './y-arena-oracle';
import { mobileWork, normalWorkLimits, profiles, publicationPhase, quantile, timeBudgetFor } from './y-arena-runtime';
import type { AIWorkerResponseMessage } from '../src/ai-core/types';
import type { YMove } from '../src/games/y/types';

type WorkerResult = Extract<AIWorkerResponseMessage<YMove>, { type: 'result' }>['payload'];
type Observation = Omit<WorkerResult, 'stats'> & {
  elapsed: number;
  ticks: number;
  stats: WorkerResult['stats'] & { nodes: number; workLimit: number; deadlineReached: boolean };
  phase: ReturnType<typeof publicationPhase>;
  count: number;
  seed: number;
  actions: string[];
  category?: TacticalCase['category'];
  expected?: string[];
  correct?: boolean;
  workLimitReached: boolean;
  capped: boolean;
};

// Use scripts/run-browser-gate.ts inside the arena flock, with a dedicated
// Hub browser isolated by scripts/y-mobile-scope.py. The caller closes the session.
const endpoint = process.env.HUB_CDP_URL;
const scope = process.env.Y_MOBILE_SCOPE;
const target = process.env.Y_MOBILE_URL;
const output = process.env.Y_MOBILE_REPORT;
const workerPath = process.env.Y_WORKER_PATH;
const level = Number(process.env.Y_MOBILE_LEVEL ?? 3);
const lot = process.env.Y_MOBILE_LOT;
const privateDir = process.env.Y_MOBILE_PRIVATE_DIR;
const freeze = process.env.Y_MOBILE_FREEZE;
const bun = process.env.CRJM_GATE_BUN;

if (!endpoint || !scope || !/^crjm-y-mobile-[a-zA-Z0-9-]+\.scope$/.test(scope) || !target || !output || !workerPath || !bun ||
  (level !== 3 && level !== 4 && level !== 5)) {
  throw new Error('Set HUB_CDP_URL, Y_MOBILE_SCOPE, Y_MOBILE_URL, Y_MOBILE_REPORT, Y_WORKER_PATH and Y_MOBILE_LEVEL');
}
if (existsSync(output)) throw new Error('Mobile report already exists');
if (process.env.Y_MOBILE_TACTICS || ((lot || privateDir || freeze) && (!lot || !privateDir || !freeze || !lot.startsWith(`n${level}-`)))) {
  throw new Error('Use Y_MOBILE_LOT, Y_MOBILE_PRIVATE_DIR and Y_MOBILE_FREEZE together for committed tactical lots');
}
const normalLimits = normalWorkLimits(level);
if (!normalLimits || !profiles[level]) throw new Error(`N${level} is unavailable`);
const budget = timeBudgetFor(level);
const workerUrl = new URL(workerPath, target);
if (workerUrl.origin !== new URL(target).origin || !workerUrl.search) throw new Error('Use the same-origin versioned worker URL');
const evaluator = (...args: string[]) => execFileSync(bun, ['scripts/y-arena.ts', ...args], { encoding: 'utf8' });
const fingerprintOutput = evaluator('fingerprints');
const fingerprints: { workerSha256: string; engineSha256: string; arenaSha256: string } = JSON.parse(fingerprintOutput);
const percentile = (values: number[], fraction: number) => quantile([...values].sort((a, b) => a - b), fraction);

function samplePosition(placements: number, seed: number) {
  const next = stream(String(seed), 'mobile-development-position');
  for (let attempt = 0; attempt < 1000; attempt++) {
    let state = criarEstadoInicial();
    const actions: string[] = [];
    while (state.estado === 'a-jogar' && state.colocacoes < placements) {
      const legal = getJogadasValidas(state);
      const move = legal[next() % legal.length]!;
      actions.push(actionCode(move));
      state = aplicarJogada(state, move);
    }
    if (state.estado === 'a-jogar' && (!placements || !isReserved(canonical(state)))) return { state, actions };
  }
  throw new Error('Could not generate an active mobile development position');
}

async function microbenchmark(page: Page) {
  return page.evaluate(async () => {
    const source = `onmessage = () => {
      let x = 1;
      const run = () => { for (let i=0; i<65000000; i++) x = (Math.imul(x,1664525)+1013904223) >>> 0 };
      run();
      const elapsed = [];
      for (let k=0;k<5;k++) { const start=performance.now(); run(); elapsed.push(performance.now()-start) }
      postMessage({elapsed,x});
    }`;
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    const worker = new Worker(url);
    try {
      return await new Promise<number[]>((resolve, reject) => {
        worker.onmessage = event => resolve(event.data.elapsed);
        worker.onerror = event => reject(new Error(event.message));
        worker.postMessage(null);
      });
    } finally { worker.terminate(); URL.revokeObjectURL(url); }
  });
}

const browser = await chromium.connectOverCDP(endpoint);
const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await context.newPage();
// systemctl's percentage syntax has coarser rounding than the bisection.
const quota = (percent: number) => execFileSync('busctl', ['--user', 'call', 'org.freedesktop.systemd1',
  '/org/freedesktop/systemd1', 'org.freedesktop.systemd1.Manager', 'SetUnitProperties',
  'sba(sv)', scope, 'true', '1', 'CPUQuotaPerSecUSec', 't', String(Math.round(percent * 10_000))]);
let scoped = false;
try {
  const cdp = await browser.newBrowserCDPSession();
  const verifyScope = async () => {
    const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
    if (!processInfo.some(process => process.type === 'browser') || processInfo.some(({ id }) =>
      !readFileSync('/proc/' + id + '/cgroup', 'utf8').trimEnd().endsWith('/' + scope))) {
      throw new Error('Browser processes escaped the dedicated test scope');
    }
  };
  await verifyScope();
  scoped = true;
  await page.goto(target);
  const served = await context.request.get(workerUrl.href);
  if (!served.ok() || sha256(await served.body()) !== fingerprints.workerSha256) {
    throw new Error('The served worker differs from the candidate build');
  }
  quota(100);
  const normalSamples = await microbenchmark(page);
  const baseline = percentile(normalSamples, .5);
  let percent = 25;
  let lowerQuota = 5;
  let upperQuota = 80;
  const attempts = [];
  for (let attempt = 0; attempt < 10; attempt++) {
    percent = Math.round(percent * 10_000) / 10_000;
    quota(percent);
    const samples = await microbenchmark(page);
    const ratio = percentile(samples, .5) / baseline;
    attempts.push({ percent, ratio, samples });
    if (ratio >= 3.5 && ratio <= 4.5) break;
    if (ratio > 4.5) lowerQuota = percent;
    else upperQuota = percent;
    percent = (lowerQuota + upperQuota) / 2;
  }
  const calibrated = attempts.at(-1)!;
  const { ratio } = calibrated;
  if (!Number.isFinite(ratio) || ratio < 3.5 || ratio > 4.5) {
    throw new Error('Worker slowdown outside calibration interval: ' + JSON.stringify(attempts.map(({ percent, ratio }) => ({ percent, ratio }))));
  }
  await verifyScope();
  if (evaluator('fingerprints') !== fingerprintOutput) throw new Error('Engine or evaluator changed during mobile calibration');

  const reserved: { tests: TacticalCase[]; bootstrapSeed: number; freezeSha256: string; lotSha256: string } | null =
    lot && privateDir && freeze ? JSON.parse(evaluator('mobile-receipt', '--lot', lot, '--private-dir', privateDir,
      '--freeze', freeze, '--worker-sha256', fingerprints.workerSha256)) : null;
  const phases = { opening: [0,1,2,1,2,0,1,2], midgame: [12,14,16,18,19,21,23,24], endgame: [32,34,36,38,40,42,44,46] };
  const samples: Array<{ count: number; seed: number; actions: string[]; category?: TacticalCase['category']; expected?: string[] }> =
    Object.values(phases).flatMap(counts => counts.map((count, index) => {
      const seed = 98451 + index * 2027 + count;
      return { count, seed, actions: samplePosition(count, seed).actions };
    }));
  for (const test of reserved?.tests ?? []) {
    samples.push({ category: test.category, count: replay(test.actions).colocacoes, seed: test.seed, actions: test.actions, expected: test.correct });
  }
  const observations: Observation[] = [];
  for (const [index, { count, seed, actions, category, expected }] of samples.entries()) {
    const state = replay(actions);
    const requestId = `mobile-${level}-${index}-${seed}`;
    const measured = await page.evaluate(async ({ state, seed, level, workerUrl, requestId }) => {
      const start = performance.now();
      const worker = new Worker(workerUrl, { type: 'module' });
      let ticks = 0;
      const heartbeat = setInterval(() => ticks++, 32);
      try {
        const result = await new Promise<WorkerResult>((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error('Y worker timeout')), 5000);
          worker.onmessage = ({ data }: MessageEvent<AIWorkerResponseMessage<YMove>>) => {
            clearTimeout(timeout);
            if (data.type !== 'result' || data.payload.requestId !== requestId || data.payload.pedagogy?.errorCode ||
              data.payload.warnings?.some(warning => /time.?out/i.test(warning))) reject(new Error('Y worker error'));
            else resolve(data.payload);
          };
          worker.onerror = event => { clearTimeout(timeout); reject(new Error(event.message)); };
          worker.postMessage({ type: 'compute', payload: { version: '1.0', requestId, mode: 'competitive', gameId: 'y', level, state, seed } });
        });
        return { elapsed: performance.now() - start, ticks, ...result };
      } finally { clearInterval(heartbeat); worker.terminate(); }
    }, { state, seed, level, workerUrl: workerUrl.href, requestId });
    if (!measured.bestMove || aplicarJogada(state, measured.bestMove) === state) throw new Error('Worker returned illegal move');
    const { stats } = measured;
    const phase = publicationPhase(count);
    if (!('deadlineReached' in stats) || typeof stats.deadlineReached !== 'boolean' || !('workLimit' in stats) ||
      stats.workLimit !== normalLimits[phase] || !('phase' in stats) || stats.phase !== phase ||
      typeof stats.nodes !== 'number' || !Number.isSafeInteger(stats.nodes) || stats.nodes < 0 || stats.nodes > stats.workLimit ||
      !Number.isFinite(stats.elapsedMs) || stats.elapsedMs < 0) throw new Error('Invalid worker search telemetry');
    const correct = expected?.includes(actionCode(measured.bestMove));
    const workLimitReached = stats.nodes === stats.workLimit;
    observations.push({ ...measured, stats: { ...stats, nodes: stats.nodes, workLimit: stats.workLimit, deadlineReached: stats.deadlineReached },
      phase, count, seed, actions, category, expected, correct, workLimitReached, capped: stats.deadlineReached || workLimitReached });
  }
  await verifyScope();
  const timed = observations.filter(o => !o.category);
  const p95 = percentile(timed.map(s => s.elapsed), .95);
  const calibration = mobileWork(timed, normalLimits);
  const completedWorkP10 = Object.fromEntries(Object.entries(calibration).map(([phase, data]) => [phase, data.p10]));
  const criteria = {
    tactical: !reserved || (observations.every(o => o.correct !== false) &&
      categories.every(category => observations.filter(o => o.category === category).length >= 5)),
    time: p95 < 2000 && observations.filter(o => o.category).every(o => o.elapsed < 2000),
    responsive: observations.every(o => o.elapsed <= 200 || o.ticks > 0),
  };
  const passed = Object.values(criteria).every(Boolean);
  if (evaluator('fingerprints') !== fingerprintOutput) throw new Error('Engine or evaluator changed during mobile measurements');
  writeFileSync(output, json({ schema: 1, level, ...fingerprints, runtime: browser.version(), clientRuntime: process.version,
    cpu: cpus()[0]?.model, viewport: page.viewportSize(), scope, timeBudgetMs: budget, percent: calibrated.percent, ratio,
    quotaCalibration: { normalSamples, baseline, attempts }, p50: percentile(timed.map(s => s.elapsed), .5),
    p95, max: Math.max(...timed.map(s => s.elapsed)), completedWorkP10, calibration, workerUrl: workerUrl.href,
    reservation: reserved ? { id: lot, freezeSha256: reserved.freezeSha256, lotSha256: reserved.lotSha256 } : null,
    bootstrapSeed: reserved?.bootstrapSeed, observations, criteria, passed }), { flag: 'wx' });
  if (!passed) throw new Error('Mobile acceptance gate failed');
} finally {
  try { if (scoped) quota(100); } finally { await context.close(); await browser.close(); }
}
