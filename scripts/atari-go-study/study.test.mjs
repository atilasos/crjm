import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CPU_SCOPE, cpuList } from './preflight.mjs';
import { matchJobs, prepareV7Promotion, reserveOpenings, tacticsJob, withProfile } from './study.mjs';
import { asInput, paths, readJson } from '../atari-go-matches/experiment.mjs';
import { schedule } from '../atari-go-matches/matches.mjs';
import { V7_PILOT, sizeV7Matches, v7Cohort, v7Inputs } from './v7-pilot.mjs';
import { PROTOCOL, validatePair } from './bounded-work.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const corpus = join(root, 'artifacts/atari-go-2027/corpus');
const study = '/tmp/atari-study-test';
const context = (candidateN6) => ({
  study, configPath: join(study, 'config.json'), config: { candidateN6 },
  manifests: { historical: {}, ...(candidateN6 === 'server' && { candidate: {} }) },
  anchors: ['pilot/manifest.json', 'commitments/test.json', 'commitments/reserve.json']
    .map((file) => ({ path: join(corpus, file), sha256: 'a'.repeat(64) })),
});
const argument = (argv, option) => argv[argv.indexOf(option) + 1];

test('serial plans select one match per launch and check only the participating services', () => {
  const ctx = context('server');
  const normal = matchJobs(ctx, 'all', 'pilot');
  assert.equal(normal.length, 13);
  assert.ok(normal.every(({ profile, name, argv }) => profile === 'normal' && argument(argv, '--match') === name));
  assert.deepEqual(normal.find(({ name }) => name === 'adjacent-6').services, ['candidate']);
  assert.deepEqual(normal.find(({ name }) => name === 'historical-6').services, ['candidate', 'historical']);
  assert.deepEqual(matchJobs(ctx, 'slow', 'pilot').map(({ name, services }) => [name, services]),
    [2, 3, 4, 5].map((level) => [`slow-${level}`, []]));
  assert.throws(() => matchJobs(ctx, 'stranger', 'pilot'), /Unknown scheduled match/);
});

test('normal and slow launches share CPU4 while slow fixes both quota and period', () => {
  const ctx = context('local');
  const [normal] = matchJobs(ctx, 'historical-6', 'pilot');
  const [slow] = matchJobs(ctx, 'slow-6', 'pilot');
  assert.deepEqual(normal.services, ['historical']);
  assert.deepEqual(slow.services, []);
  assert.deepEqual(withProfile(ctx, normal).slice(0, 3), ['taskset', '-c', '4']);
  assert.deepEqual(withProfile(ctx, slow, null).slice(0, CPU_SCOPE.length + 3), [...CPU_SCOPE, 'taskset', '-c', '4']);
  assert.ok(CPU_SCOPE.includes('CPUQuota=20%') && CPU_SCOPE.includes('CPUQuotaPeriodSec=10ms'));
  const supervised = withProfile(ctx, slow, 'pilot.service');
  assert.deepEqual(supervised.slice(supervised.indexOf('--') - 4, supervised.indexOf('--')),
    ['-p', 'BindsTo=pilot.service', '-p', 'After=pilot.service']);
  assert.deepEqual(cpuList('4-5,8,10-12,11'), [4, 5, 8, 10, 11, 12]);
  assert.throws(() => cpuList(''), /explicit Linux CPU list/);
});

test('tactical jobs pin the public commitment and open only the requested partition', () => {
  const ctx = context('server');
  const pilot = tacticsJob(ctx, 'slow', 'pilot');
  assert.deepEqual(pilot.services, []);
  assert.equal(argument(pilot.argv, '--corpus'), join(corpus, 'pilot/items.jsonl'));
  assert.ok(!pilot.argv.includes('--plan') && !pilot.argv.includes('--sealed'));
  const commitment = join(corpus, 'commitments/reserve-v2.json');
  const plan = { path: join(study, 'plan.json'), sha256: 'b'.repeat(64), partition: 'reserve',
    promotionTactics: { partitions: { reserve: { input: { path: commitment, sha256: 'c'.repeat(64) } } } } };
  const sealed = '/closed/atari-go-corpus';
  const promotion = tacticsJob(ctx, 'normal', 'promotion', plan, sealed);
  assert.deepEqual(promotion.services, ['historical', 'candidate']);
  assert.equal(argument(promotion.argv, '--plan-sha256'), plan.sha256);
  assert.equal(argument(promotion.argv, '--corpus'), join(sealed, 'reserve/items.jsonl'));
  assert.equal(argument(promotion.argv, '--commitment'), commitment);
  assert.ok(promotion.argv.includes(join(sealed, 'test')));
});

