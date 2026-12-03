import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';

const [session, portal, workerRoute, tournamentOrigin] = process.argv.slice(2);
const hub = JSON.parse(execFileSync('abh', ['--json', 'session', 'show', session], { encoding: 'utf8' }));
assert.equal(hub.status, 'running');
assert(['research', 'temporary'].includes(hub.profile));
assert.equal(new URL(hub.cdp_url).hostname, '127.0.0.1');
assert.equal(new URL(portal).hostname, '127.0.0.1');
assert.equal(new URL(tournamentOrigin).hostname, '127.0.0.1');
const browser = await chromium.connectOverCDP(hub.cdp_url);
const context = await browser.newContext({ locale: 'pt-PT' });
context.setDefaultTimeout(10_000);

async function openGame(expectedPath) {
  const page = await context.newPage();
  const paths = [];
  page.on('worker', worker => paths.push(new URL(worker.url()).pathname));
  await page.goto(`${portal}/#/atari-go`);
  await page.getByRole('button', { name: /^N1,/ }).click();
  const cells = page.locator('.game-container .grid button');
  await cells.first().click();
  await page.waitForFunction(() => document.querySelectorAll('.game-container .grid button .z-20').length >= 2);
  assert.deepEqual([...new Set(paths)], [expectedPath]);
  return page;
}

async function freshWorker(page, route, phase) {
  const { usedWasm, type } = await page.evaluate(({ route, phase }) => new Promise((resolve, reject) => {
    // Force a new fetch in the existing tab and exercise the relative WASM path.
    const worker = new Worker(`${route}?release-rehearsal=${phase}`, { type: 'module' });
    const timeout = setTimeout(() => { worker.terminate(); reject(new Error('Worker start timed out')); }, 10_000);
    worker.onmessage = ({ data }) => {
      clearTimeout(timeout);
      worker.terminate();
      resolve(data);
    };
    worker.onerror = (error) => {
      clearTimeout(timeout);
      worker.terminate();
      reject(new Error(error.message));
    };
  }), { route, phase });
  assert.equal(type, 'ready');
  assert.equal(usedWasm, true);
}

async function connectToLegacyTournament() {
  const page = await context.newPage();
  try {
    await page.goto(`${portal}/#/campeonato`);
    await page.getByPlaceholder('Ex: João Silva').fill('Rehearsal player');
    await page.locator('#tournament-game').selectOption('atari-go');
    const custom = page.getByPlaceholder('wss://torneio.exemplo.com ou ws://192.168.1.100:4000');
    if (await custom.count()) await custom.fill(tournamentOrigin);
    const connected = page.waitForEvent('websocket', socket => socket.url() === `${tournamentOrigin}/ws`);
    const welcome = connected.then(socket => socket.waitForEvent('framereceived', {
      predicate: ({ payload }) => JSON.parse(payload).type === 'welcome',
    }));
    await page.getByRole('button', { name: /Entrar no Campeonato/ }).click();
    await welcome;
  } finally {
    await page.close();
  }
}

const legacyRoute = '/ai/atari-go/atari-go.worker.js';
const input = createInterface({ input: process.stdin });
let oldTab, newTab;
try {
  for await (const phase of input) {
    if (phase === 'before') {
      oldTab = await openGame(legacyRoute);
      await freshWorker(oldTab, legacyRoute, phase);
    } else if (phase === 'candidate') {
      await freshWorker(oldTab, legacyRoute, phase);
      newTab = await openGame(workerRoute);
      await freshWorker(newTab, workerRoute, phase);
      await connectToLegacyTournament();
    } else if (phase === 'rollback') {
      await freshWorker(oldTab, legacyRoute, phase);
      await freshWorker(newTab, workerRoute, phase);
    } else {
      throw new Error(`Unknown phase ${phase}`);
    }
    console.log(JSON.stringify({ phase, legacyTab: true, candidateTab: Boolean(newTab), wasm: true, connectedToLegacyTournament: phase === 'candidate' }));
  }
} finally {
  await context.close();
  await browser.close();
}
