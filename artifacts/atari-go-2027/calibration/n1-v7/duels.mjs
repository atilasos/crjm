import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { BUDGET, historicalIdentity, makeWasm, wasmIdentity } from '../../../../scripts/atari-go-matches/engines.mjs';
import { moveSeed } from '../../../../scripts/atari-go-matches/journal.mjs';
import { fileHash, readCommitted, rng, seed32 } from '../../../../scripts/atari-go-matches/openings.mjs';
import { beginner, captures, legal, play, replay } from '../../../../scripts/atari-go-matches/referee.mjs';
import { bootstrap, mean } from '../../../../scripts/atari-go-matches/stats.mjs';

const [pkg, v6, first, count, lanes, output, mode = 'confirm'] = process.argv.slice(2);
const openingPath = 'artifacts/atari-go-2027/arena/development.json';
const commitment = JSON.parse(readFileSync('artifacts/atari-go-2027/arena/openings-commitment.json', 'utf8'));
const { openings } = readCommitted(openingPath, commitment, 'development');
const timed = mode === 'timed';
assert(['screen', 'confirm', 'timed'].includes(mode));
const cases = openings.slice(Number(first), Number(first) + Number(count));
assert(cases.length === Number(count) && cases.length > 0);
assert.equal(new Set(cases.map(({ family }) => family)).size, cases.length);
assert.equal(new Set(cases.map(({ seed }) => seed)).size, cases.length);
assert([1, 2, 4].includes(Number(lanes)));
const identities = { candidate: wasmIdentity(pkg), v6: wasmIdentity(v6), historical: historicalIdentity() };
const controls = {
  candidate: await makeWasm(identities.candidate, 1, true),
  v6: await makeWasm(identities.v6, 1, true),
  historical: await makeWasm(identities.historical, 1, false),
  n2: await makeWasm(identities.candidate, 2, true),
  beginner: { choose: (state, seed) => ({ move: beginner(state, rng(seed)) }) },
};

let pairs = [['beginner', 'candidate'], ['candidate', 'historical']];
if (timed) pairs = [['candidate', 'historical']];
if (mode === 'confirm') pairs.push(['n2', 'candidate'], ['beginner', 'v6'], ['v6', 'historical']);
const audit = { candidateTurns: 0, immediateCaptureOpportunities: 0, immediateCapturesTaken: 0,
  exposedCaptureWithSafeAlternative: 0, unavoidableExposures: 0 };
const matchResults = {};
const realDateNow = Date.now;
const realNow = performance.now.bind(performance);
const measured = { historical: [], candidate: [] };
if (!timed) {
  Date.now = () => 0;
  Object.defineProperty(globalThis.performance, 'now', { configurable: true, value: () => 0 });
}
try {
  for (const [subject, opponent] of pairs) {
    const id = `${subject}-${opponent}`;
    const rows = [];
    for (const opening of cases) {
      const colors = [[], []];
      for (let lane = 0; lane < Number(lanes); lane++) {
        const seeded = lane === 0 ? opening : { ...opening, seed: seed32('n1-v7-dev-seed-v1', opening.seed, lane) };
        for (const subjectColor of [1, 2]) {
          let state = replay(opening.moves);
          let ply = opening.moves.length;
          while (!state.terminal) {
            const player = state.side === subjectColor ? subject : opponent;
            const started = timed ? realNow() : 0;
            const { move } = controls[player].choose(state, moveSeed(seeded, ply), BUDGET[player === 'n2' ? 2 : 1]);
            if (timed) measured[player].push(realNow() - started);
            const next = play(state, move);
            if (player === 'candidate') {
              audit.candidateTurns++;
              const immediate = captures(state);
              if (immediate.length) {
                audit.immediateCaptureOpportunities++;
                audit.immediateCapturesTaken += Number(immediate.includes(move));
              } else if (captures(next).length) {
                const safeAlternative = legal(state).some(point => !captures(play(state, point)).length);
                audit[safeAlternative ? 'exposedCaptureWithSafeAlternative' : 'unavoidableExposures']++;
              }
            }
            state = next;
            ply++;
          }
          const { winner } = state.terminal;
          colors[subjectColor - 1].push(winner === 0 ? 0.5 : Number(winner === subjectColor));
        }
      }
      rows.push(colors);
    }
    const games = rows.flat(2);
    const byFamily = rows.map(row => mean(row.flat()));
    matchResults[id] = { ...bootstrap(byFamily, id), games: games.length,
      wins: games.filter(score => score === 1).length,
      draws: games.filter(score => score === 0.5).length,
      losses: games.filter(score => score === 0).length,
      black: mean(rows.flatMap(row => row[0])), white: mean(rows.flatMap(row => row[1])),
      familyScoresByColorAndSeed: rows,
    };
  }
} finally {
  Date.now = realDateNow;
  delete performance.now;
}
assert.equal(audit.immediateCaptureOpportunities, audit.immediateCapturesTaken);
assert.equal(audit.exposedCaptureWithSafeAlternative, 0);
writeFileSync(output, JSON.stringify({
  protocol: timed
    ? 'Real clock and 100 ms per direct WASM move, under shared arena lock. Color pairs and family bootstrap.'
    : 'Fixed clock at 0. Existing N1/N2 fixed policies and the published H1 fixed depth. Color pairs and family bootstrap.',
  timings: timed ? Object.fromEntries(Object.entries(measured).map(([name, values]) => {
    values.sort((a, b) => a - b);
    return [name, { samples: values.length, p95Ms: values[Math.ceil(values.length * 0.95) - 1],
      maxMs: values.at(-1), over100Ms: values.filter(ms => ms > 100).length,
      over200Ms: values.filter(ms => ms > 200).length }];
  })) : null,
  identities, phase: mode, start: Number(first), count: Number(count), seedsPerFamily: Number(lanes),
  openingSha256: fileHash(openingPath), families: cases.map(({ family }) => family), audit, matchResults,
}, null, 2) + '\n');
