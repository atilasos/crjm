import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { aplicarJogada, criarEstadoInicial, getJogadasValidas } from '../../../src/games/y/logic';
import {
  actionCode, canonical, decodeAction, ids, isReserved, json, openingClass, openingClasses,
  pairSeeds, replay, sha256, strata, stream,
} from '../../../scripts/y-arena-data';
import { validateTactic } from '../../../scripts/y-arena-oracle';
import {
  arenaHash, engineHash, latencySummary, mobileWork, normalWorkLimits, pairedIntervals, publicationPhase,
  quantile, readManifest, timeBudgetFor, workerHash,
} from '../../../scripts/y-arena-runtime';
import { externalBinding, readReferenceFreeze } from '../../../scripts/y-external-binding';
import { replayArchive } from '../../../scripts/y-external-archive';
import { inspectReferencePosition } from '../../../scripts/y-external-reference';

const file = name => Bun.file(new URL(name, import.meta.url));
const read = name => file(name).json();
const digest = async name => sha256(await file(name).bytes());
const freeze = await read('freeze.json');
const freezeSha256 = await digest('freeze.json');
const { manifest, hash } = await readManifest();
assert.equal(freeze.attempt, 'n5-a1');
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
  'n5-a1-archive', 'n5-a1-n5-n4-empty', 'n5-a1-n5-n4-normal', 'n5-a1-n5-n4-reduced',
  'n5-a1-reference', 'n5-a1-tactics', 'n5-a1-tactics-mobile', 'n5-a1-tactics-reduced',
]);
const assertAfterFreeze = time => assert(Date.parse(time) >= Date.parse(freeze.frozenAt));
assertAfterFreeze(chronology.privateSealFileMtimeUtc);
for (const claim of Object.values(chronology.claims)) {
  assert(Date.parse(claim) >= Date.parse(chronology.privateSealFileMtimeUtc));
}

const seeds = new Set();
const positions = new Set();
function verifySeed(seed, minimum = 0) {
  assert(Number.isInteger(seed) && seed >= minimum && seed <= 0xffffffff, 'Seed outside its partition');
  assert(!seeds.has(seed), 'Seed collision across A1 lots');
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

for (const mode of ['normal', 'reduced', 'empty']) {
  const report = await read('n5-n4-' + mode + '.json');
  verifyArenaOrigin(report);
  verifySeed(report.bootstrapSeed);
  for (const { prefix, seed } of report.starts) verifyPartition(prefix, seed);
  assert.equal(report.games, mode === 'empty' ? 50 : 100);
  assert.deepEqual(report.latency, latencySummary(report.results.flatMap(pair => pair.flatMap(game => game.decisions))));
  if (mode !== 'empty') {
    assert.deepEqual(Object.fromEntries(openingClasses.map(kind => [kind,
      report.starts.filter(({ prefix }) => openingClass(prefix[0]) === kind).length])), strata);
  }
  const pairWins = report.results.map(pair => pair.filter(game => game.winnerLevel === 5).length);
  assert.deepEqual(auditIntervals(pairWins, report.bootstrapSeed, report.intervals.samples), report.intervals);
  console.log(mode, { seats: report.seats, intervals: report.intervals, passed: report.passed });
}

const tactics = await read('tactical-receipt.json');
assert.equal(await digest('tactical-receipt.json'), freeze.lots[tactics.id].sha256);
verifySeed(tactics.bootstrapSeed);
for (const { actions, seed } of tactics.data) verifyPartition(actions, seed);
for (const name of ['tactics.json', 'tactics-reduced.json']) {
  const report = await read(name);
  verifyArenaOrigin(report);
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
  const baseline = percentile(report.quotaCalibration.normalSamples, 0.5);
  assert.equal(baseline, report.quotaCalibration.baseline);
  const calibrated = report.quotaCalibration.attempts.at(-1);
  assert.equal(report.ratio, percentile(calibrated.samples, 0.5) / baseline);
  assert.equal(report.percent, calibrated.percent);
  assert(report.ratio >= 3.5 && report.ratio <= 4.5);
  const timed = report.observations.filter(item => !item.category);
  const reserved = report.observations.filter(item => item.category);
  for (const phase of ['opening', 'midgame', 'endgame']) {
    assert.equal(timed.filter(item => item.phase === phase).length, 8);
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
    if (item.category) assert.equal(item.correct, item.expected.includes(actionCode(item.bestMove)));
  }
  const criteria = {
    tactical: reserved.every(item => item.correct),
    time: report.p95 < 2000 && reserved.every(item => item.elapsed < 2000),
    responsive: report.observations.every(item => item.elapsed <= 200 || item.ticks > 0),
  };
  assert.deepEqual(report.criteria, criteria);
  assert.equal(report.passed, Object.values(criteria).every(Boolean));
  console.log(name, { responses: report.observations.length, correct: reserved.filter(item => item.correct).length, passed: report.passed });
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
  assert(decision.nodes >= 0 && decision.nodes <= decision.workLimit);
  assert.equal(decision.timeout, Math.max(decision.latencyMs, decision.engineMs) > 900);
}

async function externalEvidence(which) {
  const receiptName = which + '-receipt.json';
  const traceName = which + '-run.json.gz';
  const receipt = await read(receiptName);
  const summary = await read(which + '.json');
  const trace = JSON.parse(new TextDecoder().decode(Bun.gunzipSync(await file(traceName).bytes())));
  const expected = freeze.external.lots[receipt.id];
  assert.equal(receipt.id, 'n5-a1-' + which);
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
        } else {
          checkExternalDecision(decision, state);
          timings.opponent.push(decision.latencyMs);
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
console.log('Reference', { decisions: timings.opponent.length + timings.reference.length, ...statistics, passed: reference.summary.passed });

const archive = await externalEvidence('archive');
const archiveManifest = (await read('../commitments/n5-external-ready.json')).archive;
const converted = await replayArchive(fileURLToPath(new URL('boardspace-sources/', import.meta.url)));
assert.deepEqual(converted.graph, archiveManifest.graph);
assert.deepEqual(converted.originals, archiveManifest.originals);
assert.equal(archive.trace.observations.length, archive.receipt.data.length);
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
assert(examples.accept, 'Sweep needs a recorded swap');
const empty = await read('n5-n4-empty.json');
const emptyDeclines = empty.results.flatMap(pair => pair.flatMap(game => game.decisions.filter(decision =>
  decision.placements === 1 && decision.seat === 'jogador2' && decision.action !== 'swap').map(decision => ({
  opening: game.moves[0], pairSeed: game.pairSeed, level: decision.level, decision,
}))));
assert(emptyDeclines.length > 0, 'Empty duel needs a recorded placement in lieu of swap');
const decline = emptyDeclines[0];
const firstPosition = replay([decline.opening]);
const placement = aplicarJogada(firstPosition, decodeAction(decline.decision.action));
assert.equal(firstPosition.podeTrocar, true);
assert.equal(placement.podeTrocar, false);
assert.equal(placement.jogadorAtual, 'jogador1');
assert.deepEqual(placement.cores, firstPosition.cores);
assert.equal(placement.tabuleiro[decline.decision.action], firstPosition.cores.jogador2);
console.log('Swap sweep', sweepSummary, { accept: examples.accept, sweepPlacement: examples.refuse ?? null,
  observedEmptyPlacement: { prefix: [decline.opening], pairSeed: decline.pairSeed, level: decline.level,
    seed: decline.decision.seed, action: decline.decision.action } });
console.log('Disjoint A1 lot evidence', { reservedPositions: positions.size, reservedSeeds: seeds.size });
