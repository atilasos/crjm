import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CPU_SCOPE, cpuList } from './preflight.mjs';
import { matchJobs, reserveOpenings, tacticsJob, withProfile } from './study.mjs';
import { paths } from '../atari-go-matches/experiment.mjs';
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
