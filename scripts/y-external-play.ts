import { parseArgs } from 'node:util';
import { readFile, readdir, readlink, realpath, stat, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { aplicarJogada, criarEstadoInicial, getJogadasValidas } from '../src/games/y/logic';
import type { YState } from '../src/games/y/types';
import { actionCode, canonical, decodeAction, ids, isReserved, json, openingClass, replay, sha256, strata, stream, type Pair } from './y-arena-data';
import { validateTactic, type TacticalCase } from './y-arena-oracle';
import { decide, engineHash, host, pairedIntervals, quantile, verifyExternalFreeze, type Config } from './y-arena-runtime';
import { isDigest, isRecord, qualificationPath, readExternalManifest, readReferenceFreeze, type ExternalReceipt } from './y-external-binding';
import { inspectReferencePosition, referenceMove } from './y-external-reference';
import { originalGames, replayArchive } from './y-external-archive';

const lock = '/tmp/crjm-y-benchmark.lock';
const { positionals, values } = parseArgs({
  allowPositionals: true, options: {
    'private-dir': { type: 'string' }, attempt: { type: 'string' }, freeze: { type: 'string' }, lot: { type: 'string' },
  },
});
const mode = positionals[0];
function required(option: keyof typeof values) {
  const value = values[option];
  if (!value) throw new Error(`Supply --${option}`);
  return value;
}

function isSeed(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
}

async function privateDirectory() {
  const directory = await realpath(required('private-dir'));
  const checkout = await realpath('.');
  if (directory === checkout || directory.startsWith(checkout + sep) || ((await stat(directory)).mode & 0o077)) {
    throw new Error('Supply a restricted evaluator directory outside the checkout');
  }
  return directory;
}

async function readLot(directory: string, id: string, receipt: ExternalReceipt, reserved: boolean) {
  const path = resolve(directory, id + '.json');
  const file = await stat(path);
  if (!file.isFile() || await realpath(path) !== path || (file.mode & 0o077)) throw new Error('Invalid private external path');
  const bytes = await readFile(path);
  if (sha256(bytes) !== receipt.sha256) throw new Error('External lot failed SHA-256 verification');
  const lot: unknown = JSON.parse(bytes.toString('utf8'));
  if (!isRecord(lot) || lot.id !== id || !Array.isArray(lot.data) || lot.data.length !== receipt.length ||
    !isSeed(lot.bootstrapSeed) || (lot.bootstrapSeed >= 2 ** 31) !== reserved) throw new Error('Invalid external lot');
  return { data: lot.data, bootstrapSeed: lot.bootstrapSeed };
}

function readPairs(data: unknown[], reserved: boolean, bootstrapSeed: number) {
  const positions = new Set<string>();
  const seeds = new Set([bootstrapSeed]);
  const counts = { corner: 0, edge: 0, interior: 0 };
  const pairs = data.map((item): Pair => {
    if (!isRecord(item) || !Array.isArray(item.prefix) || !isSeed(item.seed) || seeds.has(item.seed) ||
      (item.seed >= 2 ** 31) !== reserved || item.prefix.some(action => typeof action !== 'string') ||
      (item.prefix.length !== 3 && !(item.prefix.length === 4 && item.prefix[1] === 'swap'))) {
      throw new Error('Invalid external pair');
    }
    const state = replay(item.prefix);
    const key = canonical(state);
    if (state.estado !== 'a-jogar' || state.colocacoes !== 3 || isReserved(key) !== reserved || positions.has(key)) {
      throw new Error('Non-canonical or duplicate external pair');
    }
    counts[openingClass(item.prefix[0])]++;
    positions.add(key);
    seeds.add(item.seed);
    return { prefix: item.prefix, seed: item.seed };
  });
  if (json(counts) !== json(strata)) throw new Error('External strata differ');
  return pairs;
}

function checkReferenceState(state: YState) {
  const observed = inspectReferencePosition(state);
  const winner = state.estado === 'vitoria-jogador1' ? 0 : state.estado === 'vitoria-jogador2' ? 1 : -1;
  const legal = getJogadasValidas(state).map(move => move.type === 'swap' ? observed.swapIndex : ids.indexOf(move.node));
  if (observed.winner !== winner || observed.color !== (state.cores[state.jogadorAtual] === 'azul' ? 1 : 2) ||
    legal.join(',') !== observed.legal.join(',')) throw new Error('Independent reference disagrees with public rules');
}

async function selfTest(directory: string) {
  const archive = await replayArchive(join(directory, 'boardspace-sources'));
  for (const game of archive.games.filter(game => originalGames.includes(game.file))) {
    for (const state of game.states) checkReferenceState(state);
    const terminal = game.states.at(-1)!;
    if (referenceMove(terminal, 42).move !== null) throw new Error('Reference accepted a move after winning');
  }
  const next = stream('n5-reference-rules', 'seeded complete play');
  let checkedStates = 0;
  let pieAccepted = false;
  let pieDeclined = false;
  for (let game = 0; game < 128; game++) {
    let state = criarEstadoInicial();
    while (state.estado === 'a-jogar') {
      checkReferenceState(state);
      checkedStates++;
      const actions = getJogadasValidas(state);
      const move = state.podeTrocar && game % 2 === 0 ? decodeAction('swap') : actions[next() % (state.podeTrocar ? actions.length - 1 : actions.length)]!;
      if (state.podeTrocar) {
        pieAccepted ||= move.type === 'swap';
        pieDeclined ||= move.type === 'place';
      }
      state = aplicarJogada(state, move);
    }
    checkReferenceState(state);
    checkedStates++;
  }
  const state = replay(['A1', 'swap', 'A9', 'M1']);
  const before = json(state);
  const first = referenceMove(state, 127);
  const second = referenceMove(state, 127);
  if (json(first) !== json(second) || first.simulations < 2000 || json(state) !== before || !first.move ||
    aplicarJogada(state, first.move) === state) throw new Error('Reference deterministic or immutability check failed');
  const response = referenceMove(replay(['A1']), 921);
  if (!response.move || response.simulations < 2000) throw new Error('Reference did not handle pie');
  return { completeGames: 128, archiveVictories: archive.originals.length, pieAccepted, pieDeclined,
    deterministic: true, checkedStates, pieSearchAction: actionCode(response.move) };
}

function playPair(pair: Pair, level: 2 | 5, config: Config) {
  return (['jogador1', 'jogador2'] as const).map(referenceSeat => {
    let state = replay(pair.prefix);
    const nextSeed = stream(String(pair.seed), 'decisions');
    const decisions = [];
    while (state.estado === 'a-jogar' && pair.prefix.length + decisions.length < 94) {
      const seed = nextSeed();
      if (state.jogadorAtual !== referenceSeat) {
        const decision = decide(state, level, seed, config, `${pair.seed}-${referenceSeat}-${decisions.length}`);
        decisions.push(decision.log);
        state = decision.next;
      } else {
        const start = performance.now();
        const result = referenceMove(state, seed);
        const latencyMs = performance.now() - start;
        if (!result.move || result.simulations < 2000) throw new Error('Reference returned no qualified action');
        const next = aplicarJogada(state, result.move);
        if (next === state) throw new Error('Reference returned an illegal action');
        decisions.push({ action: actionCode(result.move), level: 'uct-rave', seat: referenceSeat, seed,
          simulations: result.simulations, latencyMs, timeout: false });
        state = next;
      }
    }
    if (state.estado !== 'vitoria-jogador1' && state.estado !== 'vitoria-jogador2') throw new Error('Incomplete external game');
    const winnerSeat = state.estado === 'vitoria-jogador1' ? 'jogador1' : 'jogador2';
    return { pairSeed: pair.seed, referenceSeat, winnerSeat, referenceWon: winnerSeat === referenceSeat,
      actions: [...pair.prefix, ...decisions.map(decision => decision.action)], decisions };
  });
}

function measure(pairs: Pair[], bootstrapSeed: number, level: 2 | 5, config: Config) {
  const games: ReturnType<typeof playPair>[number][] = [];
  const winsPerPair = [];
  for (const [index, pair] of pairs.entries()) {
    const paired = playPair(pair, level, config);
    games.push(...paired);
    winsPerPair.push(paired.filter(game => level === 2 ? game.referenceWon : !game.referenceWon).length);
    if ((index + 1) % 10 === 0) console.error(`Completed ${index + 1}/${pairs.length} pairs`);
  }
  const wins = winsPerPair.reduce((sum, count) => sum + count, 0);
  const decisions = games.flatMap(game => game.decisions);
  const decisionSummary = (level: string | number) => {
    const moves = decisions.filter(decision => decision.level === level);
    const sorted = moves.map(move => move.latencyMs).sort((a, b) => a - b);
    return { moves: moves.length, p50: quantile(sorted, .5), p95: quantile(sorted, .95), max: sorted.at(-1) };
  };
  return { games, summary: { winsPerPair, wins, pairs: pairs.length, games: games.length,
    swaps: games.filter(game => game.actions.includes('swap')).length,
    winsBySeat: Object.fromEntries(['jogador1', 'jogador2'].map(seat => [seat, games.filter(game => {
      const referenceIsSeat = game.referenceSeat === seat;
      return level === 2 ? referenceIsSeat && game.referenceWon : !referenceIsSeat && !game.referenceWon;
    }).length])),
    timeouts: decisions.filter(decision => decision.timeout).length, invalidGames: 0,
    intervals: pairedIntervals(winsPerPair, bootstrapSeed),
    latencyMs: { opponent: decisionSummary(level), reference: decisionSummary('uct-rave') },
  }};
}

async function writePrivateTrace(directory: string, name: string, trace: unknown) {
  const bytes = Bun.gzipSync(Buffer.from(json(trace)));
  await writeFile(join(directory, name + '.json.gz'), bytes, { flag: 'wx', mode: 0o600 });
  return sha256(bytes);
}

async function qualify() {
  const directory = await privateDirectory();
  if (await Bun.file(qualificationPath).exists() || await Bun.file(join(directory, 'n5-reference-development-run.json.gz')).exists()) {
    throw new Error('Reference development run already recorded');
  }
  const [manifest, reference, fingerprint, ruleEvidence] = await Promise.all([
    readExternalManifest(), readReferenceFreeze(), engineHash(), selfTest(directory),
  ]);
  const startedAt = new Date().toISOString();
  const lot = await readLot(directory, manifest.development.id, manifest.development, false);
  const pairs = readPairs(lot.data, false, lot.bootstrapSeed);
  const result = measure(pairs, lot.bootstrapSeed, 2, {});
  const traceSha256 = await writePrivateTrace(directory, 'n5-reference-development-run', {
    games: result.games, referenceSha256: reference.sha256, opponentEngineSha256: fingerprint,
    developmentSha256: manifest.development.sha256, summary: result.summary,
  });
  const report = { schema: 1, kind: 'development-qualification', startedAt, finishedAt: new Date().toISOString(),
    referenceSha256: reference.sha256, manifestSha256: manifest.sha256, developmentSha256: manifest.development.sha256,
    opponent: 2, opponentEngineSha256: fingerprint, simulations: reference.simulations, ...result.summary,
    traceSha256, selfTest: ruleEvidence, host: host(), passed: result.summary.timeouts === 0 && result.summary.wins >= 60,
  };
  await writeFile(qualificationPath, json(report), { flag: 'wx' });
  console.log(json(report));
  if (!report.passed) process.exitCode = 1;
}

async function measureReserved() {
  const directory = await privateDirectory();
  const attempt = required('attempt');
  const selected = required('lot');
  if (selected !== 'reference' && selected !== 'archive') throw new Error('Choose reference or archive');
  const id = `${attempt}-${selected}`;
  const fingerprint = await engineHash();
  const frozen = await verifyExternalFreeze(directory, attempt, required('freeze'), fingerprint);
  const receipt = frozen.external.lots[id];
  if (!receipt) throw new Error('External lot is absent from the shared freeze');
  await writeFile(join(frozen.privateDir, id + '-started.sha256'), frozen.freezeSha256 + '\n', { flag: 'wx', mode: 0o600 });
  const lot = await readLot(frozen.privateDir, id, receipt, true);
  const metadata = { id, startedAt: new Date().toISOString(), lotSha256: receipt.sha256,
    freezeSha256: frozen.freezeSha256, engineSha256: fingerprint, referenceSha256: frozen.external.referenceSha256, host: host() };
  async function checkFrozenEngine() {
    if (fingerprint !== await engineHash()) throw new Error('Candidate engine changed during external evaluation');
    await verifyExternalFreeze(frozen.privateDir, attempt, required('freeze'), fingerprint);
  }
  if (selected === 'archive') {
    const checked = await replayArchive(join(frozen.privateDir, 'boardspace-sources'));
    const seeds = new Set([lot.bootstrapSeed]);
    const positions = new Set<string>();
    const categories = new Set<string>();
    const observations = lot.data.map((item: unknown, i: number) => {
      if (!isRecord(item) || (item.category !== 'win' && item.category !== 'block' && item.category !== 'fork') ||
        !Array.isArray(item.actions) || !Array.isArray(item.correct) || item.actions.some(action => typeof action !== 'string') ||
        item.correct.some(action => typeof action !== 'string') || !item.correct.length ||
        (item.category !== 'fork' && item.correct.length !== 1) ||
        !isSeed(item.seed) || item.seed < 2 ** 31 || seeds.has(item.seed) || categories.has(item.category) ||
        !isRecord(item.provenance) || item.provenance.kind !== 'archive' || !isDigest(item.provenance.sha256) ||
        typeof item.provenance.game !== 'string' || item.provenance.actions !== item.actions.length) throw new Error('Invalid archive tactic');
      const provenance = item.provenance;
      const game = checked.games.find(game => game.file === provenance.game && game.sha256 === provenance.sha256);
      if (!game || game.actions.slice(0, item.actions.length).join(',') !== item.actions.join(',')) throw new Error('Archive provenance differs');
      const test: TacticalCase = { category: item.category, actions: item.actions, correct: item.correct, seed: item.seed };
      const state = validateTactic(test);
      const key = canonical(state);
      if (!isReserved(key) || positions.has(key)) throw new Error('Invalid archive position partition');
      seeds.add(item.seed);
      positions.add(key);
      categories.add(item.category);
      const decision = decide(state, 5, test.seed, frozen.config, `${id}-${i}`);
      return { test, provenance, decision: decision.log, pass: !decision.log.timeout && test.correct.includes(decision.log.action) };
    });
    await checkFrozenEngine();
    const traceSha256 = await writePrivateTrace(frozen.privateDir, id + '-run', { ...metadata, observations });
    const passed = observations.every(observation => observation.pass);
    console.log(json({ ...metadata, traceSha256, observations: observations.length,
      correct: observations.filter(observation => observation.pass).length, passed }));
    if (!passed) process.exitCode = 1;
  } else {
    const pairs = readPairs(lot.data, true, lot.bootstrapSeed);
    const result = measure(pairs, lot.bootstrapSeed, 5, frozen.config);
    await checkFrozenEngine();
    const traceSha256 = await writePrivateTrace(frozen.privateDir, id + '-run', { ...metadata, ...result });
    const { winsPerPair: _winsPerPair, intervals, ...summary } = result.summary;
    const { ci9834, ci95, samples } = intervals;
    const passed = summary.timeouts === 0 && summary.wins > pairs.length && ci9834[0]! > .5;
    console.log(json({ ...metadata, ...summary, intervals: { ci9834, ci95, samples }, traceSha256, passed }));
    if (!passed) process.exitCode = 1;
  }
}

if (positionals.length !== 1 || (mode !== 'qualify' && mode !== 'held-out')) {
  throw new Error('Usage: y-external-play.ts qualify --private-dir DIR | held-out --private-dir DIR --attempt n5-a1 --freeze FILE --lot reference|archive');
}
const descriptors = await Promise.all((await readdir('/proc/self/fd')).map(fd =>
  readlink(`/proc/self/fd/${fd}`).catch(() => '')));
if (descriptors.includes(lock)) {
  if (mode === 'qualify') await qualify();
  else await measureReserved();
} else {
  const child = Bun.spawn(['flock', lock, process.execPath, ...process.argv.slice(1)], {
    stdin: 'inherit', stdout: 'inherit', stderr: 'inherit',
  });
  process.exitCode = await child.exited;
}
