import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { asInput, paths, readJson } from '../atari-go-matches/experiment.mjs';
import { makeWasm, wasmIdentity } from '../atari-go-matches/engines.mjs';
import { RULES, play, replay } from '../atari-go-matches/referee.mjs';
import { checkCpu } from './preflight.mjs';

export const SOURCE = fileURLToPath(import.meta.url);
export const PROTOCOL = Object.freeze({
  schema: 1, method: 'n3-identical-bounded-work', level: 3, partition: 'validation',
  start: 0, positions: 8, repetitions: 16, maximumRowMs: 7500, budgetMs: 8000,
  minimumNormalMs: 250, minimumSlowdown: 4,
});

export function workload(config, configPath, commitment) {
  const files = paths({ commitment });
  const cases = files.read(PROTOCOL.partition).openings.slice(PROTOCOL.start, PROTOCOL.start + PROTOCOL.positions);
  assert.equal(cases.length, PROTOCOL.positions, 'Bounded work requires the eight predeclared validation openings');
  return { protocol: PROTOCOL, config: asInput(configPath), source: asInput(SOURCE), node: process.version,
    identity: wasmIdentity(config.candidatePkg, config.candidateWorker), cpuControl: asInput(config.slowProfile.record),
    commitment: asInput(commitment), openingSha256: files.manifest.partitions.validation.sha256,
    cases: cases.map(({ family, position, seed, moves }) => ({ family, position, seed, moves })) };
}

export function validatePair(normal, slow, expected) {
  const profiles = [normal, slow];
  const identities = profiles.map(({ profile, rows, ...identity }) => identity);
  assert.deepEqual(identities, [expected, expected], 'Bounded work identity changed');
  assert.deepEqual(profiles.map(({ profile }) => profile), ['normal', 'slow'], 'Bounded work profiles differ');
  const count = PROTOCOL.repetitions * PROTOCOL.positions;
  for (const { rows } of profiles) {
    assert.equal(rows.length, count, 'Bounded work needs every predeclared row');
    rows.forEach((row, i) => {
      const sample = expected.cases[i % PROTOCOL.positions];
      assert.deepEqual([row.repeat, row.family, row.seed], [Math.floor(i / PROTOCOL.positions), sample.family, sample.seed]);
      assert.ok(Number.isInteger(row.move) && Number.isSafeInteger(row.nodes) && row.nodes > 0 && Number.isInteger(row.depth), 'Invalid search signature');
      assert.ok(Number.isFinite(row.duration) && row.duration > 0 && row.duration < PROTOCOL.maximumRowMs, 'Bounded work did not finish in time');
      play(replay(sample.moves), row.move);
      assert.deepEqual([row.move, row.nodes, row.depth], [rows[i % PROTOCOL.positions].move, rows[i % PROTOCOL.positions].nodes, rows[i % PROTOCOL.positions].depth],
        'A predeclared repeated search changed its signature');
    });
  }
  const signature = ({ move, nodes, depth }) => [move, nodes, depth];
  assert.deepEqual(normal.rows.map(signature), slow.rows.map(signature), 'Bounded work differs between profiles');
  const normalMs = normal.rows.reduce((sum, { duration }) => sum + duration, 0);
  const slowMs = slow.rows.reduce((sum, { duration }) => sum + duration, 0);
  assert.ok(normalMs >= PROTOCOL.minimumNormalMs, 'The predeclared work did not meet its minimum duration');
  return { normalMs, slowMs, slowdown: slowMs / normalMs, rows: count, pass: slowMs / normalMs >= PROTOCOL.minimumSlowdown };
}

async function run(args) {
  const { values } = parseArgs({ args, options: Object.fromEntries(['config', 'profile', 'commitment', 'out'].map((key) => [key, { type: 'string' }])) });
  const { config: configPath, profile, commitment, out } = values;
  assert.ok(configPath && ['normal', 'slow'].includes(profile) && commitment && out, 'Bounded work requires its frozen config, profile, opening commitment and output');
  const config = readJson(configPath);
  checkCpu(config, profile);
  const expected = workload(config, configPath, commitment);
  const engine = await makeWasm(expected.identity, PROTOCOL.level, RULES);
  const cases = expected.cases.map((sample) => ({ ...sample, state: replay(sample.moves) }));
  const rows = [];
  for (let repeat = 0; repeat < PROTOCOL.repetitions; repeat++) {
    for (const { family, state, seed } of cases) {
      const start = performance.now();
      const { move, stats } = engine.choose(state, seed, PROTOCOL.budgetMs);
      const duration = performance.now() - start;
      play(state, move);
      rows.push({ repeat, family, seed, move, nodes: stats?.nodes, depth: stats?.depth, duration });
    }
  }
  writeFileSync(out, JSON.stringify({ ...expected, profile, rows }, null, 2) + '\n', { flag: 'wx' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run(process.argv.slice(2));
