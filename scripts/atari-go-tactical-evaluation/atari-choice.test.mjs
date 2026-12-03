import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { asInput } from '../atari-go-matches/experiment.mjs';
import { atariChoiceQualification } from './atari-choice.mjs';

const publicItems = fileURLToPath(new URL('../../artifacts/atari-go-2027/corpus/pilot/items.jsonl', import.meta.url));

test('R1 rejects early losses and fills the pilot cohort in commitment order', () => {
  const qualification = atariChoiceQualification({ items: asInput(publicItems) });
  assert.equal(qualification.rows.length, 40);
  assert.equal(qualification.qualifyingFamilies, 38);
  assert.deepEqual(qualification.rows.filter(({ qualifies }) => !qualifies).map(({ id }) => id),
    ['pilot-atari-choice-001', 'pilot-atari-choice-027']);
  assert.deepEqual(qualification.selected, Array.from({ length: 24 }, (_, i) =>
    `pilot-atari-choice-${String(i + 2).padStart(3, '0')}`));
});

test('R1 requires 24 independent qualifying families and the committed bytes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atari-choice-test-'));
  try {
    const path = join(dir, 'items.jsonl');
    const rows = readFileSync(publicItems, 'utf8').trimEnd().split('\n').map((line) => JSON.parse(line))
      .filter(({ motif }) => motif === 'atari-choice').slice(1, 24);
    rows.push({ ...rows[0], id: 'second-member-of-existing-family' });
    writeFileSync(path, rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
    const items = asInput(path);
    assert.throws(() => atariChoiceQualification({ items }), /needs 24 qualifying independent families, found 23/);
    assert.throws(() => atariChoiceQualification({ items: { ...items, sha256: '0'.repeat(64) } }), /inputs changed/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
