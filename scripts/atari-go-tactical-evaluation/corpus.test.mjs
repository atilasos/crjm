import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { fileHash } from '../atari-go-matches/openings.mjs';

const source = 'artifacts/atari-go-2027/tactical-evaluation/fixtures';
const prepare = fileURLToPath(new URL('./prepare_corpus.py', import.meta.url));

function fixture(t) {
  const temp = mkdtempSync(join(tmpdir(), 'atari-tactics-test-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const files = join(temp, 'files');
  cpSync(source, files, { recursive: true });
  const items = join(files, 'items.jsonl');
  const certs = join(files, 'certs.jsonl.gz');
  const commitment = join(files, 'manifest.json');
  const manifest = JSON.parse(readFileSync(commitment));
  const rows = readFileSync(items, 'utf8').trim().split('\n').map(JSON.parse);
  function refresh() {
    writeFileSync(items, rows.map((row) => JSON.stringify(row) + '\n').join(''));
    writeFileSync(commitment, JSON.stringify({ ...manifest, itemsSha256: fileHash(items), certsSha256: fileHash(certs) }));
  }
  function check(split = 'dev', ...args) {
    return spawnSync('python3', [
      prepare, '--items', items, '--split', split, '--commitment', commitment,
      '--commitment-sha256', fileHash(commitment), '--output', temp, ...args,
    ], { encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
  }
  return { check, certs, commitment, items, manifest, refresh, rows };
}

test('rejects item bytes that differ from the committed hash', (t) => {
  const { check, items } = fixture(t);
  writeFileSync(items, '{}\n');
  const result = check();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /SHA-256 mismatch/);
});

test('rejects a family represented twice even with matching byte hashes', (t) => {
  const { rows, refresh, check } = fixture(t);
  rows[1].family = rows[0].family;
  refresh();
  const result = check();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /repeated family key/);
});

test('rejects an item carrying the wrong split and a valid checksum', (t) => {
  const { rows, refresh, check } = fixture(t);
  rows[0].split = 'pilot';
  refresh();
  const result = check();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Invalid item provenance/);
});

test('rejects a missing or misidentified certificate after checking its file hash', (t) => {
  const { certs, refresh, check } = fixture(t);
  writeFileSync(certs, gzipSync('{"id":"dev-other-001","certificate":{}}\n'));
  refresh();
  const result = check();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Certificate IDs differ/);
});

test('rejects a pilot family or canonical board shared with development', (t) => {
  const { rows, manifest, refresh, check } = fixture(t);
  manifest.partition = 'pilot';
  for (const row of rows) {
    row.id = row.id.replace(/^dev-/, 'pilot-');
    row.split = 'pilot';
  }
  refresh();
  const result = check('pilot', '--prior', source, '--require-prior');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /repeated family key/);
});