test('bounded work requires every predeclared search and matches the full signatures', () => {
  const expected = { protocol: PROTOCOL, cases: Array.from({ length: 8 }, (_, i) =>
    ({ family: 'fixture-' + i, seed: i, moves: [] })) };
  const rows = Array.from({ length: 128 }, (_, i) => ({
    repeat: Math.floor(i / 8), family: expected.cases[i % 8].family, seed: i % 8,
    move: i % 8, nodes: 100 + i % 8, depth: 2, duration: 3,
  }));
  const normal = { ...expected, profile: 'normal', rows };
  const slow = { ...expected, profile: 'slow', rows: rows.map((row) => ({ ...row, duration: 15 })) };
  assert.deepEqual(validatePair(normal, slow, expected), {
    normalMs: 384, slowMs: 1920, slowdown: 5, rows: 128, pass: true,
  });
  assert.throws(() => validatePair(normal, { ...slow, rows: slow.rows.slice(1) }, expected), /every predeclared row/);
  slow.rows[15].depth = 3;
  assert.throws(() => validatePair(normal, slow, expected), /changed its signature/);
});

test('a successor uses unused validation families and preserves both sealed commitments', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'atari-study-reserve-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const original = paths({ commitment: join(root, 'artifacts/atari-go-2027/arena/openings-commitment.json') });
  const first = reserveOpenings(directory);
  assert.deepEqual(reserveOpenings(directory), first);
  const successor = paths({ commitment: first.path, sealed: join(directory, 'missing-private-archive') });
  for (const partition of ['development', 'heldout', 'reserve']) {
    assert.deepEqual(successor.manifest.partitions[partition], original.manifest.partitions[partition]);
  }
  assert.deepEqual(successor.read('validation').openings, original.read('validation').openings.slice(48));
  const ctx = { ...context('server'), openingCommitment: first.path, verifier: { cpus: [14, 15] } };
  assert.equal(argument(matchJobs(ctx, 'access-candidate', 'pilot')[0].argv, '--commitment'), first.path);
  const tactics = tacticsJob(ctx, 'slow', 'pilot').argv;
  assert.equal(argument(tactics, '--opening-commitment'), first.path);
  assert.equal(argument(tactics, '--verify-jobs'), '2');
});

test('V7 binds fresh cohorts to its pilot runner without routing promotion through it', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'atari-study-v7-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const original = paths({ commitment: join(root, 'artifacts/atari-go-2027/arena/openings-commitment.json') });
  const input = reserveOpenings(directory, true);
  const files = paths({ commitment: input.path, sealed: join(directory, 'missing-private-archive') });
  for (const partition of ['heldout', 'reserve']) {
    assert.deepEqual(files.manifest.partitions[partition], original.manifest.partitions[partition]);
  }
  assert.deepEqual(files.read('validation').openings, original.read('validation').openings.slice(96));
  const ctx = { ...context('server'), openingCommitment: input.path, v7: v7Inputs() };
  assert.equal(matchJobs(ctx, 'historical-1', 'pilot')[0].argv[1], V7_PILOT);
  assert.notEqual(matchJobs(ctx, 'historical-1', 'promotion')[0].argv[1], V7_PILOT);
  const tactics = tacticsJob(ctx, 'normal', 'pilot').argv;
  assert.equal(tactics[1], join(root, 'scripts/atari-go-tactical-evaluation/evaluate-r1.mjs'));
  assert.equal(argument(tactics, '--out'), join(study, 'tactical-pilot-r1'));
  assert.equal(argument(tactics, '--corpus'), join(corpus, 'pilot/items.jsonl'));
  assert.deepEqual(v7Cohort({ id: 'access-candidate', gate: 'accessibility' }), { start: 96, pairs: 96 });
  assert.deepEqual(v7Cohort({ id: 'historical-1', gate: 'superiority' }), { start: 96, pairs: 96 });
  assert.deepEqual(v7Cohort({ id: 'access-historical', gate: 'reference' }), { start: 96, pairs: 96 });
  assert.deepEqual(v7Cohort({ id: 'historical-6', gate: 'superiority' }), { start: 192, pairs: 24 });
  assert.deepEqual(v7Cohort({ id: 'slow-5', gate: 'slow' }), { start: 224, pairs: 32 });
});

