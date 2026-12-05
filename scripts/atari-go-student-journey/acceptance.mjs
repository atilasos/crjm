import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { open, readFile, realpath, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { readCommitted } from '../atari-go-matches/openings.mjs';
import { captures, initial, legal, position, replay, RULES } from '../atari-go-matches/referee.mjs';

export const proxy = '/api/ai/atari-go';
const p95LimitMs = 2300;
const fixtureHash = 'f'.repeat(64);
const fixtureDevice = 'cpu';
const fixtureName = 'Private acceptance fixture';

export async function acceptanceOptions(args) {
  if (!args.length) return null;
  const { values: options } = parseArgs({ args, options: {
    'real-n6': { type: 'string' }, 'model-sha256': { type: 'string' }, 'device': { type: 'string' },
    candidate: { type: 'string' }, fixture: { type: 'boolean' }, reviewed: { type: 'boolean' },
  } });
  assert(options.candidate, 'Supply --candidate with the absolute path to the read-only prepared portal');
  const candidate = await realpath(options.candidate);
  assert.equal(candidate, options.candidate, 'The prepared path must be canonical, such as releases/candidate');
  for (const path of ['', 'src/index.ts', 'dist/ai/atari-go/release.json']) {
    assert.equal((await stat(join(candidate, path))).mode & 0o222, 0, `Prepared portal path is writable: ${path || candidate}`);
  }
  if (options.fixture) {
    assert(!options['real-n6'] && !options['model-sha256'] && !options.device);
    return { candidate, fixture: true, reviewed: options.reviewed, modelHash: fixtureHash, device: fixtureDevice };
  }
  const upstream = options['real-n6'];
  assert.match(upstream ?? '', /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/,
    'Supply --real-n6 with a private candidate loopback origin');
  assert(Number(new URL(upstream).port) > 1024 && new URL(upstream).port !== '8100',
    'Supply a dedicated private N6 port above 1024 and distinct from the existing 8100 listener');
  assert.match(options['model-sha256'] ?? '', /^[a-f0-9]{64}$/, 'Supply the verified checkpoint SHA-256');
  assert(options.device && options.device.trim() === options.device, 'Supply the verified --device');
  return { candidate, fixture: false, reviewed: options.reviewed, upstream, modelHash: options['model-sha256'], device: options.device };
}

export async function lockTiming() {
  // Keep this path in sync with scripts/benchmark-gate.ts.
  const path = `/tmp/crjm-benchmark-${process.getuid?.() ?? 'user'}.lock`;
  const waitSeconds = process.env.CRJM_ATARI_GO_TIMING_LOCK_WAIT_SECONDS;
  assert(waitSeconds === undefined || /^[1-9]\d{0,2}$/.test(waitSeconds),
    'CRJM_ATARI_GO_TIMING_LOCK_WAIT_SECONDS must be an integer from 1 to 999');
  const handle = await open(path, 'a');
  const timing = waitSeconds === undefined ? ['-n'] : ['-w', waitSeconds];
  const result = spawnSync('flock', [...timing, '-E', '73', '3'], { stdio: ['ignore', 'inherit', 'inherit', handle.fd] });
  if (result.status !== 0) {
    await handle.close();
    throw result.error ?? new Error(`Atari Go timing lock unavailable (${path}, exit ${result.status})`);
  }
  return handle;
}

export async function privateUpstream({ faults = false, recovering = false, scriptedMove } = {}) {
  const identity = { modelHash: fixtureHash, device: fixtureDevice, deviceName: fixtureName };
  const fixture = createServer(async (request, response) => {
    function send(status, body) {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(body));
    }
    if (request.method === 'GET' && request.url === '/health') {
      send(200, { status: 'ok', rulesVersions: ['legacy', RULES], ...identity });
      return;
    }
    try {
      assert.equal(request.method, 'POST');
      assert.equal(request.url, '/move');
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      const stones = body.board.filter(Boolean).length;
      if ((faults && body.lastMove !== null) || (recovering && stones === 1 && body.lastMove === 0)) {
        send(503, { error: 'private-test-upstream-down' });
        return;
      }
      assert.equal(body.rulesVersion, RULES);
      assert([1, 2].includes(body.toPlay) && body.board.length === 81);
      const spent = [0, ...[1, 2].map((side) => body.board.filter((stone) => stone === side).length)];
      const state = position(Uint8Array.from(body.board), body.toPlay, spent, body.lastMove);
      const available = legal(state);
      const move = scriptedMove ? scriptedMove(body) : captures(state)[0] ?? (available.includes(40) ? 40 : available[0]);
      assert(available.includes(move));
      const stats = { ...identity, rulesVersion: RULES, engine: 'server-nn', sims: 1, elapsedMs: 1 };
      if (recovering && stones === 1 && body.lastMove === 1) stats.modelHash = '0'.repeat(64);
      if (recovering && stones === 1 && body.lastMove === 2) stats.device = 'cuda';
      send(200, { move, stats });
    } catch (error) {
      send(422, { error: error.message });
    }
  });
  fixture.listen(0, '127.0.0.1');
  await once(fixture, 'listening');
  return {
    origin: `http://127.0.0.1:${fixture.address().port}`, identity,
    close: () => new Promise((resolve) => fixture.close(resolve)),
  };
}

