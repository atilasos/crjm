import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readJson, tacticalInput } from '../atari-go-matches/experiment.mjs';
import { fileHash } from '../atari-go-matches/openings.mjs';
import { decide } from './decisions.mjs';
import { merge, run } from './evaluate.mjs';

const [profile, out] = process.argv.slice(2);
const fixtures = 'artifacts/atari-go-2027/tactical-evaluation';
const config = join(fixtures, 'smoke-config.json');
const fixture = { phase: 'smoke', levels: '1,2,3', config, out, profile,
  commitment: join(fixtures, 'fixtures/manifest.json'), corpus: join(fixtures, 'fixtures/items.jsonl') };
if (!out) throw new Error('Usage: simulate-smoke.mjs normal|slow|merge|pilot OUTPUT_DIR');

function simulatedDecision(descriptor, item, wrong = false) {
  const result = {
    move: wrong ? 0 : item.correctMoves[0],
    engine: descriptor.kind === 'fallback' ? 'typescript-fallback' : 'rust-wasm',
    directMs: 1,
    stats: descriptor.kind === 'fallback' ? null : { nodes: 7 },
  };
  return decide(descriptor, item, { choose: () => result }, () => {});
}

if (profile === 'merge') {
  const merged = join(out, 'combined.json');
  merge({ normal: join(out, 'normal.json'), slow: join(out, 'slow.json'), out: merged });
  const result = readJson(merged);
  const groups = tacticalInput(merged, 'smoke', { config: { sha256: fileHash(config) } });
  assert.equal(groups.size, 12);
  assert.equal(result.simulated, true);
  assert.equal(result.raw.length, 2);
  assert.equal(result.fallback.length, 12);
  assert.equal(result.fallback.every(({ credited, pass }) => !credited && pass), true);
  for (const [key, { items, pass }] of groups) {
    assert.equal(items.length, 1);
    assert.equal(items[0].candidate, 1);
    assert.equal(items[0].historical, Number(key !== 'normal:3:quiet-safety' && key !== 'slow:3:quiet-safety'));
    assert.equal(pass, true);
  }
  console.info('Match gate accepted 12 paired groups. Both deliberately wrong historical moves counted as misses.');
} else if (profile === 'pilot') {
  const corpusRoot = 'artifacts/atari-go-2027/corpus';
  await run({
    ...fixture, profile: 'normal', split: 'validation', levels: '1,2,3,4,5',
    corpus: join(corpusRoot, 'pilot/items.jsonl'), commitment: join(corpusRoot, 'pilot/manifest.json'),
    prior: [join(corpusRoot, 'dev')],
  }, (descriptor, item) => simulatedDecision(descriptor, item));
  const path = join(out, 'normal.json');
  const result = readJson(path);
  const groups = tacticalInput(path, 'smoke', { config: { sha256: fileHash(config) } });
  assert.equal(result.simulated, true);
  assert.equal(result.certificateReport.total, 6);
  assert.equal(result.certificateReport.failed, 0);
  assert.equal(result.corpus.prior[0].split, 'dev');
  assert.equal(groups.size, 16);
  console.info('Accepted 16 paired groups on six public pilot certificates, spanning levels N1–N5.');
} else {
  let choices = 0;
  await run(fixture, (descriptor, item) => {
    choices += 1;
    const miss = descriptor.id === 'h3' && item.motif === 'quiet-safety';
    return simulatedDecision(descriptor, item, miss);
  });
  assert.ok(choices === 0 || choices === 18);
  const path = join(out, `${profile}.jsonl`);
  const original = readFileSync(path);
  await run(fixture, () => { throw new Error('A resumed decision was called again'); });
  assert.deepEqual(readFileSync(path), original);
  console.info(`${profile}: verified ${choices} simulated choices and byte-for-byte journal resume`);
}
