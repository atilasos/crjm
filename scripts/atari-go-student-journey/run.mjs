import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from 'playwright';
import { captures, initial, legal, play, position, RULES } from '../atari-go-matches/referee.mjs';
import { acceptanceOptions, checkReply, lockTiming, moveRequest, privateUpstream, proxy,
  rateLimitSequence, sampleN6, timingSummary, warmN6 } from './acceptance.mjs';

const [session, revision, receipt, ...args] = process.argv.slice(2);
assert(session && /^[a-f0-9]{64}$/.test(revision ?? '') && receipt,
  'Use node scripts/atari-go-student-journey/run.mjs HUB_SESSION REVISION RECEIPT.json [acceptance options]');
const root = fileURLToPath(new URL('../..', import.meta.url));
const acceptance = await acceptanceOptions(args);
const candidate = acceptance?.candidate ?? root;
const preparedEnv = acceptance ? await readFile(join(candidate, 'atari-go.env'), 'utf8').catch((error) => {
  if (error.code === 'ENOENT') return '';
  throw error;
}) : '';
const tournamentUrl = preparedEnv.match(/^BUN_PUBLIC_TOURNAMENT_SERVER_URL=(\S+)$/m)?.[1];
const assetRoot = join(candidate, 'dist/ai/atari-go');
const assets = JSON.parse(await readFile(join(assetRoot, 'release.json'), 'utf8'));
assert.equal(assets.revision, revision);
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
assert.equal(sha256(JSON.stringify(assets.files)), revision);
for (const [file, digest] of Object.entries(assets.files)) {
  assert.equal(sha256(await readFile(join(assetRoot, revision, file))), digest, file);
}
const workerPath = `/ai/atari-go/${revision}/atari-go.worker.js`;
const wasmPath = `/ai/atari-go/${revision}/wasm/pkg/atari_go_ai_bg.wasm`;
const endpoint = JSON.parse(execFileSync('abh', ['--json', 'session', 'show', session], { encoding: 'utf8' }));
assert.equal(endpoint.status, 'running');
assert(['research', 'temporary'].includes(endpoint.profile));
const cdp = new URL(endpoint.cdp_url);
assert.equal(cdp.hostname, '127.0.0.1');
assert(['http:', 'ws:'].includes(cdp.protocol));

