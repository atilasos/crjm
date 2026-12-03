import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { open, readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { initial, play, RULES } from '../atari-go-matches/referee.mjs';
import { checkReply, moveRequest, proxy } from '../atari-go-student-journey/acceptance.mjs';

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  manifest: { type: 'string', default: 'dist/ai/atari-go/release.json' },
  fixture: { type: 'boolean' },
  device: { type: 'string' },
} });
const [portal, session, revision, modelHash, receipt] = positionals;
assert(positionals.length === 5 && [revision, modelHash].every((hash) => /^[a-f0-9]{64}$/.test(hash)),
  'Use verify-public.mjs ORIGIN HUB_SESSION REVISION MODEL_SHA256 RECEIPT.json [--manifest PATH] [--fixture] [--device cpu|cuda]');
const expectedDevice = values.device ?? (values.fixture ? 'cpu' : 'cuda');
assert(['cpu', 'cuda'].includes(expectedDevice), 'Device must be cpu or cuda');
const origin = new URL(portal);
assert.equal(portal, origin.origin, 'Use an origin without a path, query, credentials or trailing slash');
if (values.fixture) {
  assert.equal(expectedDevice, 'cpu', 'The loopback fixture runs on CPU');
  assert(origin.protocol === 'http:' && origin.hostname === '127.0.0.1' && Number(origin.port) > 1024);
} else {
  assert.equal(origin.protocol, 'https:', 'Public verification requires HTTPS');
}
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const manifest = JSON.parse(await readFile(values.manifest, 'utf8'));
const worker = 'atari-go.worker.js';
const glue = 'wasm/pkg/atari_go_ai.js';
const wasm = 'wasm/pkg/atari_go_ai_bg.wasm';
assert.equal(manifest.revision, revision);
assert.deepEqual(Object.keys(manifest.files), [worker, glue, wasm]);
assert.equal(sha256(JSON.stringify(manifest.files)), revision);
const assetUrl = (file) => `${portal}/ai/atari-go/${revision}/${file}`;
const moveUrl = portal + proxy + '/move';
const hub = JSON.parse(execFileSync('abh', ['--json', 'session', 'show', session], { encoding: 'utf8' }));
assert.equal(hub.status, 'running');
assert(['research', 'temporary'].includes(hub.profile));
const cdp = new URL(hub.cdp_url);
assert.equal(cdp.hostname, '127.0.0.1');
assert(['http:', 'ws:'].includes(cdp.protocol));

const report = { schema: 1, mode: values.fixture ? 'loopback-fixture' : 'post-publication',
  origin: portal, revision, startedAt: new Date().toISOString(), selectedLevels: [], assets: {}, pass: false };
