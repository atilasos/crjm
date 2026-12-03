import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { BUDGET, makeWasm, wasmIdentity } from '../../../../scripts/atari-go-matches/engines.mjs';
import { moveSeed } from '../../../../scripts/atari-go-matches/journal.mjs';
import { play, replay } from '../../../../scripts/atari-go-matches/referee.mjs';
import { fileHash } from '../../../../scripts/atari-go-matches/openings.mjs';

const [firstPkg, secondPkg, secondLevel, firstCap, secondCap, from, count, output] = process.argv.slice(2);
const openingPath = 'artifacts/atari-go-2027/arena/development.json';
const { openings } = JSON.parse(readFileSync(openingPath, 'utf8'));
const cases = openings.slice(Number(from), Number(from) + Number(count));
assert(cases.length === Number(count) && cases.length > 0);
const descriptors = [
  { identity: wasmIdentity(firstPkg), level: 5, cap: Number(firstCap) },
  { identity: wasmIdentity(secondPkg), level: Number(secondLevel), cap: Number(secondCap) },
];
assert(descriptors.every(({ cap, level }) => Number.isSafeInteger(cap) && cap > 0 && [4, 5].includes(level)));
writeFileSync(output, JSON.stringify({ openingSha256: fileHash(openingPath), from: Number(from), count: Number(count), descriptors }) + '\n');

let won = 0;
let lost = 0;
let drawn = 0;
for (const opening of cases) {
  for (const subjectColor of [1, 2]) {
    const engines = await Promise.all(descriptors.map(({ identity, level }) => makeWasm(identity, level, true)));
    let state = replay(opening.moves);
    const moves = [];
    while (!state.terminal) {
      const slot = state.side === subjectColor ? 0 : 1;
      const { level, cap } = descriptors[slot];
      const seed = moveSeed(opening, opening.moves.length + moves.length);
      let checks = 0;
      // Each search visit consults this clock. Real elapsed time never selects or cuts off a move.
      Object.defineProperty(globalThis.performance, 'now', {
        configurable: true,
        value: () => checks++ > cap ? BUDGET[level] : 0,
      });
      let decision;
      try {
        decision = engines[slot].choose(state, seed, BUDGET[level]);
      } finally {
        delete globalThis.performance.now;
      }
      assert(decision.stats.nodes <= cap + 1, 'engine exceeded work cap');
      moves.push({ move: decision.move, nodes: decision.stats.nodes, depth: decision.stats.depth });
      state = play(state, decision.move);
    }
    const result = state.terminal;
    if (result.winner === subjectColor) won++;
    else if (result.winner) lost++;
    else drawn++;
    appendFileSync(output, JSON.stringify({ opening, subjectColor, moves, result }) + '\n');
    console.error(`${won}/${lost}/${drawn} W/L/D, ${moves.length} moves, ${result.reason}`);
  }
}
