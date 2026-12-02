import assert from 'node:assert/strict';
import { mkdtemp, copyFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { aplicarJogada, criarEstadoInicial, getJogadasValidas } from '../../../src/games/y/logic';
import {
  actionCode, canonical, decodeAction, ids, isReserved, json, openingClass, openingClasses,
  pairSeeds, replay, sha256, strata, stream,
} from '../../../scripts/y-arena-data';
import { validateTactic } from '../../../scripts/y-arena-oracle';
import {
  arenaHash, decide, engineHash, latencySummary, mobileWork, normalWorkLimits, pairedIntervals, publicationPhase,
  quantile, readManifest, timeBudgetFor, workerHash,
} from '../../../scripts/y-arena-runtime';
import { externalBinding, readReferenceFreeze } from '../../../scripts/y-external-binding';
import { replayArchive } from '../../../scripts/y-external-archive';
import { inspectReferencePosition, referenceMove } from '../../../scripts/y-external-reference';

const file = name => Bun.file(new URL(name, import.meta.url));
const read = name => file(name).json();
const digest = async name => sha256(await file(name).bytes());
const freeze = await read('freeze.json');
const freezeSha256 = await digest('freeze.json');
const { manifest, hash } = await readManifest();
assert.equal(freeze.attempt, 'n5-a3');
assert.equal(freeze.openingTieTolerance, 0);
assert.deepEqual(freeze.normal, {});
assert.equal(freeze.manifestSha256, hash);
assert.equal(freeze.engineSha256, await engineHash());
assert.equal(freeze.arenaSha256, await arenaHash());
assert.equal(freeze.workerSha256, await workerHash());
assert.deepEqual(freeze.external, await externalBinding(freeze.attempt));
assert.deepEqual(freeze.lots, Object.fromEntries(
  Object.entries(manifest.lots).filter(([id]) => id.startsWith(freeze.attempt + '-')),
));

const chronology = await read('claim-times.json');
assert.equal(chronology.freezeSha256, freezeSha256);
assert.equal(chronology.frozenAt, freeze.frozenAt);
assert.deepEqual(Object.keys(chronology.claims).sort(), [
  'n5-a3-archive', 'n5-a3-n5-n4-empty', 'n5-a3-n5-n4-normal', 'n5-a3-n5-n4-reduced',
  'n5-a3-reference', 'n5-a3-tactics', 'n5-a3-tactics-mobile', 'n5-a3-tactics-reduced',
]);
const assertAfterFreeze = time => assert(Date.parse(time) >= Date.parse(freeze.frozenAt));
assertAfterFreeze(chronology.privateSealFileMtimeUtc);
assert.match(chronology.freezeCommit, /^[0-9a-f]{40}$/);
const commitTime = Date.parse(chronology.freezeCommitUtc);
assert(Number.isFinite(commitTime));
assert(Date.parse(chronology.privateSealFileMtimeUtc) < commitTime + 1000);
const commitBytes = name => Bun.spawnSync({
  cmd: ['git', 'show', `${chronology.freezeCommit}:artifacts/y-arena/n5-a3/${name}`],
});
for (const name of ['freeze.json', 'mobile-n4.json', 'mobile-n5.json', 'reduced-config.json']) {
  const blob = commitBytes(name);
  assert.equal(blob.exitCode, 0);
  assert.equal(sha256(blob.stdout), await digest(name));
}
for (const claim of Object.values(chronology.claims)) {
  assert(Date.parse(claim) >= Date.parse(chronology.privateSealFileMtimeUtc));
  assert(Date.parse(claim) > commitTime);
}

const seeds = new Set();
const positions = new Set();
function verifySeed(seed, minimum = 0) {
  assert(Number.isInteger(seed) && seed >= minimum && seed <= 0xffffffff, 'Seed outside its partition');
  assert(!seeds.has(seed), 'Seed collision across A3 lots');
  seeds.add(seed);
}

function verifyPartition(actions, seed) {
  verifySeed(seed, 2 ** 31);
  if (!actions.length) return;
  const key = canonical(replay(actions));
  assert(isReserved(key) && !positions.has(key), 'Reserved position collision');
  positions.add(key);
}

function verifyArenaOrigin(report) {
  assert.equal(report.engineSha256, freeze.engineSha256);
  assert.equal(report.arenaSha256, freeze.arenaSha256);
  assert.equal(report.reservation.freezeSha256, freezeSha256);
  assert.equal(report.reservation.lotSha256, freeze.lots[report.reservation.id].sha256);
  if (report.startTime) assertAfterFreeze(report.startTime);
}

function auditIntervals(winsPerPair, seed, samples) {
  assert(samples >= 10000);
  const pairs = winsPerPair.length;
  const counts = Array(2 * pairs + 1).fill(0);
  const next = stream(String(seed), 'paired-bootstrap');
  for (let sample = 0; sample < samples; sample++) {
    let wins = 0;
    for (let pair = 0; pair < pairs; pair++) wins += winsPerPair[Math.floor(next() * pairs / 2 ** 32)];
    counts[wins]++;
  }
  function criticalValue(fraction) {
    const rank = Math.ceil(samples * fraction);
    let cumulative = 0;
    for (const [wins, count] of counts.entries()) {
      cumulative += count;
      if (cumulative >= rank) return wins / (2 * pairs);
    }
    throw new Error('Bootstrap rank outside the histogram');
  }
  function interval(coverage) {
    const alpha = (1 - coverage) / 2;
    return [criticalValue(alpha), criticalValue(1 - alpha)];
  }
  return { seed, samples, ci9834: interval(0.9834), ci95: interval(0.95) };
}

let arenaGames = 0;
let tacticalDecisions = 0;
for (const mode of ['normal', 'reduced', 'empty']) {
  const report = await read('n5-n4-' + mode + '.json');
  verifyArenaOrigin(report);
  verifySeed(report.bootstrapSeed);
  for (const { prefix, seed } of report.starts) verifyPartition(prefix, seed);
  assert.equal(report.games, mode === 'empty' ? 50 : 100);
  const games = report.results.flat();
  assert.equal(games.length, report.games);
  arenaGames += games.length;
  const decisions = games.flatMap(game => game.decisions);
  assert.deepEqual(report.latency, latencySummary(decisions));
  const canonicalPrefixes = new Set(games.map(game => {
    let placements = 0;
    const index = game.moves.findIndex(move => move !== 'swap' && ++placements === 3);
    const canonicalPrefix = canonical(replay(game.moves.slice(0, index + 1)));
    assert.equal(game.canonicalPrefix, canonicalPrefix);
    return canonicalPrefix;
  }));
  assert.equal(report.uniqueCanonicalPrefixes, canonicalPrefixes.size);
  assert.equal(report.swaps, games.filter(game => game.moves.includes('swap')).length);
  assert.equal(report.observedSwapDecisions, decisions.filter(decision =>
    decision.placements === 1 && decision.seat === 'jogador2',
  ).length);
  if (mode !== 'empty') {
    const coverage = Object.fromEntries(openingClasses.map(kind => [kind,
      report.starts.filter(({ prefix }) => openingClass(prefix[0]) === kind).length]));
    assert.deepEqual(coverage, strata);
    assert.deepEqual(report.openingCoverage, coverage);
  }
  const pairWins = report.results.map(pair => pair.filter(game => game.winnerLevel === 5).length);
  assert.deepEqual(auditIntervals(pairWins, report.bootstrapSeed, report.intervals.samples), report.intervals);
  console.log(mode, { seats: report.seats, intervals: report.intervals, latency: report.latency, passed: report.passed });
}

const tactics = await read('tactical-receipt.json');
assert.equal(await digest('tactical-receipt.json'), freeze.lots[tactics.id].sha256);
verifySeed(tactics.bootstrapSeed);
for (const { actions, seed } of tactics.data) verifyPartition(actions, seed);
for (const name of ['tactics.json', 'tactics-reduced.json']) {
  const report = await read(name);
  verifyArenaOrigin(report);
  assert.equal(report.results.length, 25);
  tacticalDecisions += report.results.length;
  assert.equal(report.bootstrapSeed, tactics.bootstrapSeed);
  assert.deepEqual(report.results.map(({ category, actions, correct, seed }) => ({ category, actions, correct, seed })), tactics.data);
  assert.deepEqual(report.latency, latencySummary(report.results.map(result => result.decision)));
  console.log(name, { correct: report.results.filter(result => result.passed).length, passed: report.passed });
}

const percentile = (values, fraction) => quantile(values.toSorted((a, b) => a - b), fraction);
const evidenceHashes = [];
for (const [name, level] of [['mobile-n4.json', 4], ['mobile-n5.json', 5], ['mobile-tactics.json', 5]]) {
  const report = await read(name);
  const defaults = normalWorkLimits(level);
  assert.equal(report.engineSha256, freeze.engineSha256);
  assert.equal(report.arenaSha256, freeze.arenaSha256);
  assert.equal(report.workerSha256, freeze.workerSha256);
  assert.equal(report.level, level);
  assert.equal(report.timeBudgetMs, timeBudgetFor(level));
  assert.deepEqual(report.viewport, { width: 390, height: 844 });
  assert.match(report.scope, /^crjm-y-mobile-n5a3-[0-9]+\.scope$/);
  assert.equal(report.workerUrl, 'http://127.0.0.1:3196/ai/y/y.worker.js?v=n5-final-20261202');
  const baseline = percentile(report.quotaCalibration.normalSamples, 0.5);
  assert.equal(baseline, report.quotaCalibration.baseline);
  const calibrated = report.quotaCalibration.attempts.at(-1);
  assert.equal(report.ratio, percentile(calibrated.samples, 0.5) / baseline);
  assert.equal(report.percent, calibrated.percent);
  assert(report.ratio >= 3.5 && report.ratio <= 4.5);
  const timed = report.observations.filter(item => !item.category);
  const reserved = report.observations.filter(item => item.category);
  for (const phase of ['opening', 'midgame', 'endgame']) {
    const counts = { opening: [0, 2], midgame: [12, 24], endgame: [32, ids.length] };
    const [min, max] = counts[phase];
    assert.equal(timed.filter(item => item.phase === phase && item.count >= min && item.count <= max).length, 8);
  }
  assert.equal(report.p50, percentile(timed.map(item => item.elapsed), 0.5));
  assert.equal(report.p95, percentile(timed.map(item => item.elapsed), 0.95));
  assert.equal(report.max, Math.max(...timed.map(item => item.elapsed)));
  assert.deepEqual(report.calibration, mobileWork(timed, defaults));
  assert.deepEqual(report.completedWorkP10, Object.fromEntries(
    Object.entries(report.calibration).map(([phase, sample]) => [phase, sample.p10]),
  ));
  if (name === 'mobile-tactics.json') {
    verifyArenaOrigin(report);
    assert.equal(reserved.length, 25);
    tacticalDecisions += reserved.length;
    assert.equal(report.bootstrapSeed, tactics.bootstrapSeed);
    assert.deepEqual(reserved.map(({ category, actions, expected, seed }) => ({
      category, actions, correct: expected, seed,
    })), tactics.data);
  } else {
    assert.equal(report.reservation, null);
    assert.equal(reserved.length, 0);
    const evidenceHash = await digest(name);
    assert.equal(evidenceHash, freeze.mobileByLevel[level].sha256);
    assert.deepEqual(report.calibration, freeze.mobileByLevel[level].calibration);
    assert.deepEqual(report.completedWorkP10, freeze.reduced[level].workLimits);
    evidenceHashes.push(evidenceHash);
  }
  for (const item of report.observations) {
    const state = replay(item.actions);
    assert.equal(state.estado, 'a-jogar');
    assert.equal(item.count, state.colocacoes);
    assert.equal(item.phase, publicationPhase(item.count));
    assert.equal(item.stats.workLimit, defaults[item.phase]);
    assert(item.stats.nodes >= 0 && item.stats.nodes <= item.stats.workLimit);
    assert.notEqual(aplicarJogada(state, item.bestMove), state);
    if (item.category) {
      validateTactic({ category: item.category, actions: item.actions, seed: item.seed, correct: item.expected });
      assert.equal(item.correct, item.expected.includes(actionCode(item.bestMove)));
    } else {
      assert(item.seed < 2 ** 31);
      assert(!item.actions.length || !isReserved(canonical(state)));
    }
    assert.equal(item.workLimitReached, item.stats.nodes === item.stats.workLimit);
    assert.equal(item.capped, item.stats.deadlineReached || item.workLimitReached);
  }
  const criteria = {
    tactical: reserved.every(item => item.correct),
    time: report.p95 < 2000 && reserved.every(item => item.elapsed < 2000),
    responsive: report.observations.every(item => item.elapsed <= 200 || item.ticks > 0),
  };
  assert.deepEqual(report.criteria, criteria);
  assert.equal(report.passed, Object.values(criteria).every(Boolean));
  console.log(name, { responses: report.observations.length, correct: reserved.filter(item => item.correct).length,
    tacticalDeadlineHits: reserved.filter(item => item.stats.deadlineReached).length,
    tacticalWorkLimitHits: reserved.filter(item => item.workLimitReached).length, passed: report.passed });
}
assert.equal(sha256(json(evidenceHashes.sort())), freeze.mobileEvidenceSha256);
assert.deepEqual(await read('reduced-config.json'), freeze.reduced);

const externalSeats = ['jogador1', 'jogador2'];
function checkExternalDecision(decision, state) {
  assert.equal(decision.level, 5);
  assert.equal(decision.seat, state.jogadorAtual);
  assert.equal(decision.placements, state.colocacoes);
  assert.equal(decision.phase, publicationPhase(state.colocacoes));
  assert.equal(decision.workLimit, normalWorkLimits(5)[decision.phase]);
  assert.equal(decision.timeBudgetMs, 800);
  assert(Number.isSafeInteger(decision.nodes) && decision.nodes >= 0 && decision.nodes <= decision.workLimit);
  assert.equal(typeof decision.deadlineReached, 'boolean');
  assert.equal(decision.deadlineInferred, false);
  assert.equal(decision.workLimitReached, decision.nodes === decision.workLimit);
  assert(Number.isFinite(decision.engineMs) && decision.engineMs >= 0);
  assert.equal(decision.timeout, Math.max(decision.latencyMs, decision.engineMs) > 900);
}

async function externalEvidence(which) {
  const receiptName = which + '-receipt.json';
  const traceName = which + '-run.json.gz';
  const receipt = await read(receiptName);
  const summary = await read(which + '.json');
  const trace = JSON.parse(new TextDecoder().decode(Bun.gunzipSync(await file(traceName).bytes())));
  const expected = freeze.external.lots[receipt.id];
  assert.equal(receipt.id, 'n5-a3-' + which);
  assert.equal(await digest(receiptName), expected.sha256);
  assert.equal(receipt.data.length, expected.length);
  assert.equal(summary.traceSha256, await digest(traceName));
  for (const item of [trace, summary]) {
    assert.equal(item.id, receipt.id);
    assert.equal(item.lotSha256, expected.sha256);
    assert.equal(item.freezeSha256, freezeSha256);
    assert.equal(item.referenceSha256, freeze.external.referenceSha256);
    assert.equal(item.engineSha256, freeze.engineSha256);
    assertAfterFreeze(item.startedAt);
  }
  verifySeed(receipt.bootstrapSeed, 2 ** 31);
  return { receipt, summary, trace };
}

const reference = await externalEvidence('reference');
const simulations = (await readReferenceFreeze()).simulations;
const winsBySeat = { jogador1: 0, jogador2: 0 };
const winsPerPair = [];
const timings = { opponent: [], reference: [] };
let swaps = 0;
let timeouts = 0;
const openingCounts = { corner: 0, edge: 0, interior: 0 };
assert.equal(reference.trace.games.length, 100);
assert(simulations >= 2000);
const referenceDecisionSamples = new Map();
let referenceCandidateDeadlineHits = 0;
let referenceCandidateWorkLimitHits = 0;
for (const [index, { prefix, seed }] of reference.receipt.data.entries()) {
  verifyPartition(prefix, seed);
  assert.equal(replay(prefix).colocacoes, 3);
  openingCounts[openingClass(prefix[0])]++;
  let wins = 0;
  for (const [offset, referenceSeat] of externalSeats.entries()) {
    const game = reference.trace.games[2 * index + offset];
    assert.equal(game.referenceSeat, referenceSeat);
    assert.equal(game.pairSeed, seed);
    assert.deepEqual(game.actions, [...prefix, ...game.decisions.map(item => item.action)]);
    let state = criarEstadoInicial();
    const nextSeed = stream(String(seed), 'decisions');
    for (const [ply, action] of game.actions.entries()) {
      const expected = inspectReferencePosition(state);
      assert.equal(expected.winner, -1);
      const legal = getJogadasValidas(state).map(move => move.type === 'swap' ? expected.swapIndex : ids.indexOf(move.node));
      assert.deepEqual(expected.legal, legal);
      if (ply >= prefix.length) {
        const decision = game.decisions[ply - prefix.length];
        assert.equal(decision.seed, nextSeed());
        assert.equal(decision.seat, state.jogadorAtual);
        assert(Number.isFinite(decision.latencyMs) && decision.latencyMs >= 0);
        if (state.jogadorAtual === referenceSeat) {
          assert.equal(decision.level, 'uct-rave');
          assert.equal(decision.simulations, simulations);
          assert.equal(decision.timeout, false);
          timings.reference.push(decision.latencyMs);
          const phase = publicationPhase(state.colocacoes);
          const sampleKey = phase + '/' + referenceSeat;
          const reproduced = referenceDecisionSamples.get(sampleKey) ?? 0;
          if (reproduced < 2) {
            const repeated = referenceMove(state, decision.seed);
            assert.equal(repeated.simulations, simulations);
            assert(repeated.move);
            assert.equal(actionCode(repeated.move), decision.action);
            referenceDecisionSamples.set(sampleKey, reproduced + 1);
          }
        } else {
          checkExternalDecision(decision, state);
          timings.opponent.push(decision.latencyMs);
          referenceCandidateDeadlineHits += Number(decision.deadlineReached);
          referenceCandidateWorkLimitHits += Number(decision.workLimitReached);
        }
        timeouts += Number(decision.timeout);
      }
      const next = aplicarJogada(state, decodeAction(action));
      assert.notEqual(next, state, 'Illegal or post-terminal external action');
      if (action === 'swap') {
        swaps++;
        assert.deepEqual(next.tabuleiro, state.tabuleiro);
        assert.equal(next.cores.jogador1, state.cores.jogador2);
        assert.equal(next.cores.jogador2, state.cores.jogador1);
      }
      state = next;
    }
    const winner = externalSeats.find(seat => state.estado === 'vitoria-' + seat);
    assert(winner, 'Incomplete external game');
    assert.equal(game.winnerSeat, winner);
    assert.equal(game.referenceWon, winner === referenceSeat);
    assert.equal(inspectReferencePosition(state).winner, externalSeats.indexOf(winner));
    if (!game.referenceWon) {
      winsBySeat[winner]++;
      wins++;
    }
  }
  winsPerPair.push(wins);
}
assert.deepEqual(openingCounts, strata);
for (const phase of ['midgame', 'endgame']) {
  for (const seat of externalSeats) assert.equal(referenceDecisionSamples.get(phase + '/' + seat), 2);
}
const wins = winsPerPair.reduce((sum, item) => sum + item, 0);
const intervals = auditIntervals(winsPerPair, reference.receipt.bootstrapSeed, reference.trace.summary.intervals.samples);
assert.deepEqual(intervals, pairedIntervals(winsPerPair, reference.receipt.bootstrapSeed));
const latencyMs = Object.fromEntries(Object.entries(timings).map(([agent, values]) => [agent, {
  moves: values.length,
  p50: percentile(values, 0.5),
  p95: percentile(values, 0.95),
  max: Math.max(...values),
}]));
const statistics = { wins, pairs: 50, games: 100, winsBySeat, swaps, timeouts, intervals, latencyMs, invalidGames: 0 };
assert.deepEqual(reference.trace.summary, { winsPerPair, ...statistics });
const { seed: _bootstrapSeed, ...publishedIntervals } = intervals;
for (const [key, expected] of Object.entries({ ...statistics, intervals: publishedIntervals })) {
  assert.deepEqual(reference.summary[key], expected);
}
assert.equal(reference.summary.passed, !timeouts && wins > 50 && intervals.ci9834[0] > 0.5);
console.log('Reference', { decisions: timings.opponent.length + timings.reference.length,
  simulationsPerReferenceDecision: simulations, sampledDecisions: Object.fromEntries(referenceDecisionSamples),
  referenceCandidateDeadlineHits, referenceCandidateWorkLimitHits,
  desktopBudgetPassed: latencyMs.opponent.max <= timeBudgetFor(5) + 100,
  ...statistics, passed: reference.summary.passed });

const archive = await externalEvidence('archive');
const archiveManifest = (await read('../commitments/n5-external-ready.json')).archive;
const sourceDirectory = process.env.Y_BOARDSPACE_SOURCES ??
  fileURLToPath(new URL('boardspace-sources/', import.meta.url));
const scratch = await mkdtemp(join(tmpdir(), 'crjm-y-a3-archive-'));
const sourceNames = new Set([
  ...archiveManifest.originals.map(item => item.file),
  ...archive.receipt.data.map(item => item.provenance.game),
]);
if (!process.env.Y_BOARDSPACE_SOURCES) {
  assert.deepEqual((await readdir(sourceDirectory)).filter(name => name.endsWith('.sgf')).sort(), [...sourceNames].sort());
}
let converted;
try {
  await copyFile(new URL('boardspace-sources/YConstants.java', import.meta.url), join(scratch, 'YConstants.java'));
  for (const name of sourceNames) {
    assert.match(name, /^YY-[\w.-]+\.sgf$/);
    await copyFile(join(sourceDirectory, name), join(scratch, name));
  }
  converted = await replayArchive(scratch);
} finally {
  await rm(scratch, { recursive: true, force: true });
}
assert.deepEqual(converted.graph, archiveManifest.graph);
assert.deepEqual(converted.originals, archiveManifest.originals);
assert.equal(archive.trace.observations.length, 3);
assert.equal(archive.trace.observations.length, archive.receipt.data.length);
tacticalDecisions += archive.trace.observations.length;
const annotations = [];
for (const [index, { provenance, ...test }] of archive.receipt.data.entries()) {
  const observation = archive.trace.observations[index];
  assert.deepEqual(observation.provenance, provenance);
  assert.deepEqual(observation.test, test);
  verifyPartition(test.actions, test.seed);
  const state = validateTactic(test);
  const source = converted.games.find(item => item.file === provenance.game);
  assert.equal(provenance.kind, 'archive');
  assert.equal(source.sha256, provenance.sha256);
  assert.equal(provenance.actions, test.actions.length);
  assert.deepEqual(source.actions.slice(0, provenance.actions), test.actions);
  checkExternalDecision(observation.decision, state);
  assert.equal(observation.decision.seed, test.seed);
  const choice = observation.decision.action;
  assert.notEqual(aplicarJogada(state, decodeAction(choice)), state);
  assert.equal(observation.pass, !observation.decision.timeout && test.correct.includes(choice));
  let forkProof;
  if (test.category === 'fork' && observation.pass) {
    const attack = aplicarJogada(state, decodeAction(choice));
    const replies = getJogadasValidas(attack);
    const winningReply = reply => {
      const defence = aplicarJogada(attack, reply);
      assert.notEqual(defence, attack);
      const winning = getJogadasValidas(defence).find(move =>
        aplicarJogada(defence, move).estado === 'vitoria-' + state.jogadorAtual);
      assert(winning);
      return [choice, actionCode(reply), actionCode(winning)];
    };
    const neutral = winningReply(replies[0]);
    const firstBlock = winningReply(decodeAction(neutral[2]));
    const secondBlock = winningReply(decodeAction(firstBlock[2]));
    assert.notEqual(firstBlock[2], secondBlock[2]);
    const continuations = [firstBlock, secondBlock];
    forkProof = { repliesCheckedForCandidateChoice: replies.length, continuations };
  }
  annotations.push({ category: test.category, game: provenance.game, prefixActions: provenance.actions,
    seat: state.jogadorAtual, correct: test.correct, candidateChoice: choice,
    archivedChoice: source.actions[provenance.actions], forkProof, passed: observation.pass });
}
assert.deepEqual(annotations.map(item => item.category).sort(), ['block', 'fork', 'win']);
assert.equal(archive.summary.observations, annotations.length);
assert.equal(archive.summary.correct, annotations.filter(item => item.passed).length);
assert.equal(archive.summary.passed, annotations.every(item => item.passed));
console.log('Archive', JSON.stringify({ originalGames: converted.originals, annotations, passed: archive.summary.passed }, null, 2));

const sweep = await read('swap-sweep.json');
assert.equal(sweep.engineSha256, freeze.engineSha256);
assert.equal(sweep.arenaSha256, freeze.arenaSha256);
const starts = openingClasses.flatMap(kind => ids.filter(node => openingClass(node) === kind));
const sweepSeeds = pairSeeds(sweep.developmentMaster, starts.length, false, new Set());
assert.deepEqual(sweep.results.map(item => item.prefix), starts.map(node => [node]));
assert.deepEqual(sweep.results.map(item => item.decision.seed), sweepSeeds);
const examples = {};
const sweepSummary = Object.fromEntries(openingClasses.map(kind => [kind, { swaps: 0, total: 0 }]));
for (const { kind, prefix, decision } of sweep.results) {
  const state = replay(prefix);
  assert.equal(kind, openingClass(prefix[0]));
  assert.equal(state.podeTrocar, true);
  checkExternalDecision(decision, state);
  assert.equal(decision.timeout, false);
  const next = aplicarJogada(state, decodeAction(decision.action));
  assert.notEqual(next, state);
  assert.equal(next.podeTrocar, false);
  assert.equal(next.jogadorAtual, 'jogador1');
  sweepSummary[kind].total++;
  if (decision.action === 'swap') {
    sweepSummary[kind].swaps++;
    assert.deepEqual(next.tabuleiro, state.tabuleiro);
    assert.equal(next.cores.jogador2, state.cores.jogador1);
    examples.accept ??= { prefix, seed: decision.seed, action: decision.action };
  } else {
    assert.deepEqual(next.cores, state.cores);
    assert.equal(next.tabuleiro[decision.action], state.cores.jogador2);
    examples.refuse ??= { prefix, seed: decision.seed, action: decision.action };
  }
}
assert.deepEqual(sweep.summaries, sweepSummary);
const empty = await read('n5-n4-empty.json');
const emptyN5Responses = empty.results.flatMap(pair => pair.flatMap(game => game.decisions.filter(decision =>
  decision.placements === 1 && decision.seat === 'jogador2' && decision.level === 5,
).map(decision => ({ prefix: [game.moves[0]], pairSeed: game.pairSeed, ...decision }))));
console.log('N5 swap in empty duels', {
  swaps: emptyN5Responses.filter(decision => decision.action === 'swap').length,
  responses: emptyN5Responses.length,
});
for (const [kind, example] of Object.entries(examples)) {
  const state = replay(example.prefix);
  const production = decide(state, 5, example.seed, {}, `a3-example-${kind}`).log;
  assert.equal(production.workLimit, normalWorkLimits(5).opening);
  assert.equal(production.timeBudgetMs, timeBudgetFor(5));
  assert.equal(production.deadlineReached, false);
  assert.equal(production.timeout, false);
  assert.equal(production.action, example.action);
  const recorded = sweep.results.find(row => row.prefix[0] === example.prefix[0]).decision;
  assert.equal(production.nodes, recorded.nodes);
  assert.equal(production.simulations, recorded.simulations);
}
console.log('Swap sweep', sweepSummary, examples, { passed: Boolean(examples.accept && examples.refuse) });
const gameCount = arenaGames + reference.trace.games.length;
assert.equal(gameCount, 350);
assert.equal(tacticalDecisions, 78);
console.log('Replay totals', { games: gameCount, tacticalDecisions, openingResponses: sweep.results.length });
console.log('Disjoint A3 lot evidence', { reservedPositions: positions.size, reservedSeeds: seeds.size });

const comparisons = {
  'n3-a1': ['n2-n1-normal', 'n2-n1-reduced', 'n3-n2-normal', 'n3-n2-reduced', 'n3-n2-empty'],
  'n4-a1': ['n4-n3-normal', 'n4-n3-reduced', 'n4-n3-empty'],
  'n5-a1': ['n5-n4-normal', 'n5-n4-reduced', 'n5-n4-empty'],
  'n5-a2': ['n5-n4-normal', 'n5-n4-reduced', 'n5-n4-empty'],
};
const earlierPositions = new Set();
const earlierSeeds = new Set();
function compareEarlier(rows) {
  for (const { prefix, actions, seed } of rows) {
    const moves = prefix ?? actions;
    assert(!seeds.has(seed), 'Decision or pair seed overlaps a previous acceptance lot');
    earlierSeeds.add(seed);
    if (!moves.length) continue;
    const key = canonical(replay(moves));
    assert(!positions.has(key), 'Canonical position overlaps a previous acceptance lot');
    earlierPositions.add(key);
  }
}
function compareEarlierBootstrap(seed) {
  if (seed === undefined) return;
  assert(!seeds.has(seed), 'Bootstrap seed overlaps a previous acceptance lot');
  earlierSeeds.add(seed);
}

for (const [attempt, names] of Object.entries(comparisons)) {
  for (const name of names) {
    const report = await read(`../${attempt}/${name}.json`);
    compareEarlier(report.starts);
    compareEarlierBootstrap(report.bootstrapSeed);
  }
  const receipt = await read(`../${attempt}/tactical-receipt.json`);
  compareEarlier(receipt.data);
  compareEarlierBootstrap(receipt.bootstrapSeed);
}

for (const which of ['archive', 'reference']) {
  for (const attempt of ['n5-a1', 'n5-a2']) {
    const receipt = await read(`../${attempt}/${which}-receipt.json`);
    compareEarlier(receipt.data);
    compareEarlierBootstrap(receipt.bootstrapSeed);
  }
}
console.log('Separation from previous measured lots', {
  earlierPositions: earlierPositions.size,
  earlierSeeds: earlierSeeds.size,
});

const developmentPositions = new Set();
const developmentSeeds = new Set();
function compareDevelopment(rows) {
  for (const { prefix, actions, seed } of rows) {
    assert(Number.isInteger(seed) && seed >= 0 && seed < 2 ** 31 && !seeds.has(seed),
      'Development seed overlaps an A3 lot');
    developmentSeeds.add(seed);
    const moves = prefix ?? actions;
    if (!moves.length) continue;
    const key = canonical(replay(moves));
    assert(!isReserved(key) && !positions.has(key), 'Development position overlaps an A3 lot');
    developmentPositions.add(key);
  }
}
async function readDevelopment(name) {
  const bytes = await file(`../dev-n5-a3/${name}.json.zst`).bytes();
  return JSON.parse(new TextDecoder().decode(Bun.zstdDecompressSync(bytes)));
}
for (const name of ['baseline', 'n4-normal', 'n4-reduced', 'n4-empty', 'reference-normal', 'reference-reduced',
  'deep', 'deepReduced', 'defense', 'virtual', 'virtualPlayout', 'virtualPlayoutReduced', 'widerGlobal']) {
  const { records } = await readDevelopment(name);
  compareDevelopment(records.map(({ pair }) => pair));
}
compareDevelopment((await readDevelopment('tactics')).cases);
compareDevelopment((await readDevelopment('preservation')).rows);
for (const report of ['mobile-n4.json', 'mobile-n5.json', 'mobile-tactics.json',
  '../dev-n5-a3/mobile-n4.json', '../dev-n5-a3/mobile.json']) {
  compareDevelopment((await read(report)).observations.filter(item => !item.category));
}
console.log('Separation from A3 development', {
  developmentPositions: developmentPositions.size,
  developmentSeeds: developmentSeeds.size,
});
