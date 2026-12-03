import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BUDGET, makeWasm, wasmIdentity } from '../../../../scripts/atari-go-matches/engines.mjs';
import { fileHash } from '../../../../scripts/atari-go-matches/openings.mjs';

const [candidate, baseline] = process.argv.slice(2).map(path => wasmIdentity(path));
const corpus = 'artifacts/atari-go-2027/corpus/dev/items.jsonl';
const fixtures = readFileSync(corpus, 'utf8').trim().split('\n').map(JSON.parse);
assert(fixtures.length > 0 && fixtures.every(fixture => fixture.split === 'dev'));

function choose(engine, state, seed, level, cap) {
  let checks = 0;
  Object.defineProperty(globalThis.performance, 'now', {
    configurable: true,
    value: () => checks++ > cap ? BUDGET[level] : 0,
  });
  try {
    const decision = engine.choose(state, seed, BUDGET[level]);
    assert(decision.stats.nodes <= cap + 1);
    return decision.move;
  } finally {
    delete globalThis.performance.now;
  }
}

const results = {};
for (const cap of [64_000, 16_000]) {
  const engines = await Promise.all([candidate, baseline].map(identity => makeWasm(identity, 5, true)));
  const tallies = {};
  for (const [index, fixture] of fixtures.entries()) {
    const { board, toMove, motif, correctMoves } = fixture;
    const state = { board: Uint8Array.from(board, symbol => '.XO'.indexOf(symbol)), side: 'BW'.indexOf(toMove) + 1 };
    const row = tallies[motif] ??= { total: 0, candidate: 0, baseline: 0 };
    const [trial, original] = engines.map(engine => choose(engine, state, 14_200_821 + index, 5, cap));
    row.total++;
    row.candidate += Number(correctMoves.includes(trial));
    row.baseline += Number(correctMoves.includes(original));
  }
  results[cap] = tallies;
}

let lowerLevelDecisions = 0;
for (const level of [1, 2, 3, 4]) {
  for (const rules of [false, true]) {
    const engines = await Promise.all([candidate, baseline].map(identity => makeWasm(identity, level, rules)));
    for (const [index, fixture] of fixtures.entries()) {
      const state = { board: Uint8Array.from(fixture.board, symbol => '.XO'.indexOf(symbol)), side: 'BW'.indexOf(fixture.toMove) + 1 };
      const [trial, original] = engines.map(engine => choose(engine, state, 14_200_821 + index, level, 8_000));
      assert.equal(trial, original, `unchanged N${level}: ${fixture.id}, rules ${rules}`);
      lowerLevelDecisions++;
    }
  }
}
console.log(JSON.stringify({ candidate, baseline, fixtureSha256: fileHash(corpus), results, lowerLevelDecisions }, null, 2));
