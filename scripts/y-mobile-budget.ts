import { chromium, type Page } from 'playwright';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { criarEstadoInicial, aplicarJogada, getJogadasValidas } from '../src/games/y/logic';
import { actionCode, replay } from './y-arena-data';
import type { TacticalCase } from './y-arena-oracle';
import type { YMove } from '../src/games/y/types';

// Run via scripts/run-browser-gate.ts with a dedicated Hub browser already
// isolated in a temporary crjm-y-mobile-*.scope. The caller closes the session.
const endpoint = process.env.HUB_CDP_URL;
const scope = process.env.Y_MOBILE_SCOPE;
const target = process.env.Y_MOBILE_URL;
const output = process.env.Y_MOBILE_REPORT;
const level = Number(process.env.Y_MOBILE_LEVEL ?? 3);
if (!endpoint || !scope || !/^crjm-y-mobile-[a-zA-Z0-9-]+\.scope$/.test(scope) || !target || !output || ![2, 3, 4, 5].includes(level)) {
  throw new Error('Set HUB_CDP_URL, Y_MOBILE_SCOPE, Y_MOBILE_URL and Y_MOBILE_REPORT for the dedicated browser.');
}

const percentile = (values: number[], fraction: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * fraction) - 1]!;
};

function samplePosition(placements: number, seed: number) {
  let state = criarEstadoInicial();
  while (state.colocacoes < placements) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const legal = getJogadasValidas(state);
    const next = aplicarJogada(state, legal[seed % legal.length]!);
    state = next.estado === 'a-jogar' ? next : criarEstadoInicial();
  }
  return state;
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
const quota = (value: string) => execFileSync('systemctl', ['--user', 'set-property', '--runtime', scope, 'CPUQuota=' + value]);
try {
  await page.goto(target);
  const cdp = await browser.newBrowserCDPSession();
  const processes = await cdp.send('SystemInfo.getProcessInfo');
  const pid = processes.processInfo.find(process => process.type === 'browser')?.id;
  if (!pid || !readFileSync('/proc/' + pid + '/cgroup', 'utf8').trimEnd().endsWith('/' + scope)) throw new Error('Wrong browser scope');
  const normal = percentile(await microbenchmark(page), .5);
  let percent = 25;
  let ratio = 0;
  for (let attempt = 0; attempt < 5; attempt++) {
    quota(percent + '%');
    ratio = percentile(await microbenchmark(page), .5) / normal;
    if (ratio >= 3.5 && ratio <= 4.5) break;
    percent = Math.max(5, Math.min(80, Math.round(percent * ratio / 4)));
  }
  if (ratio < 3.5 || ratio > 4.5) throw new Error('Worker slowdown outside calibration interval: ' + ratio);

  // The actual versioned worker URL must come from the client for this release.
  const workerUrl = process.env.Y_WORKER_PATH;
  if (!workerUrl) throw new Error('Set Y_WORKER_PATH to the deployed worker URL path including its revision');
  const phases = { opening: [0,1,2,1,2,0,1,2], midgame: [12,14,16,18,19,21,23,24], endgame: [32,34,36,38,40,42,44,46] };
  const samples: Array<{ phase: string; count: number; seed: number; state: ReturnType<typeof criarEstadoInicial>; expected?: string[] }> = Object.entries(phases).flatMap(([phase, counts]) => counts.map((count, index) => {
    const seed = 98451 + index * 2027 + count;
    return { phase, count, seed, state: samplePosition(count, seed) };
  }));
  const tacticsFile = process.env.Y_MOBILE_TACTICS;
  if (tacticsFile) {
    const lot: { data: TacticalCase[] } = JSON.parse(readFileSync(tacticsFile, 'utf8'));
    for (const test of lot.data) {
      const state = replay(test.actions);
      samples.push({ phase: test.category, count: state.colocacoes, seed: test.seed, state, expected: test.correct });
    }
  }
  const observations = [];
  for (const { phase, count, seed, state, expected } of samples) {
    const measured = await page.evaluate(async ({ state, seed, level, workerUrl }) => {
      const start = performance.now();
      const worker = new Worker(workerUrl, { type: 'module' });
      let ticks = 0;
      const heartbeat = setInterval(() => ticks++, 32);
      try {
        const result = await new Promise<{ bestMove: YMove | null; stats: { nodes: number; workLimit?: number; deadlineReached?: boolean } }>((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error('Y worker timeout')), 5000);
          worker.onmessage = ({ data }) => {
            clearTimeout(timeout);
            if (data.type !== 'result') reject(new Error('Y worker error'));
            else resolve(data.payload);
          };
          worker.onerror = event => { clearTimeout(timeout); reject(new Error(event.message)); };
          worker.postMessage({ type: 'compute', payload: { version: '1.0', requestId: String(seed), mode: 'competitive', gameId: 'y', level, state, seed } });
        });
        return { elapsed: performance.now() - start, ticks, ...result };
      } finally { clearInterval(heartbeat); worker.terminate(); }
    }, { state, seed, level, workerUrl });
    if (!measured.bestMove || aplicarJogada(state, measured.bestMove) === state) throw new Error('Worker returned illegal move');
    const correct = expected ? expected.includes(actionCode(measured.bestMove)) : undefined;
    observations.push({ phase, count, seed, correct, ...measured });
  }
  const timed = observations.filter(o => o.correct === undefined);
  const p95 = percentile(timed.map(s => s.elapsed), .95);
  const completedWorkP10 = Object.fromEntries(Object.keys(phases).map(phase => [phase, percentile(timed.filter(o => o.phase === phase).map(o => o.stats.nodes), .1)]));
  writeFileSync(output, JSON.stringify({ level, runtime: browser.version(), cpu: cpus()[0]?.model, percent, ratio, p95, completedWorkP10, workerUrl, observations }, null, 2));
  if (observations.some(o => o.correct === false)) throw new Error('Mobile tactical gate failed');
  if (p95 >= 2000 || observations.some(o => o.elapsed > 200 && !o.ticks)) throw new Error('Mobile latency or responsiveness gate failed');
} finally {
  try { quota('100%'); } finally { await context.close(); await browser.close(); }
}
