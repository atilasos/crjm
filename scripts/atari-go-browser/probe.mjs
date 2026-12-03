import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { join } from 'node:path';
import { cpus } from 'node:os';
import { chromium } from 'playwright';
import { calibrateFixedWork } from './calibration.mjs';
import { readCommitted } from '../atari-go-matches/openings.mjs';
import { legal, replay } from '../atari-go-matches/referee.mjs';
import { identifyRenderer, isolateRenderer } from './cpu.mjs';

const [session, expectedRevision, output] = process.argv.slice(2);
assert(session && expectedRevision && output, 'Use scripts/atari-go-browser/run.sh');
const assetsRoot = process.env.ATARI_BROWSER_ASSETS ?? 'dist/ai/atari-go';
const browserSourceRoot = process.env.ATARI_BROWSER_SOURCE_ROOT ?? process.cwd();
const engineeringOnly = process.env.ATARI_BROWSER_ENGINEERING_CALIBRATION === '1';
const calibrationReceipt = process.env.ATARI_BROWSER_CALIBRATION_RECEIPT;
const bracketReceipt = process.env.ATARI_BROWSER_BRACKET_RECEIPT;
const formalPlanPath = process.env.ATARI_BROWSER_FORMAL_CONFIRMATION_PLAN;
const formalPlanBytes = formalPlanPath ? readFileSync(formalPlanPath) : null;
const formalPlan = formalPlanBytes ? JSON.parse(formalPlanBytes) : null;
const idleReferencePid = process.env.ATARI_BROWSER_IDLE_REFERENCE_PID === undefined
  ? undefined : Number(process.env.ATARI_BROWSER_IDLE_REFERENCE_PID);
assert(calibrationReceipt === undefined || calibrationReceipt.length > 0);
assert(!(engineeringOnly && calibrationReceipt), 'Choose engineering calibration or its independent confirmation');
assert(!formalPlan || (!engineeringOnly && !calibrationReceipt && idleReferencePid !== undefined));
assert(bracketReceipt === undefined || engineeringOnly, 'A prior bracket is only for engineering calibration');
assert(idleReferencePid === undefined || (Number.isSafeInteger(idleReferencePid) && idleReferencePid > 1));
const measuredProfile = engineeringOnly || calibrationReceipt !== undefined || formalPlan !== null;
const selectedBytes = calibrationReceipt ? readFileSync(calibrationReceipt) : null;
const selectedCalibration = selectedBytes ? JSON.parse(selectedBytes) : null;
const calibrationLevel = Number(process.env.ATARI_BROWSER_CALIBRATION_LEVEL ?? 5);
assert(Number.isInteger(calibrationLevel) && calibrationLevel >= 1 && calibrationLevel <= 5);
const arena = 'artifacts/atari-go-2027/arena';
const approvedBudgets = new Map([[1, 100], [2, 250], [3, 500], [4, 1000], [5, 2000]]);
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const assets = readJson(join(assetsRoot, 'release.json'));
const worker = 'atari-go.worker.js';
const glue = 'wasm/pkg/atari_go_ai.js';
const wasm = 'wasm/pkg/atari_go_ai_bg.wasm';
assert.match(expectedRevision, /^[a-f0-9]{64}$/);
assert.equal(assets.revision, expectedRevision);
if (formalPlan) {
  assert.equal(formalPlan.revision, expectedRevision);
  assert.equal(formalPlan.calibration.level, calibrationLevel);
  assert.equal(formalPlan.calibration.quotaPercent, 24);
  assert.equal(formalPlan.calibration.periodUSec, 20_000);
  assert.deepEqual(formalPlan.calibration.developmentRange, [16, 24]);
  assert.equal(formalPlan.validation.decisions, 400);
}
assert.deepEqual(Object.keys(assets.files), [worker, glue, wasm]);
assert.equal(sha256(JSON.stringify(assets.files)), assets.revision);
const bytes = Object.fromEntries(Object.entries(assets.files).map(([name, hash]) => {
  const blob = readFileSync(join(assetsRoot, assets.revision, name));
  assert.equal(sha256(blob), hash, name);
  return [name, blob];
}));
const releaseRoute = '/ai/atari-go/' + assets.revision;
const workerPath = releaseRoute + '/' + worker;
const wasmPath = releaseRoute + '/' + wasm;
const gluePath = releaseRoute + '/' + glue;
const requests = [];

