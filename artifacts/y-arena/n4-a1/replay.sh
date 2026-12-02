#!/usr/bin/env bash
set -euo pipefail

report_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
cd -- "$report_dir/../../.."

for report in n4-n3-normal n4-n3-reduced n4-n3-empty tactics tactics-reduced; do
  printf '%s\n' "$report"
  bun scripts/y-arena.ts replay --input "$report_dir/$report.json"
done
bun scripts/y-arena.ts prove --input "$report_dir/tactical-receipt.json"

Y_A1_REPORT_DIR="$report_dir" bun - <<'JS'
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { aplicarJogada } from './src/games/y/logic';
import { actionCode, canonical, decodeAction, ids, json, openingClass, openingClasses, pairSeeds, replay, sha256 } from './scripts/y-arena-data';
import { arenaHash, engineHash, pairedIntervals, readManifest, workerHash } from './scripts/y-arena-runtime';

const file = name => Bun.file(join(process.env.Y_A1_REPORT_DIR, name));
const read = name => file(name).json();
const freeze = await read('freeze.json');
const freezeSha256 = sha256(await file('freeze.json').text());
const { manifest, hash } = await readManifest();
assert.equal(freeze.manifestSha256, hash);
assert.equal(freeze.engineSha256, await engineHash());
assert.equal(freeze.arenaSha256, await arenaHash());
assert.equal(freeze.workerSha256, await workerHash());
assert.deepEqual(freeze.lots, Object.fromEntries(
  Object.entries(manifest.lots).filter(([id]) => id.startsWith(freeze.attempt + '-')),
));

const evidenceHashes = [];
for (const level of [3, 4]) {
  const name = `mobile-n${level}.json`;
  const report = await read(name);
  const digest = sha256(await file(name).text());
  assert.equal(report.passed, true);
  assert.equal(digest, freeze.mobileByLevel[level].sha256);
  assert.deepEqual(report.completedWorkP10, freeze.reduced[level].workLimits);
  evidenceHashes.push(digest);
}
assert.equal(sha256(json(evidenceHashes.sort())), freeze.mobileEvidenceSha256);
assert.deepEqual(await read('reduced-config.json'), freeze.reduced);

function verifyOrigin(report) {
  assert.equal(report.engineSha256, freeze.engineSha256);
  assert.equal(report.arenaSha256, freeze.arenaSha256);
  assert.equal(report.reservation.freezeSha256, freezeSha256);
  assert.equal(report.reservation.lotSha256, freeze.lots[report.reservation.id].sha256);
  if (report.startTime) assert(Date.parse(report.startTime) >= Date.parse(freeze.frozenAt));
}

const reservedSeeds = new Set();
const reservedPositions = new Set();
function verifyPartition(actions, seed) {
  assert(!reservedSeeds.has(seed), `Duplicate reserved seed ${seed}`);
  reservedSeeds.add(seed);
  if (actions.length === 0) return;
  const key = canonical(replay(actions));
  assert(!reservedPositions.has(key), 'Duplicate canonical reserved position');
  reservedPositions.add(key);
}

for (const name of ['n4-n3-normal', 'n4-n3-reduced', 'n4-n3-empty']) {
  const report = await read(name + '.json');
  verifyOrigin(report);
  for (const { prefix, seed } of report.starts) verifyPartition(prefix, seed);
  const wins = report.results.map(pair => pair.filter(game => game.winnerLevel === 4).length);
  assert.deepEqual(pairedIntervals(wins, report.bootstrapSeed), report.intervals);
  assert.equal(wins.reduce((total, count) => total + count, 0) / report.games, report.winRate);
  console.log(`${name} bootstrap ${report.bootstrapSeed}`, report.intervals);
}

const receiptName = 'tactical-receipt.json';
const receipt = await read(receiptName);
assert.equal(sha256(await file(receiptName).text()), freeze.lots[receipt.id].sha256);
assert.equal(receipt.data.length, 25);
for (const { actions, seed } of receipt.data) verifyPartition(actions, seed);
for (const name of ['tactics.json', 'tactics-reduced.json']) {
  const report = await read(name);
  verifyOrigin(report);
  assert.equal(report.bootstrapSeed, receipt.bootstrapSeed);
  assert(report.results.every(result => result.passed && result.correct.includes(result.decision.action)), name);
  assert.deepEqual(report.results.map(({ category, actions, correct, seed }) => ({ category, actions, correct, seed })), receipt.data);
}

const mobile = await read('mobile-tactics.json');
verifyOrigin(mobile);
assert.equal(mobile.workerSha256, freeze.workerSha256);
assert.equal(mobile.bootstrapSeed, receipt.bootstrapSeed);
const mobileTactics = mobile.observations.filter(observation => observation.category);
assert.deepEqual(mobileTactics.map(({ category, actions, expected, seed }) => ({ category, actions, correct: expected, seed })), receipt.data);
for (const observation of mobile.observations) {
  const state = replay(observation.actions);
  assert.equal(state.colocacoes, observation.count);
  assert.notEqual(aplicarJogada(state, observation.bestMove), state);
  if (observation.category) {
    assert.equal(observation.correct, true);
    assert(observation.expected.includes(actionCode(observation.bestMove)));
  }
}
console.log(`Worker: ${mobile.observations.length} legal responses, ${mobileTactics.filter(result => result.correct).length}/${mobileTactics.length} correct tactical choices`);

const sweep = await read('swap-sweep.json');
assert.equal(sweep.engineSha256, freeze.engineSha256);
assert.equal(sweep.arenaSha256, freeze.arenaSha256);
const starts = openingClasses.flatMap(kind => ids.filter(node => openingClass(node) === kind));
const seeds = pairSeeds(sweep.developmentMaster, starts.length, false, new Set());
assert.deepEqual(sweep.results.map(result => result.prefix), starts.map(node => [node]));
assert.deepEqual(sweep.results.map(result => result.decision.seed), seeds);
assert.deepEqual(sweep.summaries, Object.fromEntries(openingClasses.map(kind => {
  const subset = sweep.results.filter(result => result.kind === kind);
  return [kind, { swaps: subset.filter(result => result.decision.action === 'swap').length, total: subset.length }];
})));
const examples = { accept: null, refuse: null };
for (const { kind, prefix, decision } of sweep.results) {
  const state = replay(prefix);
  assert.equal(kind, openingClass(prefix[0]));
  assert.equal(state.podeTrocar, true);
  assert.equal(decision.seat, 'jogador2');
  assert.equal(decision.level, 4);
  const next = aplicarJogada(state, decodeAction(decision.action));
  assert.notEqual(next, state);
  assert.equal(next.podeTrocar, false);
  assert.equal(next.jogadorAtual, 'jogador1');
  if (decision.action === 'swap') {
    assert.deepEqual(next.tabuleiro, state.tabuleiro);
    assert.equal(next.cores.jogador2, state.cores.jogador1);
    examples.accept ??= { prefix, seed: decision.seed, action: decision.action };
  } else {
    assert.deepEqual(next.cores, state.cores);
    assert.equal(next.tabuleiro[decision.action], state.cores.jogador2);
    examples.refuse ??= { prefix, seed: decision.seed, action: decision.action };
  }
}
assert(examples.accept && examples.refuse);
console.log('Swap examples', examples);
JS