const file = await open(receipt, 'wx');
let browser;
let context;
try {
  browser = await chromium.connectOverCDP(cdp.href);
  report.chromium = browser.version();
  context = await browser.newContext({ locale: 'pt-PT', serviceWorkers: 'block' });
  context.setDefaultTimeout(10_000);
  const unexpectedWrites = [];
  await context.route('**/*', (route) => {
    const request = route.request();
    if (new URL(request.url()).origin !== portal) return route.abort();
    if (['GET', 'HEAD'].includes(request.method())) return route.continue();
    if (request.method() === 'POST' && request.url() === moveUrl) return route.continue();
    unexpectedWrites.push({ method: request.method(), pathname: new URL(request.url()).pathname });
    return route.abort();
  });
  const page = await context.newPage();
  const workerUrls = [];
  const pageErrors = [];
  const moves = [];
  page.on('worker', (instance) => workerUrls.push(instance.url()));
  page.on('pageerror', (error) => pageErrors.push(error.message));
  context.on('request', (request) => { if (request.url() === moveUrl) moves.push(request); });

  const dashboardUrl = portal + '/api/learner/dashboard';
  const actualAsset = async (name) => {
    const url = assetUrl(name);
    const response = await context.waitForEvent('response', (item) => item.url() === url);
    assert.equal(response.status(), 200);
    // The tutor may close its worker while Chromium still holds its network response.
    const body = await response.body().catch(() => null);
    return { url, body };
  };
  const [bootstrap, receivedWorker, receivedWasm] = await Promise.all([
    page.waitForResponse((response) => response.url() === dashboardUrl),
    actualAsset(worker),
    actualAsset(wasm),
    page.goto(portal + '/#/atari-go'),
  ]);
  assert.equal(bootstrap.status(), 200);
  const before = (await bootstrap.json()).profile.userId;
  assert(typeof before === 'string' && before.length > 0, 'Anonymous learner session did not initialise');

  async function selectLevel(level) {
    const toggle = page.getByRole('button', { name: new RegExp(`^N${level},`) });
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  }
  assert.equal(await page.getByRole('button', { name: /^N[1-6],/ }).count(), 6);
  const opening = page.getByRole('button', { name: 'A9', exact: true });
  const lastWhite = page.locator('.game-container button:has(.from-white.ring-yellow-400)');
  const newGame = page.getByRole('button', { name: /Novo Jogo/ });
  const state = play(initial(), 0);
  report.localMoves = [];
  for (let level = 1; level <= 5; level++) {
    if (level > 1) await newGame.click();
    await selectLevel(level);
    await opening.click();
    await lastWhite.waitFor();
    await page.getByText(new RegExp(`^IA pronta • WASM · N${level}\\b`)).waitFor();
    const coordinate = await lastWhite.getAttribute('aria-label');
    assert.match(coordinate ?? '', /^[A-I][1-9]$/);
    play(state, (9 - Number(coordinate[1])) * 9 + 'ABCDEFGHI'.indexOf(coordinate[0]));
    report.localMoves.push({ effectiveLevel: level, renderedWhite: coordinate });
    report.selectedLevels.push(level);
  }
  assert.equal(moves.length, 0, 'A local level called the N6 upstream');
  assert.deepEqual([...new Set(workerUrls)], [assetUrl(worker)]);
  for (const [name, { url, body }] of [[worker, receivedWorker], [wasm, receivedWasm]]) {
    let bytes = body;
    if (bytes === null) {
      const current = await context.request.get(url, { maxRedirects: 0 });
      assert.equal(current.status(), 200);
      bytes = await current.body();
    }
    const digest = sha256(bytes);
    assert.equal(digest, manifest.files[name], `Browser asset hash differs for ${name}`);
    report.assets[name] = { url, sha256: digest, observed: 'browser',
      bytes: body === null ? 'same-origin asset GET' : 'browser response' };
  }
  // Bun inlines the glue in the worker. Verify its separately published asset too.
  const publishedGlue = await context.request.get(assetUrl(glue), { maxRedirects: 0 });
  assert.equal(publishedGlue.status(), 200);
  const glueHash = sha256(await publishedGlue.body());
  assert.equal(glueHash, manifest.files[glue]);
  report.assets[glue] = { url: publishedGlue.url(), sha256: glueHash, observed: 'asset GET' };
  report.n1 = report.localMoves[0];

  const healthReply = await context.request.get(portal + proxy + '/health', { maxRedirects: 0 });
  assert.equal(healthReply.status(), 200);
  const health = await healthReply.json();
  assert.equal(health.status, 'ok');
  assert.equal(health.modelHash, modelHash);
  assert.match(health.device, expectedDevice === 'cpu' ? /^cpu$/ : /^cuda(?::\d+)?$/);
  assert(typeof health.deviceName === 'string' && health.deviceName.trim().length > 0);
  assert.deepEqual(health.rulesVersions, ['legacy', RULES]);
  const identity = { modelHash, device: health.device, deviceName: health.deviceName };

  await newGame.click();
  await selectLevel(6);
  report.selectedLevels.push(6);
  const incoming = page.waitForResponse((response) => response.url() === moveUrl, { timeout: 8000 });
  incoming.catch(() => {});
  await opening.click();
  const response = await incoming;
  assert.equal(response.request().method(), 'POST');
  assert.deepEqual(response.request().postDataJSON(), moveRequest(state));
  const reply = await response.json();
  checkReply(response.status(), reply, state, identity);
  const coordinate = 'ABCDEFGHI'[reply.move % 9] + (9 - Math.floor(reply.move / 9));
  await lastWhite.waitFor();
  assert.equal(await lastWhite.getAttribute('aria-label'), coordinate);
  await page.getByText(`IA pronta • Rede neural · ${identity.deviceName}`, { exact: false }).waitFor();
  await page.getByText(`Modelo ${modelHash.slice(0, 8)}`, { exact: true }).waitFor();
  assert.equal(await page.getByText(/Nível efetivo N\d/).count(), 0);
  assert.equal(await page.getByRole('button', { name: /^N6,/ }).getAttribute('aria-pressed'), 'true');
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.equal(moves.length, 1);

  const dashboard = await context.request.get(dashboardUrl, { maxRedirects: 0 });
  assert.equal(dashboard.status(), 200);
  const after = await dashboard.json();
  assert(after.profile.userId === before, 'One anonymous learner session must cover all six levels');
  assert.equal(after.gameProgress['atari-go'].played, 0, 'The portal probe must leave all games unfinished');
  assert.deepEqual(unexpectedWrites, []);
  assert.deepEqual(pageErrors, []);
  const replyMs = response.request().timing().responseEnd;
  assert(Number.isFinite(replyMs) && replyMs > 0, 'Chromium did not report complete response timing');
  report.n6 = { url: response.url(), status: response.status(), effectiveLevel: 6, rulesVersion: RULES,
    renderedWhite: coordinate, replyMs, ...identity };
  report.sameAnonymousSession = true;
  report.completedGames = 0;
  report.pass = true;
} catch (error) {
  report.error = error.message;
  throw error;
} finally {
  try {
    if (context) await context.close();
    if (browser) await browser.close();
  } finally {
    await file.writeFile(JSON.stringify(report, null, 2) + '\n');
    await file.close();
  }
}