const commitment = readJson(join(arena, 'openings-commitment.json'));
function publishedOpenings(partition, start, count) {
  const document = readCommitted(join(arena, partition + '.json'), commitment, partition);
  assert.equal(document.rulesVersion, 'crjm-2027');
  const result = document.openings.slice(start, start + count).map((opening) => {
    const state = replay(opening.moves);
    assert(!state.terminal);
    return { family: opening.family, moves: opening.moves, seed: opening.seed, legal: legal(state) };
  });
  assert.equal(new Set(result.map(({ family }) => family)).size, count);
  return result;
}
let openings = measuredProfile ? [] : publishedOpenings('validation', 0, 40);

const metadata = JSON.parse(execFileSync('abh', ['--json', 'session', 'show', session], { encoding: 'utf8' }));
assert.equal(metadata.status, 'running');
assert(['research', 'temporary'].includes(metadata.profile));
assert(Number.isSafeInteger(metadata.pid));
const endpoint = new URL(metadata.cdp_url);
assert.equal(endpoint.hostname, '127.0.0.1');
assert(['http:', 'ws:'].includes(endpoint.protocol));

const browserBundle = execFileSync(process.env.CRJM_GATE_BUN || 'bun', ['build', 'scripts/atari-go-browser/page.ts',
  '--target=browser', '--define', 'CRJM_BUILT_ATARI_WORKER=' + JSON.stringify(workerPath)],
{ cwd: browserSourceRoot, maxBuffer: 8 * 1024 * 1024 });
const trap = `
const original = WebAssembly.instantiateStreaming;
WebAssembly.instantiateStreaming = async (...args) => {
  const result = await original(...args);
  const exports = { ...result.instance.exports, best_move() {
    self.postMessage({ probe: 'injected-runtime-trap' });
    throw new WebAssembly.RuntimeError('injected runtime trap');
  }};
  return { ...result, instance: { exports } };
};
await import(${JSON.stringify(workerPath)});
`;
const stalledWorker = "self.postMessage({ type: 'ready', usedWasm: true });";
const noWasmBase = '/no-wasm' + releaseRoute;
const files = new Map([
  ['/', ['text/html', '<!doctype html><meta charset="utf-8"><title>Atari Go worker probe</title><script type="module" src="/probe.js"></script>']],
  ['/probe.js', ['text/javascript', browserBundle]],
  [workerPath, ['text/javascript', bytes[worker]]],
  [wasmPath, ['application/wasm', bytes[wasm]]],
  [gluePath, ['text/javascript', bytes[glue]]],
  [noWasmBase + '/' + worker, ['text/javascript', bytes[worker]]],
  ['/trap.js', ['text/javascript', trap]],
  ['/stall.js', ['text/javascript', stalledWorker]],
]);
const server = createServer((request, response) => {
  const path = request.url;
  const file = files.get(path);
  const status = file && request.method === 'GET' ? 200 :
    path === '/offline/move' && request.method === 'POST' ? 503 : 404;
  requests.push({ path, method: request.method, status });
  response.writeHead(status, { 'content-type': status === 200 ? file[0] : 'text/plain', 'cache-control': 'no-store' });
  response.end(status === 200 ? file[1] : 'Test route unavailable');
});

function percentile(values, percentile) {
  return values.length ? [...values].sort((a, b) => a - b)[Math.ceil(values.length * percentile) - 1] : null;
}

function summarize(rows, level, budgetMs) {
  assert(rows.every((row) => row.level === level && row.timeBudgetMs === budgetMs &&
    row.deadlineMs === budgetMs + 250), 'Production UI budgets must match the approved plan');
  const results = rows.filter((row) => row.usedWasm === true && row.actualLevel === row.level && row.legal &&
    [row.directWasmMs, row.workerElapsedMs, row.roundTripMs].every((value) => Number.isFinite(value) && value >= 0));
  const stats = {
    budgetMs, uiDeadlineMs: budgetMs + 250, samples: rows.length, valid: results.length,
    directWasmP95Ms: percentile(results.map((row) => row.directWasmMs), 0.95),
    workerElapsedP95Ms: percentile(results.map((row) => row.workerElapsedMs), 0.95),
    roundTripP95Ms: percentile(results.map((row) => row.roundTripMs), 0.95),
    roundTripMaxMs: Math.max(...rows.map((row) => row.roundTripMs)),
  };
  return { ...stats, pass: results.length === openings.length &&
    stats.directWasmP95Ms <= budgetMs + 100 && stats.workerElapsedP95Ms <= budgetMs + 100 &&
    stats.roundTripP95Ms <= budgetMs + 150 && stats.roundTripMaxMs < stats.uiDeadlineMs };
}

