import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { BUDGET, historicalIdentity, makeWasm, wasmIdentity } from '../../../../scripts/atari-go-matches/engines.mjs';
import { canonicalMoves, fileHash, seed32 } from '../../../../scripts/atari-go-matches/openings.mjs';
import { captures as captureMoves, initial, legal, play, replay } from '../../../../scripts/atari-go-matches/referee.mjs';

const [candidatePkg, v6Pkg, output] = process.argv.slice(2);
const candidate = wasmIdentity(candidatePkg);
const v6 = wasmIdentity(v6Pkg);
const published = historicalIdentity();
const corpusPath = 'artifacts/atari-go-2027/corpus/dev/items.jsonl';
const openingsPath = 'artifacts/atari-go-2027/arena/development.json';
const officialCaps = { 2: 1_000, 3: 4_000, 4: 8_000, 5: 16_000 };
const motifs = readFileSync(corpusPath, 'utf8').trim().split('\n').map(JSON.parse);
assert(motifs.length === 280 && motifs.every(item => item.split === 'dev'));
const { openings } = JSON.parse(readFileSync(openingsPath));
assert.equal(openings.length, 256);
const positions = [
  ...openings.map(opening => ({ state: replay(opening.moves), id: opening.family })),
  ...motifs.map(item => ({ state: { board: Uint8Array.from(item.boardArray), side: item.toPlay }, id: item.id })),
];

function fixed(engine, state, level, seed, cap = Infinity) {
  const originalNow = Date.now;
  let checks = 0;
  Date.now = () => 0;
  Object.defineProperty(globalThis.performance, 'now', {
    configurable: true, value: () => checks++ > cap ? BUDGET[level] : 0,
  });
  try {
    return engine.choose(state, seed, BUDGET[level]);
  } finally {
    Date.now = originalNow;
    delete globalThis.performance.now;
  }
}

const openingDiversity = {};
const state = initial();
for (const [name, identity] of Object.entries({ candidate, v6, published })) {
  const engine = await makeWasm(identity, 1, name !== 'published');
  const samples = Array.from({ length: 20 }, (_, index) => {
    const seed = seed32('arena-diversity-v1', index);
    const { move } = fixed(engine, state, 1, seed);
    assert.equal(fixed(engine, state, 1, seed).move, move);
    play(state, move);
    return { seed, move, symmetryClass: canonicalMoves([move]) };
  });
  openingDiversity[name] = { samples, classes: new Set(samples.map(sample => sample.symmetryClass)).size };
}
assert(openingDiversity.candidate.classes >= 3);

const pressureCases = [];
for (const opening of openings) {
  const position = replay(opening.moves);
  if (captureMoves(position).length || position.groups.some(group =>
    group.color === position.side && group.liberties.size === 1)) continue;
  const attacked = position.groups.filter(group => group.color !== position.side && group.liberties.size === 2);
  const stable = new Set(legal(position).filter(point => {
    if (!attacked.some(group => group.liberties.has(point))) return false;
    const next = play(position, point);
    return !captureMoves(next).length && next.roots[point].liberties.size >= 3;
  }));
  if (stable.size && stable.size < legal(position).length) pressureCases.push({ opening, position, stable });
  if (pressureCases.length === 40) break;
}
assert(pressureCases.length >= 24);
const pressure = {};
for (const [name, identity] of Object.entries({ candidate, v6 })) {
  const engine = await makeWasm(identity, 1, true);
  let stableAtaris = 0;
  for (const { opening, position, stable } of pressureCases) {
    for (let lane = 0; lane < 32; lane++) {
      const seed = seed32('n1-v7-pressure-v1', opening.family, lane);
      const { move } = fixed(engine, position, 1, seed);
      assert.equal(captureMoves(play(position, move)).length, 0);
      stableAtaris += Number(stable.has(move));
    }
  }
  pressure[name] = { stableAtaris, total: pressureCases.length * 32 };
}

let captures = 0;
const comparisons = {};
for (const reserve of [false, true]) {
  const n1 = await makeWasm(candidate, 1, reserve);
  for (const item of motifs.filter(fixture => fixture.motif === 'immediate-capture')) {
    for (let lane = 0; lane < 4; lane++) {
      const seed = seed32('n1-v7-capture-v1', item.id, lane);
      const { move } = fixed(n1, { board: Uint8Array.from(item.boardArray), side: item.toPlay }, 1, seed);
      assert(item.correctMoves.includes(move), item.id);
      captures++;
    }
  }
  for (const level of [2, 3, 4, 5]) {
    const check = await makeWasm(candidate, level, reserve);
    const reference = await makeWasm(v6, level, reserve);
    const caseId = `${reserve ? 'crjm-2027' : 'legacy'}-N${level}`;
    let checked = 0;
    for (const { state, id } of positions) {
      for (let lane = 0; lane < 2; lane++) {
        const seed = seed32('n1-v7-parity-v1', id, lane);
        assert.deepEqual(fixed(check, state, level, seed, officialCaps[level]),
          fixed(reference, state, level, seed, officialCaps[level]), `${caseId} ${id} seed ${seed}`);
        checked++;
      }
    }
    comparisons[caseId] = { checked, visitCap: officialCaps[level] };
  }
}
writeFileSync(output, JSON.stringify({ candidate, v6, published, comparisons, openingDiversity, pressure,
  sources: { corpusSha256: fileHash(corpusPath), openingsSha256: fileHash(openingsPath) },
  immediateCaptures: captures, positions: positions.length, seedCount: 2,
}, null, 2) + '\n');
