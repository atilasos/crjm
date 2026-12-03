import { readFileSync, appendFileSync, writeFileSync } from 'node:fs';
import { BUDGET, historicalIdentity, makeWasm, wasmIdentity } from '../../../../scripts/atari-go-matches/engines.mjs';
import { moveSeed } from '../../../../scripts/atari-go-matches/journal.mjs';
import { play, replay } from '../../../../scripts/atari-go-matches/referee.mjs';
import { fileHash } from '../../../../scripts/atari-go-matches/openings.mjs';

const [mode, firstPkg, firstLevelString, secondPkg, secondLevelString, fromString, countString, out] = process.argv.slice(2);
const [firstLevel, secondLevel, from, count] = [firstLevelString, secondLevelString, fromString, countString].map(Number);
const openingPath = 'artifacts/atari-go-2027/arena/development.json';
const { openings } = JSON.parse(readFileSync(openingPath));
const tracePath = (level) => `/tmp/crjm-atari-dec/development-d2/historical-${level === 5 ? 4 : level}.jsonl`;
const args = [
  { pkg: firstPkg, level: firstLevel },
  { pkg: secondPkg, level: secondLevel },
];
const nodeBudgets = mode === 'fixed-full'
  ? [0, 0, 0, 160_000, 320_000, 640_000]
  : [0, 0, 0, 32_000, 64_000, 128_000];
const fixed = mode === 'fixed' || mode === 'fixed-full';
if (!fixed && mode !== 'timed') throw Error('Expected fixed, fixed-full or timed');
const capturedNow = globalThis.performance.now.bind(globalThis.performance);
const realDateNow = Date.now;

function historicalNodes(level) {
  const traces = readFileSync(tracePath(level), 'utf8').trim().split('\n').slice(1).map(JSON.parse);
  const buckets = Array.from({length: 10}, () => []);
  for (const game of traces) {
    for (const step of game.moves) {
      if (step.engine === `h${level === 5 ? 4 : level}` && step.stats.nodes > 1 && step.stats.elapsedMs >= step.budgetMs * 0.9) {
        buckets[Math.floor(step.ply / 8)].push(step.stats.nodes);
      }
    }
  }
  const medians = buckets.map((bucket) => bucket.sort((a,b) => a-b)[Math.floor(bucket.length / 2)]);
  return medians.map((median, index) => {
    let source = index;
    while (medians[source] === undefined && source > 0) source--;
    return (median ?? medians[source] ?? medians.find(Boolean)) * (level === 5 ? 2 : 1);
  });
}

const descriptors = args.map(({pkg, level}) => {
  const historical = pkg === 'historical';
  return {
    historical, level, innerLevel: historical && level === 5 ? 4 : level,
    budgetMs: BUDGET[level],
    identity: historical ? (fixed ? wasmIdentity('.tmp/atari-advanced/historical-pkg') : historicalIdentity()) : wasmIdentity(pkg),
    nodeCap: !fixed ? null : historical ? historicalNodes(level) : nodeBudgets[level],
    sourceTrace: fixed && historical ? { path: tracePath(level), sha256: fileHash(tracePath(level)) } : null,
  };
});
writeFileSync(out, JSON.stringify({
  mode, from, count, openingSha256: fileHash(openingPath), engines: descriptors,
}) + '\n');

let won = 0, lost = 0, drawn = 0;
for (const opening of openings.slice(from, from + count)) {
  for (const subjectColor of [1,2]) {
    const engines = await Promise.all(descriptors.map(({identity, historical, innerLevel}) => makeWasm(identity, innerLevel, !historical)));
    let state = replay(opening.moves);
    const moves = [];
    while (!state.terminal) {
      const slot = state.side === subjectColor ? 0 : 1;
      const engine = engines[slot];
      const desc = descriptors[slot];
      const ply = opening.moves.length + moves.length;
      const seed = moveSeed(opening, ply);
      const start = capturedNow();
      if (fixed && desc.historical) {
        Date.now = () => 0;
        engine.api.set_node_limit(desc.nodeCap[Math.floor(ply / 8)]);
      }
      if (fixed && !desc.historical) {
        let ticks = 0;
        // The candidate visits exactly one position per deadline check.
        Object.defineProperty(globalThis.performance, 'now', {configurable: true, value: () => desc.nodeCap > 0 && ticks++ > desc.nodeCap ? desc.budgetMs : 0});
      }
      let decision;
      try {
        decision = engine.choose(state, seed, desc.budgetMs);
      } finally {
        Date.now = realDateNow;
        delete globalThis.performance.now;
      }
      const elapsedMs = capturedNow() - start;
      if (!fixed && elapsedMs > desc.budgetMs + 100) throw Error(`Deadline at ply ${ply} after ${elapsedMs} ms`);
      moves.push({move: decision.move, nodes: decision.stats.nodes, depth: decision.stats.depth, elapsedMs});
      state = play(state, decision.move);
    }
    const result = state.terminal;
    if (result.winner === subjectColor) won++;
    else if (result.winner) lost++;
    else drawn++;
    appendFileSync(out, JSON.stringify({opening, subjectColor, moves, result}) + '\n');
    console.error(`${from} ${firstLevel}:${secondLevel} W/L/D ${won}/${lost}/${drawn} ${moves.length} moves ${result.reason}`);
  }
}