function throughput(normal, slow, cases, repetitions) {
  const keys = ({ move, nodes, depth }) => [move, nodes, depth];
  const signatures = [normal, slow].map(({ results }) => results.map(keys));
  const identical = JSON.stringify(signatures[0]) === JSON.stringify(signatures[1]) &&
    signatures[0].length === cases.length * repetitions &&
    signatures[0].every(([move, nodes, depth], index) =>
      Number.isInteger(move) && Number.isSafeInteger(nodes) && nodes > 0 && Number.isInteger(depth) &&
      JSON.stringify(signatures[0][index]) === JSON.stringify(signatures[0][index % cases.length]));
  const nodes = normal.results.reduce((sum, row) => sum + row.nodes, 0);
  const normalMs = normal.elapsedMs;
  const slowMs = slow.elapsedMs;
  const slowdown = slowMs / normalMs;
  const throttles = ({ usage }) => Number(usage.match(/^nr_throttled (\d+)$/m)?.[1]);
  const throttledPeriods = Object.fromEntries([['normal', normal], ['slow', slow]].map(([profile, batch]) =>
    [profile, throttles(batch.cpu.after) - throttles(batch.cpu.before)]));
  return { method: 'identical-finished-search-queue', level: calibrationLevel, repetitions, jobs: signatures[0].length, identical,
    cases: cases.map(({ family, seed, moves }, i) => ({ family, seed, moves, ...normal.results[i] })),
    sequenceSha256: signatures.map((values) => sha256(JSON.stringify(values))),
    nodes, normalMs, slowMs, normalNodesPerMs: nodes / normalMs, slowNodesPerMs: nodes / slowMs,
    slowdown, throttledPeriods,
    pass: identical && normalMs >= 1000 && slowdown >= 4 && slowdown <= 4.5 &&
      throttledPeriods.normal === 0 && throttledPeriods.slow > 0 };
}

function timedNodeRates(normal, slow, budgetMs) {
  assert.equal(normal.length, slow.length);
  const pairs = normal.map((fast, i) => {
    const reduced = slow[i];
    for (const key of ['family', 'level', 'seed', 'position', 'toPlay', 'timeBudgetMs']) {
      assert.equal(fast[key], reduced[key], 'Jobs must match on ' + key);
    }
    return [fast, reduced];
  }).filter((pair) => pair.every((row) => row.usedWasm && row.legal && row.actualLevel === row.level &&
    Number.isSafeInteger(row.nodes) && row.nodes > 0 && row.workerElapsedMs >= budgetMs / 2));
  if (!pairs.length) return { pairs: 0 };
  const rate = (index) => pairs.reduce((sum, pair) => sum + pair[index].nodes, 0) /
    pairs.reduce((sum, pair) => sum + pair[index].workerElapsedMs, 0);
  const normalNodesPerMs = rate(0);
  const slowNodesPerMs = rate(1);
  return { pairs: pairs.length, normalNodesPerMs, slowNodesPerMs, slowdown: normalNodesPerMs / slowNodesPerMs };
}