const exercises = [
  [2, 'ag-mestre-defesa-1', 'A última liberdade', 'casa2', 'atari'],
  [2, 'ag-mestre-defesa-1', 'A última liberdade', 'casa2', 'atari'],
  [3, 'ag-mestre-conexao-1', 'Ligar antes do corte', 'casa2', 'conexao'],
  [4, 'ag-mestre-contra-1', 'Defender atacando', 'casa3', 'atari'],
  [5, 'ag-escada-1', 'Ler a escada', 'apoio', 'ladder'],
  [6, 'ag-duplo-1', 'Dois ataris de uma vez', 'um-so', 'double-atari'],
];
const report = {
  schema: 1, createdAt: new Date().toISOString(), assets, rulesVersion: RULES,
  mode: !acceptance ? 'simulated-ui' : acceptance.fixture ? 'fixture-rehearsal' : 'real-n6-acceptance',
  ...(acceptance ? { candidate, reviewed: Boolean(acceptance.reviewed) } : {}),
  releaseAcceptance: false,
  runnerFiles: Object.fromEntries(await Promise.all(['run.mjs', 'portal.ts', 'acceptance.mjs'].map(async (name) =>
    [name, sha256(await readFile(new URL(name, import.meta.url)))]))),
  browser: null, portal: null, profiles: {}, pass: false,
};
const workDir = await mkdtemp(join(tmpdir(), 'crjm-atari-go-student-journey-'));
const portals = [];
const fixtures = [];
let timingLock;
async function startPortal(name, upstream, identity = acceptance) {
  const portal = spawn(process.env.CRJM_GATE_BUN || 'bun',
    [acceptance ? 'src/index.ts' : 'scripts/atari-go-student-journey/portal.ts'], {
      cwd: candidate,
      env: {
        PATH: process.env.PATH,
        PORT: '0', NODE_ENV: 'production', CRJM_BIND_HOST: '127.0.0.1', CRJM_COOKIE_SECURE: 'false',
        CRJM_SESSION_SECRET: crypto.randomUUID(), CRJM_LEARNER_DB_PATH: join(workDir, `${name}.sqlite`),
        ...(upstream ? { ATARI_GO_AI_URL: upstream } : {}),
        ...(identity ? { ATARI_GO_MODEL_SHA256: identity.modelHash, ATARI_GO_MODEL_DEVICE: identity.device } : {}),
        ...(tournamentUrl ? { BUN_PUBLIC_TOURNAMENT_SERVER_URL: tournamentUrl } : {}),
        QUELHAS_AI_URL: 'http://127.0.0.1:1',
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
  portals.push(portal);
  const lines = createInterface({ input: portal.stdout });
  const listen = new Promise((resolve, reject) => {
    lines.on('line', (line) => {
      const url = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (url) resolve(url);
    });
    portal.once('error', reject);
    portal.once('exit', (code) => reject(new Error(`Portal exited with status ${code}`)));
  });
  let timer;
  const url = await Promise.race([listen, new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Portal startup timed out')), 15000);
  })]).finally(() => clearTimeout(timer));
  assert((await fetch(`${url}/api/health`)).ok);
  return url;
}
let origin;
let browser;
const users = new Set();
const coord = (point) => 'ABCDEFGHI'[point % 9] + (9 - Math.floor(point / 9));
const square = (page, point) => page.getByRole('button', { name: coord(point), exact: true });

async function dashboard(context) {
  const response = await context.request.get(`${origin}/api/learner/dashboard`);
  assert(response.ok(), 'Could not load persisted learner dashboard');
  return response.json();
}

async function portalAssets() {
  for (const [file, digest] of Object.entries(assets.files)) {
    const result = await fetch(`${origin}/ai/atari-go/${revision}/${file}`);
    assert(result.ok);
    assert.equal(sha256(Buffer.from(await result.arrayBuffer())), digest);
  }
  const response = await fetch(origin);
  assert(response.ok);
  const html = await response.text();
  const scripts = {};
  let main = null;
  for (const [, src] of html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)) {
    const script = new URL(src, origin);
    if (script.origin !== origin) continue;
    const result = await fetch(script);
    assert(result.ok);
    const body = await result.text();
    scripts[script.pathname] = sha256(body);
    if (body.includes(revision)) main = script.pathname;
  }
  assert(main, 'The served portal bundle must point to the exact candidate worker');
  return { html: sha256(html), main, scripts };
}

async function checkOrientation(page) {
  const board = page.locator('.game-container');
  const geometry = await board.locator('button').evaluateAll((buttons) => buttons.map((button) => {
    const rect = button.getBoundingClientRect();
    return { label: button.getAttribute('aria-label'), title: button.title, x: rect.x, y: rect.y };
  }));
  assert.equal(geometry.length, 81);
  for (const [point, cell] of geometry.entries()) {
    assert.equal(cell.label, coord(point));
    assert.equal(cell.title, coord(point));
    if (point % 9 > 0) assert(cell.x > geometry[point - 1].x && cell.y === geometry[point - 1].y);
    if (point >= 9) assert(cell.y > geometry[point - 9].y && cell.x === geometry[point - 9].x);
  }
  const axes = await board.locator('[aria-hidden="true"]:has(> span)').evaluateAll((nodes) =>
    nodes.map((node) => node.innerText.replace(/\s/g, '')));
  assert.deepEqual(axes, ['ABCDEFGHI', '987654321']);
  return { axes, corners: [0, 8, 72, 80].map(coord), intersections: geometry.length };
}

async function chooseLevel(page, level) {
  const selector = page.getByRole('button', { name: new RegExp(`^N${level},`) });
  await selector.click();
  assert.equal(await selector.getAttribute('aria-pressed'), 'true');
}