test('V7 registers promotion before qualifying the reserve and dry-run does neither', (t) => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'atari-study-v7-promotion-'));
  t.after(() => rmSync(dataRoot, { recursive: true, force: true }));
  const directory = join(dataRoot, 'partition-use');
  const markers = { heldout: join(directory, 'heldout.json'), reserve: join(directory, 'reserve.json') };
  const ctx = { dataRoot, study: dataRoot };
  const archives = { tactics: join(dataRoot, 'fixture-corpus') };
  const planPath = join(dataRoot, 'plan.json');
  const inputPath = join(dataRoot, 'commitment.json');
  const previousPlan = { path: '/fixture/heldout.json', sha256: 'a'.repeat(64) };
  const fixture = join(archives.tactics, 'reserve');
  const items = join(fixture, 'items.jsonl');
  const certificates = join(fixture, 'certs.jsonl.gz');
  mkdirSync(directory, { mode: 0o700 });
  mkdirSync(fixture, { recursive: true });
  writeFileSync(markers.heldout, JSON.stringify(previousPlan));
  writeFileSync(planPath, '{}');
  prepareV7Promotion(ctx, null, null, true, true);
  assert.ok(!existsSync(markers.reserve));

  const publicRow = readFileSync(join(corpus, 'pilot/items.jsonl'), 'utf8').split('\n')
    .find((line) => JSON.parse(line).id === 'pilot-atari-choice-002');
  writeFileSync(items, publicRow + '\n');
  writeFileSync(certificates, 'fixture certificate');
  writeFileSync(inputPath, JSON.stringify({ itemsSha256: asInput(items).sha256, certsSha256: asInput(certificates).sha256 }));
  const plan = { path: planPath, partition: 'reserve', previousPlan, matches: {},
    promotionTactics: { partitions: { reserve: { input: asInput(inputPath) } } } };
  assert.throws(() => prepareV7Promotion(ctx, plan, archives, true, false), /needs 24 qualifying independent families, found 1/);
  assert.deepEqual(readJson(markers.reserve), asInput(planPath));
  assert.ok(!existsSync(join(dataRoot, 'promotion-tactical-qualification.json')));
});

test('V7 sizing consumes the full pilot sample for each comparison', { timeout: 180_000 }, () => {
  const config = { candidateN6: 'server' };
  const reads = new Map(schedule(config).map(spec => {
    const { pairs } = v7Cohort(spec);
    return [spec.id, {
      scores: new Map(Array.from({ length: pairs }, (_, i) => [`synthetic-${i}`, [0, 0.5, 1, 1][i % 4]])),
      pairMs: Array(pairs).fill(100),
      raw: { path: spec.id, sha256: 'synthetic' },
    }];
  }));
  const plan = sizeV7Matches(config, reads, 2048);
  assert.ok(plan.jointPowerLower >= 0.8);
  assert.equal(plan.accessException, false);
  for (const spec of schedule(config)) assert.equal(plan.matches[spec.id].pilotPairs, v7Cohort(spec).pairs);
  assert.ok(plan.matches['access-candidate'].n >= 64);
  reads.get('historical-1').scores.delete('synthetic-0');
  assert.throws(() => sizeV7Matches(config, reads, 2048), /Pilot pair count differs/);
});
