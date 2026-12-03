import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

const cpuDirectory = '/sys/devices/system/cpu/cpu4';
const minimumNormalMs = 2000;
const warmBlocks = 3;
const repetitionsPerWarmBlock = 8;
const settleRepetitions = 6;
const maximumWarmCpuRatio = 1.2;
const lowerRatio = 4;
const upperRatio = 4.5;
const targetRatio = 4.2;

function read(path) {
  try {
    return readFileSync(path, 'utf8').trim();
  } catch (error) {
    if (['ENOENT', 'EAGAIN', 'EIO', 'EACCES', 'ENODEV', 'ESRCH'].includes(error.code)) return null;
    throw error;
  }
}

function counters(usage) {
  return Object.fromEntries(usage.split('\n').map((line) => {
    const [key, value] = line.split(' ');
    return [key, Number(value)];
  }));
}

function cpuSample() {
  const values = read('/proc/stat').split('\n').filter((row) => /^cpu[45]\s/.test(row));
  return {
    atMs: performance.now(),
    requestedKHz: Number(read(`${cpuDirectory}/cpufreq/scaling_cur_freq`)) || null,
    averageKHz: Number(read(`${cpuDirectory}/cpufreq/cpuinfo_avg_freq`)) || null,
    counters: values,
  };
}

function threadSample(pid) {
  const tasks = `/proc/${pid}/task`;
  const threads = {};
  for (const id of readdirSync(tasks)) {
    const schedule = read(`${tasks}/${id}/schedstat`);
    if (schedule === null) continue;
    const [cpuNs, schedulerWaitNs, slices] = schedule.split(' ').map(Number);
    threads[id] = { name: read(`${tasks}/${id}/comm`), cpuNs, schedulerWaitNs, slices };
  }
  return threads;
}

function competitors(pid) {
  return execFileSync('ps', ['-eLo', 'pid,tid,psr,pcpu,comm', '--sort=-pcpu'], { encoding: 'utf8' })
    .split('\n').map((line) => line.trim().split(/\s+/, 5))
    .filter(([owner, , core]) => Number(owner) !== pid && (core === '4' || core === '5')).slice(0, 10);
}

function topology() {
  return {
    governor: read(`${cpuDirectory}/cpufreq/scaling_governor`),
    driver: read(`${cpuDirectory}/cpufreq/scaling_driver`),
    energyPreference: read(`${cpuDirectory}/cpufreq/energy_performance_preference`),
    minimumKHz: Number(read(`${cpuDirectory}/cpufreq/scaling_min_freq`)) || null,
    maximumKHz: Number(read(`${cpuDirectory}/cpufreq/scaling_max_freq`)) || null,
    siblings: read(`${cpuDirectory}/topology/thread_siblings_list`),
    perfEventParanoid: Number(read('/proc/sys/kernel/perf_event_paranoid')),
  };
}

async function timedBatch({ call, quota, mark, cases, level, repetitions, name, idleReferencePid }) {
  const before = quota.snapshot();
  const threadsBefore = threadSample(before.pid);
  const samples = [cpuSample()];
  const watcher = setInterval(() => samples.push(cpuSample()), 125);
  await mark(name + ':measure:start');
  const idleCpuNs = () => idleReferencePid === undefined ? null
    : Number(readFileSync(`/proc/${idleReferencePid}/schedstat`, 'utf8').split(' ')[0]);
  const idleStart = idleCpuNs();
  const started = performance.now();
  try {
    const batch = await call('fixedWork', cases, repetitions, level);
    const driverMs = performance.now() - started;
    const idleEnd = idleCpuNs();
    await mark(name + ':measure:end');
    const after = quota.snapshot();
    const threadsAfter = threadSample(after.pid);
    const start = counters(before.usage);
    const end = counters(after.usage);
    return {
      ...batch,
      cpu: { before, after },
      telemetry: { driverMs, samples, threadsBefore, threadsAfter,
        rendererCpuMs: (end.usage_usec - start.usage_usec) / 1000,
        idleReferenceCpuMs: idleEnd === null ? null : (idleEnd - idleStart) / 1e6,
        throttledMs: (end.throttled_usec - start.throttled_usec) / 1000,
        periods: end.nr_periods - start.nr_periods,
        competingThreads: competitors(after.pid) },
    };
  } finally {
    clearInterval(watcher);
  }
}