export function moveRequest(state) {
  return { board: [...state.board], toPlay: state.side, lastMove: state.lastMove, timeBudgetMs: 2000, rulesVersion: RULES };
}

export function checkReply(status, reply, state, identity) {
  assert.equal(status, 200);
  assert(legal(state).includes(reply.move), `Illegal N6 response ${reply.move}`);
  assert.equal(reply.stats.rulesVersion, RULES);
  assert.equal(reply.stats.engine, 'server-nn');
  assert.equal(reply.stats.modelHash, identity.modelHash);
  assert.equal(reply.stats.device, identity.device);
  assert.equal(reply.stats.deviceName, identity.deviceName);
  assert(Number.isInteger(reply.stats.sims) && reply.stats.sims >= 0);
  assert(Number.isFinite(reply.stats.elapsedMs) && reply.stats.elapsedMs >= 0);
}

async function requestInBrowser(page, endpoint, body) {
  return page.evaluate(async ({ endpoint, body }) => {
    const started = performance.now();
    const response = await fetch(endpoint, body === undefined ? undefined : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const reply = await response.json();
    return { status: response.status, elapsedMs: performance.now() - started,
      retryAfter: response.headers.get('Retry-After'), reply };
  }, { endpoint, body });
}

export async function warmN6(page, expected) {
  const { status, reply } = await requestInBrowser(page, `${proxy}/health`);
  assert.equal(status, 200);
  assert.equal(reply.status, 'ok');
  assert.equal(reply.modelHash, expected.modelHash);
  assert.equal(reply.device, expected.device);
  assert.equal(typeof reply.deviceName, 'string');
  assert(reply.deviceName.trim());
  assert.deepEqual(reply.rulesVersions, ['legacy', RULES]);
  const identity = { modelHash: reply.modelHash, device: reply.device, deviceName: reply.deviceName };
  const empty = initial();
  const warmed = await requestInBrowser(page, `${proxy}/move`, moveRequest(empty));
  checkReply(warmed.status, warmed.reply, empty, identity);
  assert(warmed.reply.stats.sims > 0, 'The N6 warmup must complete neural search');
  return { identity, health: { status, rulesVersions: reply.rulesVersions }, warmupMs: warmed.elapsedMs };
}

export async function sampleN6(page, identity, root, profileIndex) {
  const arena = join(root, 'artifacts/atari-go-2027/arena');
  const commitment = JSON.parse(await readFile(join(arena, 'openings-commitment.json'), 'utf8'));
  const validation = readCommitted(join(arena, 'validation.json'), commitment, 'validation');
  assert.equal(validation.rulesVersion, RULES);
  const openings = validation.openings.slice(12 * profileIndex, 12 * (profileIndex + 1));
  assert.equal(openings.length, 12);
  const rows = [];
  for (const opening of openings) {
    const state = replay(opening.moves);
    const { status, elapsedMs, reply } = await requestInBrowser(page, `${proxy}/move`, moveRequest(state));
    checkReply(status, reply, state, identity);
    rows.push({ family: opening.family, side: state.side, status, elapsedMs, move: reply.move, server: reply.stats });
  }
  assert.deepEqual([...new Set(rows.map(({ side }) => side))].sort(), [1, 2]);
  return rows;
}

export function timingSummary(samples) {
  assert(samples.length >= 12);
  assert(samples.every((ms) => Number.isFinite(ms) && ms > 0));
  const ascending = samples.toSorted((a, b) => a - b);
  const p95Ms = ascending[Math.ceil(0.95 * ascending.length) - 1];
  return { count: samples.length, p95Ms, maxMs: ascending.at(-1), limitMs: p95LimitMs, pass: p95Ms <= p95LimitMs };
}

export async function rateLimitSequence(page, count) {
  const rows = [];
  for (let index = 0; index < count; index += 1) {
    const { status, retryAfter, reply } = await requestInBrowser(page, `${proxy}/move`, moveRequest(initial()));
    rows.push({ status, retryAfter, error: reply.error });
  }
  return rows;
}
