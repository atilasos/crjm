import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fallbackVerdict, r2Runner, tacticalEvidence } from './fallback-r2.mjs';

const frozen = { config: { sha256: 'test-config' } };
const motifs = ['immediate-capture', 'immediate-defense', 'quiet-safety'];

function evidence(phase = 'promotion') {
  const groups = [];
  const fallback = [];
  for (const profile of ['normal', 'slow']) {
    for (const level of [1, 2, 3]) {
      for (const motif of motifs.slice(0, level)) {
        const items = Array.from({ length: 24 }, (_, index) => ({ family: `${motif}-${index}`, id: `item-${motif}-${index}` }));
        groups.push({ profile, level, motif, planned: 24, items: items.map((item) => ({ ...item, candidate: 1, historical: 1 })) });
        fallback.push({ profile, level, motif, credited: false, pass: true, items: items.map((item) => ({ ...item, passed: 1 })) });
      }
    }
  }
  return { schema: 1, phase, configSha256: frozen.config.sha256, groups, fallback };
}

test('requires six paired fallback groups per profile and records a legal tactical miss', () => {
  const result = evidence();
  const group = result.fallback.at(-1);
  group.items[0].passed = 0;
  group.pass = false;
  const validated = tacticalEvidence(result, 'promotion', frozen);
  assert.equal(validated.fallback.length, 12);
  assert.equal(validated.fallback.filter(({ pass }) => pass).length, 11);
  const { score: { variance, ...score }, ...gate } = validated.fallback.at(-1);
  assert.ok(Math.abs(variance - 1 / 24) < 1e-12);
  assert.deepEqual({ ...gate, score }, {
    profile: 'slow', level: 3, motif: 'quiet-safety', credited: false,
    score: { estimate: 23 / 24, ci95: [21 / 24, 1], n: 24 },
    minimum: 1, pass: false,
  });
});

test('a failed fallback pilot produces a failing verdict even when every candidate decision passed', (context) => {
  const directory = mkdtempSync(join(tmpdir(), 'atari-fallback-test-'));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'tactics-pilot.json');
  const result = evidence('pilot');
  const runner = r2Runner();
  result.r2Runner = runner;
  writeFileSync(path, JSON.stringify(result));
  assert.equal(fallbackVerdict(path, 'pilot', frozen, runner).pass, true);
  result.fallback[0].items[0].passed = 0;
  result.fallback[0].pass = false;
  writeFileSync(path, JSON.stringify(result));
  const verdict = fallbackVerdict(path, 'pilot', frozen, runner);
  assert.equal(verdict.pass, false);
  assert.equal(verdict.groups.length, 12);
  assert.deepEqual(verdict.groups.filter(({ pass }) => !pass).map(({ profile, level, motif }) => ({ profile, level, motif })),
    [{ profile: 'normal', level: 1, motif: 'immediate-capture' }]);
});

test('rejects missing and duplicate fallback groups, including if the paired group was also removed', () => {
  const missing = evidence();
  missing.groups.pop();
  missing.fallback.pop();
  assert.throws(() => tacticalEvidence(missing, 'promotion', frozen), /Missing TypeScript fallback groups: slow:3:quiet-safety/);

  const duplicate = evidence();
  duplicate.fallback.push(duplicate.fallback[0]);
  assert.throws(() => tacticalEvidence(duplicate, 'promotion', frozen), /duplicated or incomplete TypeScript fallback group/);
});

test('rejects incomplete, repeated, unpaired and invalid fallback decisions', () => {
  const incomplete = evidence();
  incomplete.fallback[0].items.pop();
  assert.throws(() => tacticalEvidence(incomplete, 'promotion', frozen), /incomplete TypeScript fallback group/);

  const duplicate = evidence();
  duplicate.fallback[0].items[1] = duplicate.fallback[0].items[0];
  assert.throws(() => tacticalEvidence(duplicate, 'promotion', frozen), /duplicated or unpaired TypeScript fallback item/);

  const unpaired = evidence();
  unpaired.fallback[0].items[0].id = 'another-item';
  assert.throws(() => tacticalEvidence(unpaired, 'promotion', frozen), /duplicated or unpaired TypeScript fallback item/);

  const invalid = evidence();
  invalid.fallback[0].items[0].invalid = { error: 'engine timeout' };
  assert.throws(() => tacticalEvidence(invalid, 'promotion', frozen), /Invalid, duplicated or unpaired TypeScript fallback item/);
});

test('rejects a claimed pass when a fallback decision failed', () => {
  const result = evidence();
  result.fallback[0].items[0].passed = 0;
  assert.throws(() => tacticalEvidence(result, 'promotion', frozen), /fallback verdict disagrees with scores/);
});

test('the frozen runner and the merge signature must both match the gate on disk', (context) => {
  const directory = mkdtempSync(join(tmpdir(), 'atari-fallback-merge-'));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'combined.json');
  const result = evidence();
  writeFileSync(path, JSON.stringify(result));
  assert.throws(() => fallbackVerdict(path, 'promotion', frozen, r2Runner()), /merge lacks the pinned TypeScript fallback runner/);
  result.r2Runner = r2Runner();
  writeFileSync(path, JSON.stringify(result));
  assert.throws(() => fallbackVerdict(path, 'promotion', frozen, []), /runner differs from the frozen plan/);
});
