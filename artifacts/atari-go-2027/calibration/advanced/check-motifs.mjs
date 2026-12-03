import { readFileSync } from 'node:fs';
import { BUDGET, makeWasm, wasmIdentity } from '../../../../scripts/atari-go-matches/engines.mjs';
import { fileHash } from '../../../../scripts/atari-go-matches/openings.mjs';

const [profile, pkg, refPkg, ...files] = process.argv.slice(2);
const clock = performance.now.bind(performance);
const identities = [wasmIdentity(pkg), wasmIdentity(refPkg)];
console.log(JSON.stringify({profile, identities, fixtureHashes: files.map((path) => [path, fileHash(path)])}));
for (const path of files) {
  const fixtures = readFileSync(path, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
  const level = fixtures[0].level;
  const engines = await Promise.all(identities.map((identity) => makeWasm(identity, level, true)));
  for (const fixture of fixtures) {
    const board = Uint8Array.from(fixture.board, s => '.XO'.indexOf(s));
    const state = { board, side: 'BW'.indexOf(fixture.toMove) + 1 };
    const original = fixture.correctMoves;
    const seed = fixture.index + 14_200_821;
    const decisions = [];
    for (const engine of engines) {
      let ticks = 0;
      if (profile !== 'timed') {
        const nodeCap = ({3: 32_000, 4: 64_000, 5: 128_000})[level] / (profile === 'slow-work' ? 4 : 1);
        Object.defineProperty(globalThis.performance, 'now', {configurable: true, value: () => ticks++ > nodeCap ? BUDGET[level] : 0});
      }
      const start = clock();
      let decision;
      try {
        decision = engine.choose(state, seed, BUDGET[level]);
      } finally {
        delete globalThis.performance.now;
      }
      decisions.push({move: decision.move, correct: original.includes(decision.move), stats: decision.stats, ms: clock() - start});
    }
    console.log(JSON.stringify({motif: fixture.motif, fixture: fixture.index, level, seed, board: fixture.board, side: state.side, correct: original, decisions}));
  }
}
