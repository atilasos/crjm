import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, open, readFile, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';
import { initial, legal, play, RULES } from '../atari-go-matches/referee.mjs';
import { checkReply, lockTiming, moveRequest, proxy, warmN6 } from './acceptance.mjs';

const [session, candidate, revision, modelHash, output, scenario] = process.argv.slice(2);
assert(session && candidate && output && [revision, modelHash].every((hash) => /^[a-f0-9]{64}$/.test(hash)),
  'Use classroom-load.mjs HUB_SESSION FROZEN_PORTAL REVISION MODEL_SHA256 RECEIPT.json [--empty-board]');
assert(scenario === undefined || scenario === '--empty-board');
const emptyBoard = scenario === '--empty-board';
assert.equal(await realpath(candidate), candidate);
assert.equal((await stat(candidate)).mode & 0o222, 0, 'Use the read-only prepared candidate');
const upstream = 'http://127.0.0.1:18101';
const assetRoot = join(candidate, 'dist/ai/atari-go');
const manifest = JSON.parse(await readFile(join(assetRoot, 'release.json'), 'utf8'));
assert.equal(manifest.revision, revision);
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
assert.equal(sha256(JSON.stringify(manifest.files)), revision);
const release = '/ai/atari-go/' + revision;
const workerPath = release + '/atari-go.worker.js';
const wasmPath = release + '/wasm/pkg/atari_go_ai_bg.wasm';
const env = await readFile(join(candidate, 'atari-go.env'), 'utf8');
const tournament = env.match(/^BUN_PUBLIC_TOURNAMENT_SERVER_URL=(\S+)$/m)?.[1];
const hub = JSON.parse(execFileSync('abh', ['--json', 'session', 'show', session], { encoding: 'utf8' }));
assert.equal(hub.status, 'running');
assert(['research', 'temporary'].includes(hub.profile));
assert.equal(new URL(hub.cdp_url).hostname, '127.0.0.1');

const lock = await lockTiming();
const receipt = await open(output, 'wx');
const temp = await mkdtemp(join(tmpdir(), 'crjm-classroom-s3-'));
const report = { schema: 1, mode: 'classroom-s3-private', startedAt: new Date().toISOString(),
  candidate, manifest, upstream, rulesVersion: RULES, schedule: [10, 20, 10, 20, 10, 20],
  opening: emptyBoard ? 'empty-board' : 'human-A9',
  runnerSha256: sha256(await readFile(new URL(import.meta.url))),
  bursts: [], pass: false };
let portal;
let browser;
let origin;
const users = new Set();