const report = { schema: 1, startedAt: new Date().toISOString(), assets,
  assetsRoot, browserSourceRoot, mode: formalPlan ? 'formal-browser-confirmation' : engineeringOnly ? 'fixed-work-calibration'
    : calibrationReceipt ? 'confirmed-browser-gate' : 'browser-gate',
  partition: { name: 'validation', ...commitment.partitions.validation },
  browser: null, node: process.version, cpuModel: cpus()[4].model, openings, profiles: {}, requests,
  probeFiles: Object.fromEntries(['run.sh', 'probe.mjs', 'page.ts', 'cpu.mjs', 'calibration.mjs'].map((name) =>
    [name, sha256(readFileSync(name === 'page.ts'
      ? join(browserSourceRoot, 'scripts/atari-go-browser/page.ts') : new URL(name, import.meta.url)))])),
};
let browser;
let context;
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.connectOverCDP(endpoint.href);
  report.browser = { version: browser.version(), profile: metadata.profile, product: 'Chromium' };
  context = await browser.newContext({ serviceWorkers: 'block' });
  await context.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin);
  if (measuredProfile) await page.bringToFront();
  await page.waitForFunction(() => !!globalThis.atariProbe);
  report.browser.userAgent = await page.evaluate(() => navigator.userAgent);
  report.browser.visibility = await page.evaluate(() => document.visibilityState);
  if (measuredProfile) assert.equal(report.browser.visibility, 'visible');
  const pid = await identifyRenderer(browser, page, metadata.pid);
  const quota = await isolateRenderer(pid, 4);
  let idleReference;
  if (idleReferencePid !== undefined) {
    const policy = execFileSync('chrt', ['--pid', String(idleReferencePid)], { encoding: 'utf8' });
    const status = readFileSync(`/proc/${idleReferencePid}/status`, 'utf8');
    const group = readFileSync(`/proc/${idleReferencePid}/cgroup`, 'utf8').trim();
    const rendererGroup = readFileSync(`/proc/${pid}/cgroup`, 'utf8').trim();
    assert.match(policy, /SCHED_IDLE/);
    assert.match(status, /^Cpus_allowed_list:\s+4$/m);
    assert.notEqual(group, rendererGroup);
    idleReference = { pid: idleReferencePid, policy: 'SCHED_IDLE', cpus: '4', cgroup: group };
    if (formalPlan) {
      assert.equal(group.slice(0, group.lastIndexOf('/')), rendererGroup.slice(0, rendererGroup.lastIndexOf('/')));
      const idleFlag = readFileSync(join('/sys/fs/cgroup', group.slice(3), 'cpu.idle'), 'utf8').trim();
      assert.equal(idleFlag, '1');
      idleReference.cpuIdle = Number(idleFlag);
    }
  }

  const glueDigest = await page.evaluate(async (path) => {
    const response = await fetch(path);
    if (!response.ok) throw new Error('Published glue was unavailable');
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await response.arrayBuffer()));
    return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
  }, gluePath);
  assert.equal(glueDigest, assets.files[glue]);

  // One cold move after the ready message. All remaining moves use a ready worker.
  const call = (method, ...args) => page.evaluate(async ([name, input]) => globalThis.atariProbe[name](...input), [method, args]);
  let fixedNormal;
  let fixedSlow;
  let slowPercent = 24;
  if (measuredProfile) {
    const selected = selectedCalibration;
    if (selected) {
      assert.equal(selected.mode, 'fixed-work-calibration');
      assert.equal(selected.pass, true);
      assert.equal(selected.assets.revision, assets.revision);
      assert.equal(selected.engineering.level, calibrationLevel);
      assert.equal(selected.engineering.idleReference?.policy, idleReference?.policy);
      assert.equal(selected.browser.version, report.browser.version);
      const accepted = selected.engineering.comparisons.slice(-2);
      assert.equal(accepted.length, 2);
      assert(accepted.every((result) => result.pass && result.percent === selected.engineering.percent));
    }
    const cases = publishedOpenings('development', formalPlan ? 16 : engineeringOnly ? 0 : 8, 8);
    report.engineering = { partition: { name: 'development', ...commitment.partitions.development },
      level: calibrationLevel, cases, idleReference,
      selectedReceiptSha256: selectedBytes ? sha256(selectedBytes) : null,
      formalPlanSha256: formalPlanBytes ? sha256(formalPlanBytes) : null };
    let priorBracket;
    if (bracketReceipt) {
      const priorBytes = readFileSync(bracketReceipt);
      const prior = JSON.parse(priorBytes);
      assert.equal(prior.mode, 'fixed-work-calibration');
      assert.equal(prior.assets.revision, assets.revision);
      assert.equal(prior.engineering.level, calibrationLevel);
      assert.equal(prior.engineering.idleReference?.policy, idleReference?.policy);
      assert.deepEqual(prior.engineering.cases, cases);
      const runs = prior.engineering.comparisons.filter(({ identical }) => identical);
      const brackets = runs.filter(({ slowdown }) => slowdown > 4.5).flatMap(({ percent: lower }) =>
        runs.filter(({ percent, slowdown }) => percent > lower && slowdown < 4)
          .map(({ percent: upper }) => ({ lower, upper })));
      brackets.sort((a, b) => (a.upper - a.lower) - (b.upper - b.lower));
      priorBracket = brackets[0];
      assert(priorBracket, 'The earlier receipt does not bracket the target slowdown');
      report.engineering.priorBracket = { ...priorBracket, sha256: sha256(priorBytes) };
    }
    if (engineeringOnly) {
      report.partition = report.engineering.partition;
      report.openings = cases;
    }
    await browser.startTracing(page, { categories: ['blink.user_timing', 'v8.wasm', 'disabled-by-default-v8.wasm'] });
    try {
      const result = await calibrateFixedWork({
        call, quota, mark: (phase) => page.evaluate((name) => performance.mark('crjm-fixed:' + name).name, phase),
        cases, level: calibrationLevel, workerPath, throughput,
        fixedPercent: formalPlan ? 24 : selected?.engineering.percent, priorBracket,
        idleReferencePid, report: report.engineering, formalConfirmation: formalPlan !== null,
      });
      fixedNormal = result.normal;
      fixedSlow = result.slow;
      report.throughput = result.stats;
      slowPercent = result.percent;
    } finally {
      const trace = JSON.parse((await browser.stopTracing()).toString());
      const events = trace.traceEvents.filter((event) => event.pid === pid && typeof event.name === 'string');
      const marks = events.filter((event) => event.name.startsWith('crjm-fixed:'))
        .map(({ name, ts }) => ({ name: name.slice(11), traceUs: ts }));
      const compilation = events.filter((event) => /liftoff|turbofan|tier.?up|wasm.*compil|compil.*wasm/i.test(event.name))
        .map(({ name, ts, tid, dur }) => ({ name, traceUs: ts, tid, durationUs: dur ?? null }));
      const measuring = marks.filter(({ name }) => name.endsWith(':measure:start')).map((start) => {
        const finish = marks.find(({ name }) => name === start.name.replace(/:start$/, ':end'));
        return { batch: start.name.replace(/:measure:start$/, ''), compilationEvents: finish
          ? compilation.filter(({ traceUs }) => traceUs >= start.traceUs && traceUs <= finish.traceUs).length
          : null };
      });
      report.engineering.v8 = { marks, compilation, measuring };
    }
  } else {
    const fixedCases = openings.slice(0, 8);
    let repetitions = 1;
    async function calibrationBatch(percent, increaseRepetitions = false) {
      quota.setQuota(percent);
      const ready = await call('startWorker', workerPath);
      assert.equal(ready.usedWasm, true, 'Calibration worker must load production WASM');
      // Give each fresh worker the same opening sequence before timing the queue.
      await call('fixedWork', fixedCases, 1, calibrationLevel);
      for (;;) {
        const before = quota.snapshot();
        const batch = await call('fixedWork', fixedCases, repetitions, calibrationLevel);
        const after = quota.snapshot();
        if (!increaseRepetitions || batch.elapsedMs >= 1000 || repetitions === 512) {
          return { ...batch, cpu: { before, after } };
        }
        repetitions = Math.min(512, Math.max(repetitions * 2,
          Math.ceil(repetitions * 1250 / Math.max(batch.elapsedMs, 1))));
      }
    }

    report.calibrationAttempts = [];
    try {
      fixedNormal = await calibrationBatch(null, true);
      for (let attempt = 0; attempt < 4; attempt++) {
        fixedSlow = await calibrationBatch(slowPercent);
        report.throughput = throughput(fixedNormal, fixedSlow, fixedCases, repetitions);
        const { slowdown, pass, identical } = report.throughput;
        report.calibrationAttempts.push({ percent: slowPercent, cpu: fixedSlow.cpu, slowdown, pass, identical });
        console.log(JSON.stringify({ calibrationLevel, quotaPercent: slowPercent, slowdown, throughputPass: pass }));
        if (pass || !identical || !Number.isFinite(slowdown)) break;
        // Linux quota limits CPU time. The observed speed may also vary with CPU frequency.
        const adjusted = Math.max(15, Math.min(40, Math.round(slowPercent * slowdown / 4.2)));
        if (report.calibrationAttempts.some(({ percent }) => percent === adjusted) || attempt === 3) break;
        slowPercent = adjusted;
      }
    } catch (error) {
      report.calibrationError = String(error);
      slowPercent = report.calibrationAttempts.at(-1)?.percent ?? slowPercent;
      console.error(error);
    }
  }

  if (engineeringOnly) {
    report.assetsVerified = [workerPath, wasmPath, gluePath].every((path) =>
      requests.some((entry) => entry.path === path && entry.status === 200));
    report.pageErrors = errors;
    report.pass = report.assetsVerified && report.throughput?.pass === true && !errors.length;
  } else {
    if (calibrationReceipt || formalPlan) {
      openings = publishedOpenings('validation', 0, 40);
      report.openings = openings;
    }
    for (const [profile, percent, fixed] of [['normal', null, fixedNormal], ['slow', slowPercent, fixedSlow]]) {
      const before = quota.setQuota(percent);
      const ready = await call('startWorker', workerPath);
      assert.equal(ready.usedWasm, true, 'Production worker must initialize production WASM');
      const result = {
        cpu: { before },
        ready,
        coldMove: await call('sample', openings[0], 5),
        latency: {},
        fixedWork: fixed ? {
          cpu: fixed.cpu, elapsedMs: fixed.elapsedMs, jobs: fixed.results.length,
          workerElapsedMaxMs: Math.max(...fixed.results.map((row) => row.elapsedMs)),
        } : null,
      };
      report.profiles[profile] = result;
      for (const [level, budgetMs] of approvedBudgets) {
        const rows = await call('measure', workerPath, openings, level);
        result.latency[level] = { summary: summarize(rows, level, budgetMs), rows };
        console.log(JSON.stringify({ profile, level, ...result.latency[level].summary }));
      }
      result.cpu.after = quota.snapshot();
    }

    report.timedNodeRates = Object.fromEntries([...approvedBudgets].map(([level, budgetMs]) =>
      [level, timedNodeRates(report.profiles.normal.latency[level].rows, report.profiles.slow.latency[level].rows, budgetMs)]));
    report.faults = [];
    const faultProfiles = calibrationReceipt || formalPlan ? [['normal', null], ['slow', slowPercent]] : [['normal', null]];
    for (const [profile, percent] of faultProfiles) {
      quota.setQuota(percent);
      for (const [kind, path] of [['no-wasm', noWasmBase + '/' + worker], ['runtime-trap', '/trap.js'],
        ['timeout', '/stall.js'], ['remote-503', workerPath]]) {
        const result = await call('fault', openings[0], kind, path);
        const decision = result.decision;
        result.pass = decision !== null && result.legal && decision.effectiveLevel === 5 &&
          (kind === 'remote-503'
            ? decision.engine === 'rust-wasm' && decision.path === 'engine' && result.elapsedMs < 5000
            : decision.engine === 'ts-fallback' && decision.assisted &&
              (kind === 'timeout'
                ? decision.path === 'fallback-timeout' && result.workerCount === 2 && result.retryLegal &&
                  result.retry?.engine === 'rust-wasm' && result.retry.effectiveLevel === 5 &&
                  result.retryElapsedMs < result.deadlineMs
                : decision.path === 'engine' && result.elapsedMs < 2250)) &&
          (kind !== 'runtime-trap' || result.injections.includes('injected-runtime-trap'));
        report.faults.push({ profile, ...result });
        console.log(JSON.stringify({ profile, fault: kind, outcome: result.decision, elapsedMs: result.elapsedMs, pass: result.pass }));
      }
    }
    const saw = (path, status) => requests.some((request) => request.path === path && request.status === status);
    report.assetsVerified = [workerPath, wasmPath, gluePath].every((path) => saw(path, 200)) &&
      saw(noWasmBase + '/' + wasm, 404) && saw('/offline/move', 503);
    report.pageErrors = errors;
    if (formalPlan) report.profileClassification = report.throughput?.pass === true ? 'calibrated' : 'stress';
    report.pass = report.assetsVerified && report.throughput?.pass === true && !report.calibrationError && !errors.length &&
      report.faults.every((fault) => fault.pass) &&
      Object.values(report.profiles).every(({ latency, coldMove }) =>
        coldMove.legal && coldMove.usedWasm && coldMove.actualLevel === 5 && coldMove.roundTripMs < coldMove.deadlineMs &&
        Object.values(latency).every(({ summary }) => summary.pass));
  }
  process.exitCode = report.pass ? 0 : 1;
} catch (error) {
  report.error = error.stack ?? String(error);
  report.pass = false;
  process.exitCode = 1;
  console.error(error);
} finally {
  report.finishedAt = new Date().toISOString();
  writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
  try {
    await context?.close();
    await browser?.close();
  } finally {
    server.close();
  }
}
