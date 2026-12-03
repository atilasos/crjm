import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { bootstrap, mean } from '../../../../scripts/atari-go-matches/stats.mjs';

const [scratch, output] = process.argv.slice(2);
const read = name => JSON.parse(readFileSync(join(scratch, `${name}.json`), 'utf8'));
const variants = [
  'screen-local', 'screen-extend', 'screen-balance', 'screen-space-third',
  'first-confirm-extend', 'refine-group-care', 'refine-space-half', 'refine-space-five-eighths',
];
const confirmed = read('confirm-v6');
const parity = read('parity');
const matches = confirmed.matchResults;
const tuning = read('refine-group-care');
assert.equal(confirmed.identities.candidate.wasm, parity.candidate.wasm);
assert.equal(tuning.identities.candidate.wasm, parity.candidate.wasm);
assert(!tuning.families.some(family => confirmed.families.includes(family)));

function summarize(run) {
  const { families, matchResults, ...metadata } = run;
  return { ...metadata, matches: Object.fromEntries(Object.entries(matchResults).map(([id, match]) => {
    const { familyScoresByColorAndSeed: _, ...stats } = match;
    return [id, stats];
  })) };
}

const pairedImprovement = bootstrap(matches['beginner-candidate'].familyScoresByColorAndSeed.map((pair, index) =>
  mean(pair.flat()) - mean(matches['beginner-v5'].familyScoresByColorAndSeed[index].flat())), 'v6-v5-beginner-paired');
const pairedHistorical = bootstrap(matches['candidate-historical'].familyScoresByColorAndSeed.map((pair, index) =>
  mean(pair.flat()) - mean(matches['v5-historical'].familyScoresByColorAndSeed[index].flat())), 'v6-v5-h1-paired');
const screened = variants.map(name => ({ name, ...summarize(read(name)) }));
const result = { candidate: 'group-care', screened, confirmed: summarize(confirmed), parity,
  pairedImprovement, pairedHistorical,
};
writeFileSync(join(output, 'results.json'), JSON.stringify(result, null, 2) + '\n');
const raw = Object.fromEntries([...variants, 'confirm-v6'].map(name => [name, read(name)]));
writeFileSync(join(output, 'paired-scores.json.gz'), gzipSync(JSON.stringify(raw), { level: 9 }));
