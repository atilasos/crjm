import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { bootstrap, mean } from '../../../../scripts/atari-go-matches/stats.mjs';

const [scratch, output, selected = 'p083'] = process.argv.slice(2);
const read = name => JSON.parse(readFileSync(join(scratch, `${name}.json`), 'utf8'));
const variants = readdirSync(scratch).filter(name => /^screen-.*\.json$/.test(name)).map(name => basename(name, '.json'));
const confirmed = read('confirm-v7');
const parity = read('parity');
const matches = confirmed.matchResults;
const tuning = read(`screen-${selected}`);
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

function pairedDelta(trial, reference, id) {
  return bootstrap(trial.familyScoresByColorAndSeed.map((pair, index) =>
    mean(pair.flat()) - mean(reference.familyScoresByColorAndSeed[index].flat())), id);
}

const pairedBeginner = pairedDelta(matches['beginner-candidate'], matches['beginner-v6'], 'v7-v6-beginner-paired');
const pairedHistorical = pairedDelta(matches['candidate-historical'], matches['v6-historical'], 'v7-v6-h1-paired');
const screened = variants.map(name => ({ name, ...summarize(read(name)) }));
const previous = existsSync(join(scratch, 'confirm-p125.json')) ? read('confirm-p125') : null;
const result = { candidate: selected, screened, confirmed: summarize(confirmed), parity, pairedBeginner, pairedHistorical };
const raw = Object.fromEntries([...variants, 'confirm-v7'].map(name => [name, read(name)]));
if (previous) {
  assert.deepEqual(previous.families, confirmed.families);
  result.initialConfirmation = summarize(previous);
  raw['confirm-p125'] = previous;
}
if (existsSync(join(scratch, 'confirm-h1-timed.json'))) {
  const timed = read('confirm-h1-timed');
  assert.deepEqual(timed.families, confirmed.families);
  assert.equal(timed.identities.candidate.wasm, parity.candidate.wasm);
  assert.equal(timed.seedsPerFamily, 1);
  const fixed = matches['candidate-historical'].familyScoresByColorAndSeed.map(row => row.map(color => color[0]));
  const actual = timed.matchResults['candidate-historical'].familyScoresByColorAndSeed.map(row => row.flat());
  const actualGames = actual.flat();
  const changes = fixed.flat().filter((score, index) => score !== actualGames[index]).length;
  result.timed = { ...summarize(timed), fixedSeedLaneScore: mean(fixed.flat()), changedGameScores: changes };
  raw['confirm-h1-timed'] = timed;
}
writeFileSync(join(output, 'results.json'), JSON.stringify(result, null, 2) + '\n');
writeFileSync(join(output, 'paired-scores.json.gz'), gzipSync(JSON.stringify(raw), { level: 9 }));
