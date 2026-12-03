import { readFileSync } from 'node:fs';
import { BUDGET, makeWasm, wasmIdentity } from '../../../../scripts/atari-go-matches/engines.mjs';
import { fileHash } from '../../../../scripts/atari-go-matches/openings.mjs';

const [pkgPath, oldPath, ...traces] = process.argv.slice(2);
const identities = [wasmIdentity(pkgPath), wasmIdentity(oldPath)];
const states = traces.flatMap((trace) => readFileSync(trace, 'utf8').trim().split('\n').slice(1).map(JSON.parse).flatMap(game => game.moves));
let checks = 0;
for (const level of [1, 2]) {
  for (const rules of [false, true]) {
    const engines = await Promise.all(identities.map(identity => makeWasm(identity, level, rules)));
    for (const {position, side, seed} of states) {
      const state = {side, board: Uint8Array.from(position, Number)};
      const [current, original] = engines.map(engine => engine.choose(state, seed, BUDGET[level]).move);
      if (current !== original) throw Error(`Policy mismatch at level ${level}: ${position} seed ${seed}, ${current} versus ${original}`);
      checks++;
    }
  }
}
console.log(JSON.stringify({identities, checks, positions: states.length, traces: traces.map(path => [path, fileHash(path)])}));