async function checkExercises(page, context) {
  const rows = [];
  for (const [index, [target, id, title, answer, pattern]] of exercises.entries()) {
    const level = index + 1;
    await chooseLevel(page, level);
    const link = page.getByRole('link', { name: `Preparar o N${target} · ${title}`, exact: true });
    assert.equal(await link.getAttribute('href'), `?exercicio=${id}#/puzzles`);
    const opened = context.waitForEvent('page');
    await link.click();
    const exercise = await opened;
    try {
      const heading = exercise.getByRole('heading', { name: title, exact: true });
      await heading.waitFor();
      try {
        await exercise.waitForFunction((name) => {
          const heading = document.activeElement;
          if (heading?.textContent !== name) return false;
          const box = heading.getBoundingClientRect();
          return box.top >= 0 && box.bottom <= innerHeight;
        }, title, { timeout: 5000 });
      } catch (error) {
        const focus = await heading.evaluate((node) => ({
          focused: node === document.activeElement, top: node.getBoundingClientRect().top,
          bottom: node.getBoundingClientRect().bottom, viewportHeight: innerHeight, scrollY,
        }));
        throw new Error(`Exercise ${id} from N${level}: ${JSON.stringify(focus)}`, { cause: error });
      }
      assert.equal(new URL(exercise.url()).searchParams.get('exercicio'), id);
      assert.match(page.url(), /#\/atari-go$/);
      const before = await dashboard(context);
      const submit = exercise.getByRole('button', { name: 'Confirmar resposta', exact: true });
      let counteratari;
      if (id === 'ag-mestre-contra-1' && acceptance?.reviewed) {
        await exercise.getByText('Joga com as pretas. Que casa põe a pedra branca de C6 em atari e obriga as brancas a responder na Casa 2 (B6)?', { exact: true }).waitFor();
        await exercise.locator('[data-puzzle-option="casa2"]').click();
        await submit.click();
        const status = exercise.getByRole('status').filter({ hasText: 'Ainda não — tenta outra vez' });
        await status.getByText('B6 também põe C6 em atari. Agora a única defesa das brancas é a Casa 3 (C7).', { exact: true }).waitFor();
        const redColor = await status.evaluate((node) => getComputedStyle(node).borderTopColor);
        const afterAlternate = await dashboard(context);
        assert.deepEqual(afterAlternate.solvedPuzzleIds, before.solvedPuzzleIds);
        assert.deepEqual(afterAlternate.recentEvents, before.recentEvents);
        assert.deepEqual(afterAlternate.patterns, before.patterns);
        counteratari = { alternate: 'B6', alternateForcedReply: 'C7', answer: 'C7', answerForcedReply: 'B6', redColor };
      }
      await exercise.locator(`[data-puzzle-option="${answer}"]`).click();
      if (before.solvedPuzzleIds.includes(id)) {
        await submit.click();
      } else {
        const posted = exercise.waitForResponse((response) => response.url().endsWith('/puzzle-solved'));
        const evidence = exercise.waitForResponse((response) => response.url().endsWith('/pattern-progress'));
        await submit.click();
        const [response, recorded] = await Promise.all([posted, evidence]);
        assert(recorded.ok());
        assert(response.ok());
        assert.deepEqual(response.request().postDataJSON(), { gameId: 'atari-go', puzzleId: id, usedHint: true });
      }
      await exercise.getByText('✓ Boa leitura — ideia praticada', { exact: true }).waitFor();
      if (counteratari) {
        const status = exercise.getByRole('status').filter({ hasText: 'Boa leitura' });
        await status.getByText('Ao jogar em C7, tiras uma liberdade a C6. As brancas têm de jogar em B6 para evitar a captura no lance seguinte.', { exact: true }).waitFor();
        counteratari.greenColor = await status.evaluate((node) => getComputedStyle(node).borderTopColor);
        assert.notEqual(counteratari.greenColor, counteratari.redColor);
      }
      const after = await dashboard(context);
      assert.equal(after.solvedPuzzleIds.filter((solved) => solved === id).length, 1);
      const events = after.recentEvents.filter((event) => event.type === 'puzzle_solved' && event.puzzleId === id);
      assert.equal(events.length, 1);
      assert.equal(events[0].usedHint, true);
      const progress = after.patterns[`atari-go:${pattern}`];
      assert.equal(progress.state, 'used_with_help');
      assert.deepEqual(progress.soloContextIds, []);
      rows.push({ chosenLevel: level, targetLevel: target, id, title, focused: true,
        guidedCompletions: events.length, patternEvidence: progress.state, ...(counteratari ? { counteratari } : {}) });
    } finally {
      await exercise.close();
    }
  }
  return rows;
}

async function checkHint(page, remote, playedLevel, hintLevel) {
  const hint = page.locator('[data-thinking-tutor]');
  const calls = remote.length;
  for (const label of ['Pedir uma pista', 'Ajudar a comparar', 'Ver um exemplo de jogada']) {
    await hint.getByRole('button', { name: label, exact: true }).click();
  }
  const engineNote = `Dica calculada no nível N${hintLevel} (o nível jogado é N${playedLevel}) · WASM`;
  await hint.getByText(engineNote, { exact: true }).waitFor();
  assert.equal(await hint.getAttribute('data-hint-level'), '3');
  assert.equal(remote.length, calls, 'Opening a local hint called the N6 upstream');
  return { rung: 'H3', label: engineNote, n6Requests: remote.length - calls };
}

async function stones(page) {
  return page.locator('.game-container button').evaluateAll((buttons) => buttons.map((button) =>
    button.querySelector('.to-black') ? 1 : button.querySelector('.from-white') ? 2 : 0));
}

function studentMove(state) {
  const capturesNow = captures(state);
  if (capturesNow.length) return capturesNow[0];
  const options = legal(state);
  // Deliberately offer the computer a capture to exercise the game ending.
  return options.find((move) => captures(play(state, move)).length) ?? options[0];
}

const captureLesson = [
  'Ideia principal: Esta jogada ocupa a última liberdade de um grupo adversário. A primeira captura vence a partida.',
  'Ação sugerida: Confirma que a interseção destacada é a última liberdade do grupo adversário. Joga aí para capturar e vencer.',
  'Observa o exemplo e identifica o grupo que será capturado.',
];
const captureHistories = { 1: [8, 17, 63, 72], 2: [17, 8, 72, 63, 40] };

function tutorFixtureMove({ toPlay, lastMove, board }) {
  const history = captureHistories[3 - toPlay];
  const ply = board.filter(Boolean).length;
  assert.equal(lastMove, history[ply - 1] ?? null);
  return history[ply];
}

async function checkCaptureTutor(page, remote, human) {
  await chooseLevel(page, 6);
  if (human === 2) await page.getByRole('button', { name: 'Brancas (2.º)', exact: true }).click();
  const history = captureHistories[human];
  let state = initial();
  for (const move of history) {
    if (state.side === human) await square(page, move).click();
    else {
      const colourClass = state.side === 1 ? 'to-black' : 'from-white';
      await square(page, move).locator(`.${colourClass}.ring-yellow-400`).waitFor();
    }
    state = play(state, move);
  }
  assert.deepEqual(await stones(page), [...state.board]);
  assert.equal(state.side, human);
  const [capture] = captures(state);
  assert.deepEqual(captures(state), [73]);
  assert.deepEqual(captures(position(state.board, 3 - human, state.spent, state.lastMove)), [7]);
  const hint = await checkHint(page, remote, 6, 5);
  const tutor = page.locator('[data-thinking-tutor]');
  for (const text of captureLesson) await tutor.getByText(text, { exact: true }).waitFor();
  await square(page, capture).locator('.border-amber-400').waitFor();
  assert.equal(await tutor.getByText(/^Ameaça crítica:/).count(), 0);
  const recorded = page.waitForResponse((response) => response.url().endsWith('/game-completed'));
  recorded.catch(() => {});
  await square(page, capture).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Ganhaste!').waitFor();
  assert((await recorded).ok());
  await dialog.getByRole('button', { name: 'Fechar' }).click();
  const turningPoint = 'Esta captura dá a vitória imediata.';
  await page.getByText(turningPoint, { exact: true }).waitFor();
  return { human, history: history.map(coord), opponentCaptureIfGivenTurn: coord(7), winningCapture: coord(capture),
    hint, lesson: captureLesson, turningPoint };
}

async function completeGame(page, context, { level, expected, openingMove = 0, secondMove, hint = false, human = 1,
  identity, forcedDown = false, firstFailure }, remote) {
  await chooseLevel(page, level);
  const hintResult = hint ? await checkHint(page, remote, level, level === 1 ? 3 : 5) : null;
  const playLog = [];
  const engineLabels = [];
  const creditNotes = [];
  const moveEndpointStart = remote.length;
  if (human === 2) await page.getByRole('button', { name: 'Brancas (2.º)', exact: true }).click();
  const expectedRequests = [];
  const dialog = page.getByRole('dialog');
  const before = await dashboard(context);
  assert.equal(before.gameProgress['atari-go'].played, 0);
  assert.equal(before.levelProgress['atari-go'], undefined);
  const posted = page.waitForResponse((response) => response.url().endsWith('/game-completed'), { timeout: 150_000 });
  // Attach a rejection handler immediately even when a preceding assertion aborts a game.
  posted.catch(() => {});
  let state = initial();
  let turn = 0;
  while (!state.terminal) {
    if (state.side === human) {
      const move = turn === 0 && state.board[openingMove] === 0 && legal(state).includes(openingMove)
        ? openingMove : turn === 1 && secondMove !== undefined ? secondMove : studentMove(state);
      await square(page, move).click();
      playLog.push(move);
      state = play(state, move);
      turn += 1;
      continue;
    }
    if (identity) assert(expectedRequests.length < 30, 'Game exceeded the 30-request N6 session budget');
    expectedRequests.push(state);
    // The full board can lose stones on this move. The last-move marker identifies the played stone.
    const colourClass = state.side === 1 ? 'to-black' : 'from-white';
    const marker = page.locator(`.game-container button:has(.${colourClass}.ring-yellow-400)`);
    await marker.waitFor({ timeout: 8000 });
    const label = await marker.getAttribute('aria-label');
    const aiMove = legal(state).find((point) => coord(point) === label);
    assert.notEqual(aiMove, undefined, `Computer played illegal ${label}`);
    playLog.push(aiMove);
    state = play(state, aiMove);
    assert.deepEqual(await stones(page), [...state.board]);
    engineLabels.push(await page.getByText(/^IA pronta • /).innerText());
    if (firstFailure) {
      const cap = page.getByText('Crédito desta partida limitado a N5.', { exact: true });
      await cap.waitFor();
      assert.equal(await page.getByRole('button', { name: /^N6,/ }).getAttribute('aria-pressed'), 'true');
      creditNotes.push(await cap.innerText());
    }
  }
  assert(state.terminal, 'The rendered game must reach a terminal position');
  await dialog.waitFor();
  assert.deepEqual(await stones(page), [...state.board]);
  const won = state.terminal.winner === human;
  const rendered = state.terminal.winner === 0 ? 'Nenhum jogador ganhou.' : won ? 'Ganhaste!' : 'O computador ganhou!';
  await dialog.getByText(rendered, { exact: true }).waitFor();
  const response = await posted;
  assert(response.ok(), `Could not persist game (${response.status()})`);
  assert.deepEqual(response.request().postDataJSON(), {
    gameId: 'atari-go', won, ...(expected === null ? {} : { difficultyLevel: expected }),
  });
  const diagnostics = await page.evaluate(() => JSON.parse(sessionStorage.getItem('crjm.atari-go.last-game')));
  assert.equal(diagnostics.rulesVersion, RULES);
  assert.equal(new URL(diagnostics.localWorker, page.url()).pathname, workerPath);
  assert(page.workers().some((worker) => new URL(worker.url()).pathname === workerPath));
  assert.equal(diagnostics.creditedLevel, expected);
  assert.equal(diagnostics.humanPlayer, `jogador${human}`);
  assert.equal(diagnostics.result, state.terminal.winner === 0 ? 'empate' : `vitoria-jogador${state.terminal.winner}`);
  assert.deepEqual(diagnostics.aiMoves.map(({ move }) => move), playLog.filter((_, index) => index % 2 === human % 2));
  const engines = diagnostics.aiMoves.map(({ engine }) => engine);
  const effective = diagnostics.aiMoves.map(({ effectiveLevel }) => effectiveLevel);
  const assisted = diagnostics.aiMoves.map((move) => move.assisted);
  const n6Requests = remote.slice(moveEndpointStart);
  if (firstFailure) {
    assert.equal(n6Requests.length, expectedRequests.length);
    assert(n6Requests.length >= 2, 'The same game must show a failure followed by recovery');
    assert.deepEqual(n6Requests.map(({ status }) => status), [503, ...Array(n6Requests.length - 1).fill(200)]);
    assert.equal((await n6Requests[0].received).reply.error, firstFailure);
    assert.deepEqual(engines, ['rust-wasm', ...Array(n6Requests.length - 1).fill('server-nn')]);
    assert.deepEqual(effective, [5, ...Array(n6Requests.length - 1).fill(6)]);
    assert(assisted.every((flag) => !flag));
    assert(engineLabels[0].includes('WASM · N5') && engineLabels[0].includes('Nível efetivo N5 (escolhido N6)'));
    for (const [index, response] of n6Requests.entries()) {
      assert.deepEqual(response.body, moveRequest(expectedRequests[index]));
      if (index === 0) continue;
      const { reply } = await response.received;
      checkReply(response.status, reply, expectedRequests[index], identity);
      assert.equal(reply.move, diagnostics.aiMoves[index].move);
      assert(engineLabels[index].includes(`Rede neural · ${identity.deviceName}`));
      assert(engineLabels[index].includes(`Modelo ${identity.modelHash.slice(0, 8)}`));
    }
  } else if (identity) {
    assert.equal(n6Requests.length, expectedRequests.length);
    assert(engines.length && engines.every((engine) => engine === 'server-nn'));
    assert(effective.every((n) => n === 6) && assisted.every((flag) => !flag));
    engineLabels.forEach((label) => {
      assert(label.includes(`Rede neural · ${identity.deviceName}`));
      assert(label.includes(`Modelo ${identity.modelHash.slice(0, 8)}`));
    });
    for (const [index, response] of n6Requests.entries()) {
      const position = expectedRequests[index];
      const expectedBody = moveRequest(position);
      assert.deepEqual(response.body, expectedBody);
      const received = await response.received;
      checkReply(response.status, received.reply, position, identity);
      const decision = diagnostics.aiMoves[index];
      assert.equal(received.reply.move, decision.move);
      assert.equal(decision.modelHash, identity.modelHash);
      assert.equal(decision.device, identity.device);
      assert.equal(decision.deviceName, identity.deviceName);
      assert(Number.isFinite(received.elapsedMs) && received.elapsedMs > 0);
    }
  } else if (forcedDown) {
    assert.equal(n6Requests.length, expectedRequests.length);
    assert(n6Requests.length && n6Requests.every(({ status }) => status === 503));
    assert(engines.length && engines.every((engine) => engine === 'rust-wasm'));
    assert(effective.every((n) => n === 5) && assisted.every((flag) => !flag));
    assert(engineLabels.every((label) => label.includes('WASM · N5') && label.includes('Nível efetivo N5 (escolhido N6)')));
  } else if (level <= 5) {
    assert(engines.length && engines.every((engine) => engine === 'rust-wasm'), JSON.stringify(diagnostics));
    assert(effective.every((n) => n === level) && assisted.every((flag) => !flag));
    assert(engineLabels.every((label) => label.includes(`WASM · N${level}`)));
    assert.equal(n6Requests.length, 0);
  } else {
    const statuses = openingMove === 1 ? [200] : [200, expected === 6 ? 200 : 503];
    assert.deepEqual(n6Requests.map(({ status }) => status), statuses);
    assert(n6Requests.every(({ body }) => body.rulesVersion === RULES && body.toPlay === 2));
    assert(engines[0] === 'server-nn' && effective[0] === 6 && !assisted[0]);
    assert(engineLabels[0].includes('Rede neural · Simulated N6') && engineLabels[0].includes('Modelo 77777777'));
    if (expected === 6) {
      assert(engines.length === statuses.length && engines.every((engine) => engine === 'server-nn'));
      assert(effective.every((n) => n === 6) && assisted.every((flag) => !flag));
      assert.equal(won, openingMove === 1);
    } else {
      assert.deepEqual(engines, ['server-nn', expected === null ? 'ts-fallback' : 'rust-wasm']);
      assert.deepEqual(effective, [6, 5]);
      assert.deepEqual(assisted, [false, expected === null]);
      assert(engineLabels[1].includes('Nível efetivo N5 (escolhido N6)'));
      assert(engineLabels[1].includes(expected === null ? 'Treino assistido (sem crédito de nível)' : 'WASM · N5'));
    }
  }
  // A fresh GET reconstructs the dashboard from the SQLite learner database.
  await page.reload();
  await square(page, 0).waitFor();
  const after = await dashboard(context);
  const levels = after.levelProgress['atari-go'] ?? {};
  assert.deepEqual(levels, expected === null ? {} : {
    [expected]: { played: 1, wins: Number(won), currentWinStreak: Number(won), bestWinStreak: Number(won) },
  });
  assert.equal(after.gameProgress['atari-go'].played, 1);
  assert.equal(after.gameProgress['atari-go'].wins, Number(won));
  const events = after.recentEvents.filter(({ gameId, type }) => gameId === 'atari-go' && type === 'game_completed');
  assert.equal(events.length, 1);
  assert.equal(events[0].won, won);
  const browserHttpMs = identity ? await Promise.all(n6Requests.map(async ({ received }) => (await received).elapsedMs)) : [];
  return { level, human, expected, hint: hintResult, playLog: playLog.map(coord), result: state.terminal,
    engineLabels, n6Responses: n6Requests.map(({ status }) => status), browserHttpMs,
    diagnostics, persisted: { levels, played: 1, won },
    ...(firstFailure ? { firstFailure: {
      cause: ['upstream-503', 'wrong-checkpoint', 'wrong-device'][openingMove], error: firstFailure,
    }, creditNotes } : {}) };
}

async function withStudent(options, blockWasm, exercise) {
  const context = await browser.newContext({ locale: 'pt-PT', serviceWorkers: 'block', ...options });
  try {
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url());
      return url.origin !== origin || (blockWasm && url.pathname === wasmPath) ? route.abort() : route.continue();
    });
    const sessionResponse = await context.request.get(`${origin}/api/auth/session`);
    assert(sessionResponse.ok());
    const { userId } = await sessionResponse.json();
    assert(userId && !users.has(userId), 'An isolated test student was expected');
    users.add(userId);
    const errors = [];
    context.on('page', (page) => page.on('pageerror', (error) => errors.push(error.message)));
    const page = await context.newPage();
    const remote = [];
    page.on('response', (response) => {
      if (new URL(response.url()).pathname !== `${proxy}/move`) return;
      const request = response.request();
      const entry = { status: response.status(), body: request.postDataJSON() };
      if (acceptance) {
        entry.received = response.json().then((reply) => ({ reply, elapsedMs: request.timing().responseEnd }));
        entry.received.catch(() => {});
      }
      remote.push(entry);
    });
    await page.goto(`${origin}/#/atari-go`);
    await square(page, 0).waitFor();
    const result = await exercise(page, context, remote);
    assert.deepEqual(errors, [], 'Uncaught page errors');
    return result;
  } finally {
    await context.close();
  }
}