async function startPortal() {
  portal = spawn(process.env.CRJM_GATE_BUN || 'bun', ['src/index.ts'], {
    cwd: candidate,
    env: { PATH: process.env.PATH, NODE_ENV: 'production', PORT: '0',
      CRJM_BIND_HOST: '127.0.0.1', CRJM_COOKIE_SECURE: 'false',
      CRJM_LEARNER_DB_PATH: join(temp, 'learner.sqlite'), CRJM_SESSION_SECRET: randomUUID(),
      ATARI_GO_AI_URL: upstream, ATARI_GO_MODEL_SHA256: modelHash, ATARI_GO_MODEL_DEVICE: 'cuda',
      ...(tournament ? { BUN_PUBLIC_TOURNAMENT_SERVER_URL: tournament } : {}) },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const reader = createInterface({ input: portal.stdout });
  let timer;
  return new Promise((resolve, reject) => {
    reader.on('line', (line) => {
      const match = line.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) resolve(match[0]);
    });
    portal.once('error', reject);
    portal.once('exit', (code) => reject(new Error('Portal exit ' + code)));
    timer = setTimeout(() => reject(new Error('Portal did not bind')), 15000);
  }).finally(() => clearTimeout(timer));
}

async function newStudent() {
  const context = await browser.newContext({
    locale: 'pt-PT', viewport: { width: 1024, height: 768 }, serviceWorkers: 'block',
  });
  try {
    context.setDefaultTimeout(20000);
    const writes = [];
    await context.route('**/*', (route) => {
      const { method, url } = { method: route.request().method(), url: route.request().url() };
      if (new URL(url).origin !== origin) return route.abort();
      if (method === 'GET' || method === 'HEAD' || (method === 'POST' && url === origin + proxy + '/move'))
        return route.continue();
      writes.push({ method, pathname: new URL(url).pathname });
      return route.abort();
    });
    const auth = await context.request.get(origin + '/api/auth/session');
    assert(auth.ok());
    const { userId } = await auth.json();
    assert(userId && !users.has(userId), 'An independent anonymous learner is required per session');
    users.add(userId);
    const page = await context.newPage();
    const seenWorkers = [];
    const errors = [];
    page.on('worker', (worker) => seenWorkers.push(new URL(worker.url()).pathname));
    page.on('pageerror', (error) => errors.push(error.message));
    const [wasm] = await Promise.all([
      context.waitForEvent('response', (response) => response.url() === origin + wasmPath),
      page.goto(origin + '/#/atari-go'),
    ]);
    assert(wasm.ok());
    assert.deepEqual([...new Set(seenWorkers)], [workerPath]);
    await page.getByRole('button', { name: /^N6,/ }).click();
    assert.equal(await page.getByRole('button', { name: /^N6,/ }).getAttribute('aria-pressed'), 'true');
    return { context, page, errors, writes };
  } catch (error) {
    await context.close();
    throw error;
  }
}

const coord = (point) => 'ABCDEFGHI'[point % 9] + (9 - Math.floor(point / 9));

async function openMove(student, identity) {
  const { page, errors, writes } = student;
  const incoming = page.waitForResponse((response) => response.url() === origin + proxy + '/move', { timeout: 8000 });
  incoming.catch(() => {});
  const [http, board] = await Promise.all([
    incoming,
    page.evaluate((empty) => new Promise((resolve) => {
      const arena = document.querySelector('.game-container');
      const started = performance.now();
      const colour = empty ? 'to-black' : 'from-white';
      const marker = () => arena.querySelector(`button:has(.${colour}.ring-yellow-400)`);
      const observer = new MutationObserver(() => {
        const stone = marker();
        if (!stone) return;
        clearTimeout(timeout);
        observer.disconnect();
        resolve({ move: stone.getAttribute('aria-label'), elapsedMs: performance.now() - started });
      });
      const timeout = setTimeout(() => {
        observer.disconnect();
        resolve({ move: null, elapsedMs: performance.now() - started });
      }, 7500);
      observer.observe(arena, { childList: true, subtree: true, attributes: true });
      const trigger = empty
        ? Array.from(document.querySelectorAll('button')).find((button) => button.textContent.trim() === 'Brancas (2.º)')
        : arena.querySelector('button[aria-label="A9"]');
      trigger.click();
    }), emptyBoard),
  ]);
  const reply = await http.json();
  const status = http.status();
  const request = http.request();
  assert.equal(request.method(), 'POST');
  const state = emptyBoard ? initial() : play(initial(), 0);
  assert.deepEqual(request.postDataJSON(), moveRequest(state));
  const timing = request.timing();
  let acceptanceError = null;
  if (status === 200) {
    try {
      checkReply(status, reply, state, identity);
      assert.equal(board.move, coord(reply.move));
    } catch (error) {
      acceptanceError = error.message;
    }
  }
  const visible = await page.getByText(/^IA pronta • /).innerText();
  const effective = visible.includes('Treino assistido') ? 'assisted'
    : visible.includes('WASM · N5') && visible.includes('Nível efetivo N5 (escolhido N6)') ? 5
      : visible.includes('Rede neural · ' + identity.deviceName) &&
        visible.includes('Modelo ' + identity.modelHash.slice(0, 8)) ? 6 : null;
  return { status, error: status === 200 ? acceptanceError : (reply.error ?? reply.detail ?? 'missing HTTP error'),
    serverSims: status === 200 ? reply.stats?.sims : null,
    serverElapsedMs: status === 200 ? reply.stats?.elapsedMs : null,
    httpMs: timing.responseEnd, startedAtMs: timing.startTime, uiMs: board.elapsedMs,
    renderedMove: board.move, legal: legal(state).some((point) => coord(point) === board.move),
    effective, writes, pageErrors: errors };
}

function percentile95(values) {
  const ordered = values.toSorted((a, b) => a - b);
  return ordered.length ? ordered[Math.ceil(ordered.length * .95) - 1] : null;
}

function summarize(rows) {
  const accepted = rows.filter(({ status }) => status === 200);
  const rejected = rows.filter(({ status }) => status === 429);
  const other = rows.filter(({ status }) => status !== 200 && status !== 429);
  const responseCutoff = Math.min(...accepted.map(({ startedAtMs, httpMs }) => startedAtMs + httpMs));
  const starts = rows.map(({ startedAtMs }) => startedAtMs).filter(Number.isFinite);
  const arrivalSpreadMs = starts.length ? Math.max(...starts) - Math.min(...starts) : null;
  const arrivalsBeforeFirstAcceptedFinished = accepted.length
    ? rows.filter(({ startedAtMs }) => startedAtMs < responseCutoff).length : 0;
  const counts = { http200: accepted.length, http429: rejected.length, other: other.length,
    wasmn5: rows.filter(({ effective }) => effective === 5).length,
    assisted: rows.filter(({ effective }) => effective === 'assisted').length };
  const n6HttpP95Ms = percentile95(accepted.map(({ httpMs }) => httpMs));
  const fallbackUiP95Ms = percentile95(rejected.map(({ uiMs }) => uiMs));
  const admission429 = rejected.filter(({ error }) => error === 'inferência ocupada').length;
  return { counts, n6HttpP95Ms, fallbackUiP95Ms, admission429,
    http429P95Ms: percentile95(rejected.map(({ httpMs }) => httpMs)), arrivalSpreadMs, arrivalsBeforeFirstAcceptedFinished,
    pass: accepted.length > 0 && rejected.length > 0 && !other.length && admission429 === rejected.length &&
      arrivalsBeforeFirstAcceptedFinished === rows.length && n6HttpP95Ms <= 2300 && fallbackUiP95Ms <= 5000 &&
      rows.every(({ status, error, effective, legal: valid, httpMs, writes, pageErrors }) =>
        valid && httpMs > 0 && !writes.length && !pageErrors.length &&
        (status === 200 ? error === null && effective === 6 : effective === 5)) };
}

async function burst(count, identity) {
  const students = [];
  try {
    for (let first = 0; first < count; first += 4) {
      const progress = await Promise.allSettled(Array.from({ length: Math.min(4, count - first) }, newStudent));
      students.push(...progress.filter(({ status }) => status === 'fulfilled').map(({ value }) => value));
      const failure = progress.find(({ status }) => status === 'rejected');
      if (failure) throw failure.reason;
    }
    const outcomes = await Promise.allSettled(students.map((student) => openMove(student, identity)));
    const rows = outcomes.map((row) => row.status === 'fulfilled' ? row.value : {
      status: null, error: row.reason.message, httpMs: null, startedAtMs: null,
      effective: null, legal: false, writes: [], pageErrors: [],
    });
    return { sessions: count, ...summarize(rows), rows };
  } finally {
    await Promise.all(students.map(({ context }) => context.close()));
  }
}

try {
  origin = await startPortal();
  for (const [name, digest] of Object.entries(manifest.files)) {
    const response = await fetch(origin + release + '/' + name, { redirect: 'error' });
    assert(response.ok);
    assert.equal(sha256(Buffer.from(await response.arrayBuffer())), digest);
  }
  browser = await chromium.connectOverCDP(hub.cdp_url);
  report.chromium = browser.version();
  const primer = await newStudent();
  try {
    report.n6 = await warmN6(primer.page, { modelHash, device: 'cuda' });
  } finally {
    await primer.context.close();
  }
  for (const count of report.schedule) {
    const result = await burst(count, report.n6.identity);
    report.bursts.push(result);
    console.log(JSON.stringify({ sessions: count, counts: result.counts, arrivalSpreadMs: result.arrivalSpreadMs,
      http200P95Ms: result.n6HttpP95Ms, fallbackUiP95Ms: result.fallbackUiP95Ms, pass: result.pass }));
  }
  report.distinctAnonymousSessions = users.size;
  report.pass = report.bursts.every(({ pass }) => pass);
  process.exitCode = report.pass ? 0 : 1;
} catch (error) {
  report.error = error.stack;
  throw error;
} finally {
  try {
    if (browser) await browser.close();
    if (portal?.pid && portal.exitCode === null && portal.signalCode === null) {
      const stopped = once(portal, 'exit');
      portal.kill();
      await stopped;
    }
    await rm(temp, { recursive: true, force: true });
    report.finishedAt = new Date().toISOString();
    await receipt.writeFile(JSON.stringify(report, null, 2) + '\n');
  } finally {
    await receipt.close();
    await lock.close();
  }
}