export async function calibrateFixedWork(options) {
  const { call, quota, mark, cases, level, workerPath, throughput, fixedPercent, priorBracket,
    idleReferencePid, report, formalConfirmation } = options;
  report.topology = topology();
  report.warmBlocks = warmBlocks;
  report.repetitionsPerWarmBlock = repetitionsPerWarmBlock;
  report.settleRepetitions = settleRepetitions;
  report.maximumWarmCpuRatio = maximumWarmCpuRatio;
  report.minimumNormalMs = minimumNormalMs;
  report.warmups = [];
  report.batches = [];
  report.comparisons = [];

  async function warm(percent, name) {
    // Let identical work reach an optimized WASM tier before imposing the quota.
    quota.setQuota(null);
    const ready = await call('startWorker', workerPath);
    assert.equal(ready.usedWasm, true);
    await mark(name + ':warm:start');
    const blocks = [];
    for (let index = 0; index < warmBlocks; index += 1) {
      const before = quota.snapshot();
      const hot = await call('fixedWork', cases, repetitionsPerWarmBlock, level);
      const after = quota.snapshot();
      const cpuMs = (counters(after.usage).usage_usec - counters(before.usage).usage_usec) / 1000;
      blocks.push({ jobs: hot.results.length, elapsedMs: hot.elapsedMs, cpuMs });
      await mark(`${name}:warm:block-${index + 1}`);
    }
    await mark(name + ':warm:end');
    quota.setQuota(percent);
    const settled = await call('fixedWork', cases, settleRepetitions, level);
    await mark(name + ':settled');
    const finalCpuCosts = blocks.slice(-2).map(({ cpuMs }) => cpuMs);
    const warmCpuRatio = Math.max(...finalCpuCosts) / Math.min(...finalCpuCosts);
    const warmup = { name, percent, blocks, warmCpuRatio,
      settledJobs: settled.results.length, settledMs: settled.elapsedMs };
    report.warmups.push(warmup);
    assert(warmCpuRatio <= maximumWarmCpuRatio, 'Unthrottled WASM warmup did not stabilize before measurement');
    return warmup;
  }

  let repetitions = 64;
  let index = 0;
  async function measure(percent, resize = false) {
    const name = `fixed-${index++}`;
    const warmup = await warm(percent, name);
    for (;;) {
      const measurement = repetitions;
      const batch = await timedBatch({ call, quota, mark, cases, level, repetitions,
        name: name + '-repetitions-' + repetitions, idleReferencePid });
      report.batches.push({ name, percent, repetitions, elapsedMs: batch.elapsedMs, warmup,
        cpu: batch.cpu, telemetry: batch.telemetry,
        workerElapsedMaxMs: Math.max(...batch.results.map((result) => result.elapsedMs)) });
      if (!resize || batch.elapsedMs >= minimumNormalMs) return batch;
      assert(repetitions < 512, 'Could not size the normal fixed work to at least two seconds');
      repetitions = Math.min(512, Math.max(repetitions + 1,
        Math.ceil(measurement * (minimumNormalMs + 300) / batch.elapsedMs)));
    }
  }

  async function compare(normal, percent) {
    const slow = await measure(percent);
    const stats = throughput(normal, slow, cases, repetitions);
    assert(stats.identical, 'Fixed jobs changed move, nodes, or depth across profiles');
    const result = { ...stats, percent,
      normalRendererCpuMs: normal.telemetry.rendererCpuMs, slowRendererCpuMs: slow.telemetry.rendererCpuMs,
      normalDriverMs: normal.telemetry.driverMs, slowDriverMs: slow.telemetry.driverMs };
    report.comparisons.push(result);
    console.log(JSON.stringify({ percent, ratio: result.slowdown, pass: result.pass,
      normalMs: result.normalMs, slowMs: result.slowMs,
      normalRendererCpuMs: result.normalRendererCpuMs, slowRendererCpuMs: result.slowRendererCpuMs }));
    return { percent, normal, slow, stats: result };
  }

  let normal = await measure(null, true);
  assert(fixedPercent === undefined || (Number.isFinite(fixedPercent) && fixedPercent > 15 && fixedPercent < 96));
  if (formalConfirmation) {
    assert.equal(fixedPercent, 24);
    const first = await compare(normal, fixedPercent);
    normal = await measure(null);
    const second = await compare(normal, fixedPercent);
    report.percent = fixedPercent;
    return { ...second, stats: { ...second.stats,
      pass: first.stats.pass && second.stats.pass && normal.elapsedMs >= minimumNormalMs } };
  }
  let steps = priorBracket ? 20 : 1;
  let lower = priorBracket?.lower ?? 15;
  let upper = priorBracket?.upper ?? 96;
  const bisect = () => Math.floor((Math.round(lower * steps) + Math.round(upper * steps)) / 2) / steps;
  let percent = fixedPercent ?? (priorBracket ? bisect() : 40);
  const explored = new Set();
  for (let attempt = 0; attempt < (fixedPercent === undefined ? 10 : 1); attempt += 1) {
    explored.add(percent);
    const first = await compare(normal, percent);
    let observed = first.stats.slowdown;
    if (first.stats.pass) {
      normal = await measure(null);
      assert(normal.elapsedMs >= minimumNormalMs, 'Independent normal batch completed before two seconds');
      const repeat = await compare(normal, percent);
      if (repeat.stats.pass) {
        report.percent = percent;
        return repeat;
      }
      observed = repeat.stats.slowdown;
    }
    if (fixedPercent !== undefined) break;
    if (observed > upperRatio) lower = Math.max(lower, percent);
    if (observed < lowerRatio) upper = Math.min(upper, percent);
    if (Math.round((upper - lower) * steps) < 2) {
      if (steps !== 1 || lower === 15 || upper === 96) break;
      steps = 20;
    }
    const midpoint = bisect();
    if (lower > 15 && upper < 96) {
      // Once both sides of the target are observed, narrow the actual bracket.
      percent = midpoint;
    } else {
      const prediction = Math.round(percent * observed / targetRatio);
      const next = Math.min(upper - 1, Math.max(lower + 1, prediction));
      percent = !explored.has(next) ? next : midpoint;
    }
    if (explored.has(percent)) break;
  }
  throw new Error('No repeated physically calibrated 4.0–4.5× slowdown on the fixed workload');
}