try {
  if (acceptance && !acceptance.fixture) timingLock = await lockTiming();
  let upstream = acceptance?.upstream;
  if (acceptance?.fixture) {
    const fixture = await privateUpstream();
    fixtures.push(fixture);
    upstream = fixture.origin;
  }
  origin = await startPortal('primary', upstream);
  report.portal = await portalAssets();
  browser = await chromium.connectOverCDP(cdp.href);
  report.browser = { product: 'Chromium', version: browser.version(), profile: endpoint.profile };
  const desktop = { viewport: { width: 1440, height: 900 } };
  const { defaultBrowserType: _, ...mobile } = devices['iPhone 13'];
  const profiles = [['desktop', desktop], ['mobile', mobile]];
  const startup = acceptance ? await withStudent(desktop, false, (page) => warmN6(page, acceptance)) : null;
  if (startup) report.n6 = startup;
  for (const [profileIndex, [name, options]] of profiles.entries()) {
    console.log(`Checking ${name} board and linked exercises`);
    const profile = { viewport: options.viewport, page: null, games: [] };
    report.profiles[name] = profile;
    profile.page = await withStudent(options, false, async (page, context) => ({
      orientation: await checkOrientation(page), exercises: await checkExercises(page, context),
    }));
    if (startup) {
      if (acceptance.reviewed) {
        console.log(`Checking ${name} N1 game and N3 tutor`);
        profile.games.push(await withStudent(options, false, (page, context, remote) =>
          completeGame(page, context, { level: 1, expected: 1, hint: true }, remote)));
      }
      console.log(`Checking ${name} warmed N6 and both colours`);
      profile.samples = await withStudent(options, false, (page) => sampleN6(page, startup.identity, root, profileIndex));
      for (const human of [1, 2]) {
        profile.games.push(await withStudent(options, false, (page, context, remote) =>
          completeGame(page, context, { level: 6, expected: 6, human, hint: human === 1, identity: startup.identity }, remote)));
      }
      profile.timing = timingSummary([...profile.samples.map(({ elapsedMs }) => elapsedMs),
        ...profile.games.flatMap(({ browserHttpMs }) => browserHttpMs)]);
      assert(profile.timing.pass, `${name} N6 p95 ${profile.timing.p95Ms}ms exceeds ${profile.timing.limitMs}ms`);
      continue;
    }
    const scenarios = name === 'desktop'
      ? [1, 2, 3, 4, 5].map((level) => ({ level, expected: level }))
      : [{ level: 1, expected: 1 }];
    scenarios.push(
      { level: 6, expected: 6, secondMove: 80, hint: true },
      { level: 6, expected: 6, openingMove: 1, secondMove: 9 },
      { level: 6, expected: 5, secondMove: 79 },
      { level: 6, expected: null, secondMove: 78 },
    );
    for (const scenario of scenarios) {
      console.log(`Checking ${name} N${scenario.level}, expected credit ${scenario.expected ?? 'none'}`);
      profile.games.push(await withStudent(options, scenario.expected === null,
        (page, context, remote) => completeGame(page, context, scenario, remote)));
    }
  }
  if (startup) {
    console.log('Checking 30-request rate limit and forced-down fallback on an isolated proxy');
    const fixture = await privateUpstream({ faults: true });
    fixtures.push(fixture);
    origin = await startPortal('proxy-checks', fixture.origin, fixture.identity);
    report.isolatedProxy = { portal: await portalAssets(), games: {} };
    assert.deepEqual(report.isolatedProxy.portal, report.portal);
    const limited = await withStudent(desktop, false, (page) => rateLimitSequence(page, 31));
    assert.deepEqual(limited.slice(0, 30).map(({ status }) => status), Array(30).fill(200));
    assert.deepEqual(limited[30], { status: 429, retryAfter: '60', error: 'rate-limited' });
    const newStudent = await withStudent(desktop, false, (page) => rateLimitSequence(page, 1));
    assert.equal(newStudent[0].status, 200);
    report.isolatedProxy.rateLimit = { sameStudent: limited, newStudent: newStudent[0] };
    for (const [name, options] of profiles) {
      report.isolatedProxy.games[name] = await withStudent(options, false, (page, context, remote) =>
        completeGame(page, context, { level: 6, expected: 5, forcedDown: true }, remote));
    }
    if (acceptance.reviewed) {
      console.log('Checking recovery and retained level credit after isolated failures');
      const recovering = await privateUpstream({ recovering: true });
      fixtures.push(recovering);
      origin = await startPortal('recovery-checks', recovering.origin, recovering.identity);
      assert.deepEqual(await portalAssets(), report.portal);
      report.isolatedProxy.recovery = {};
      for (const [name, options] of profiles) {
        const cases = ['private-test-upstream-down', 'unapproved-inference', 'unapproved-inference'];
        const results = [];
        report.isolatedProxy.recovery[name] = results;
        for (const [openingMove, firstFailure] of cases.entries()) {
          results.push(await withStudent(options, false, (page, context, remote) =>
            completeGame(page, context, { level: 6, expected: 5, identity: recovering.identity, openingMove,
              firstFailure }, remote)));
        }
      }
      console.log('Checking the winning-capture tutor for both colours');
      const tactical = await privateUpstream({ scriptedMove: tutorFixtureMove });
      fixtures.push(tactical);
      origin = await startPortal('tutor-checks', tactical.origin, tactical.identity);
      assert.deepEqual(await portalAssets(), report.portal);
      report.isolatedProxy.tutor = {};
      for (const [name, options] of profiles) {
        const results = [];
        report.isolatedProxy.tutor[name] = results;
        for (const human of [1, 2]) {
          results.push(await withStudent(options, false, (page, _context, remote) => checkCaptureTutor(page, remote, human)));
        }
      }
    }
    report.releaseAcceptance = !acceptance.fixture;
  }
  report.isolatedStudents = users.size;
  report.pass = true;
} catch (error) {
  report.error = error.stack;
  throw error;
} finally {
  if (browser) await browser.close();
  for (const portal of portals) {
    if (portal.pid && portal.exitCode === null && portal.signalCode === null) {
      const stopped = once(portal, 'exit');
      portal.kill();
      await stopped;
    }
  }
  for (const fixture of fixtures) await fixture.close();
  if (timingLock) await timingLock.close();
  await rm(workDir, { recursive: true, force: true });
  await writeFile(receipt, JSON.stringify(report, null, 2) + '\n');
}
