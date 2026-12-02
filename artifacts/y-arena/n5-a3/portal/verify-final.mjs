import { chromium } from 'playwright';
import { playYAgainstComputer } from '../../../../scripts/y-browser-flow';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';

const base = process.env.QA_STATIC_URL;
const cdp = process.env.HUB_CDP_URL;
assert.ok(base && cdp, 'Set QA_STATIC_URL and HUB_CDP_URL');
const workerFile = 'ai/y/y.worker.js';
const expectedWorkerVersion = 'n5-final-20261202';
const expectedWorkerHash = '08666e614299ba1c8e301d0f463afcfb3ef9c3222ab38b816869b0698f87cc43';
const wasmFiles = (await readdir('dist/ai', { recursive: true }))
  .filter(name => name.endsWith('.wasm')).sort().map(name => 'ai/' + name);
assert.equal(wasmFiles.length, 5);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const assets = [];
for (const name of [workerFile, ...wasmFiles]) {
  const relative = name === workerFile ? name + '?v=' + expectedWorkerVersion : name;
  const response = await fetch(new URL(relative, base));
  assert.equal(response.status, 200, name);
  const bytes = Buffer.from(await response.arrayBuffer());
  const digest = sha256(bytes);
  const contentType = response.headers.get('content-type');
  assert.deepEqual(bytes, await readFile('dist/' + name), name);
  if (name.endsWith('.wasm')) {
    assert.equal(contentType, 'application/wasm', name);
    await WebAssembly.compile(bytes);
  }
  assets.push({ relative, status: response.status, contentType, bytes: bytes.length, sha256: digest });
}
console.log(JSON.stringify({ assets }, null, 2));
assert.equal(assets[0].sha256, expectedWorkerHash, 'compiled worker candidate');
const browser = await chromium.connectOverCDP(cdp);
const context = await browser.newContext({ locale: 'pt-PT', viewport: { width: 1100, height: 900 } });
try {
  const page = await context.newPage();
  const versionedWorkerUrl = new URL(assets[0].relative, base).href;
  await page.goto(base);
  const browserWasm = await page.evaluate(async files => {
    const results = [];
    for (const relative of files) {
      const response = await fetch('/' + relative);
      const module = await WebAssembly.compileStreaming(response);
      results.push({ relative, exports: WebAssembly.Module.exports(module).length });
    }
    return results;
  }, wasmFiles);
  assert.equal(browserWasm.length, 5);
  assert.ok(browserWasm.every(asset => asset.exports > 0));
  const matches = [];
  for (const participant of ['jogador1', 'jogador2']) {
    await page.goto(base + '#/y', { waitUntil: 'networkidle' });
    let workerResponse;
    const observeResponse = response => {
      if (!workerResponse && response.url() === versionedWorkerUrl) {
        workerResponse = Promise.resolve(response.body()).then(bytes => ({
          status: response.status(), sha256: sha256(bytes), responseSource: 'worker-resource',
        })).catch(() => undefined);
      }
    };
    page.on('response', observeResponse);
    let worker, won;
    try {
      [worker, won] = await Promise.all([
        page.waitForEvent('worker', { predicate: worker => worker.url() === versionedWorkerUrl }),
        playYAgainstComputer(page, participant, 5),
      ]);
    } finally {
      page.off('response', observeResponse);
    }
    const asset = await workerResponse ?? await page.evaluate(async url => {
      const response = await fetch(url, { cache: 'no-store' });
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await response.arrayBuffer()));
      return {
        status: response.status,
        sha256: Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join(''),
        responseSource: 'same-origin-browser-fetch',
      };
    }, worker.url());
    assert.equal(asset.status, 200);
    assert.equal(asset.sha256, expectedWorkerHash);
    const statusLine = page.locator('.y-game p[role="status"]');
    const status = await statusLine.innerText();
    const stones = await page.locator('.y-node:not([data-color="empty"])').count();
    matches.push({ participant, won, status, stones, worker: worker.url(), workerStatus: asset.status, sha256: asset.sha256, responseSource: asset.responseSource });
    await statusLine.scrollIntoViewIfNeeded();
  }
  const loginInput = page.locator('form input').first();
  await page.goto(base + '#/entrar');
  const loopbackTournament = await loginInput.inputValue();
  assert.equal(loopbackTournament, "");
  const canonical = 'https://crjmai.infantinho.xyz/';
  await page.route(canonical + '**', async route => {
    const { pathname, search } = new URL(route.request().url());
    const response = await fetch(new URL(pathname + search, base));
    await route.fulfill({
      status: response.status,
      headers: { 'content-type': response.headers.get('content-type') ?? 'application/octet-stream' },
      body: Buffer.from(await response.arrayBuffer()),
    });
  });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.origin === new URL(canonical).origin || url.origin === new URL(base).origin
      ? route.fallback()
      : route.abort();
  });
  await page.goto(canonical + '#/entrar');
  const canonicalTournament = await loginInput.inputValue();
  assert.equal(canonicalTournament, 'wss://crjmai-torneio.infantinho.xyz');
  console.log(JSON.stringify({ chromium: browser.version(), browserWasm, matches, canonicalHost: new URL(page.url()).hostname, loopbackTournament, canonicalTournament }, null, 2));
} finally {
  await context.close();
  await browser.close();
}
