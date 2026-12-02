import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { canonical, decodeAction, isReserved, json, replay, sha256, stream, actionCode } from '../../../scripts/y-arena-data';
import { Y_FINAL_INITIAL_WEIGHTS, Y_FINAL_POLICY_FEATURES } from '../../../src/games/y/ai/final-policy';

const { values } = parseArgs({ options: {
  train: { type: 'string' }, validation: { type: 'string' }, out: { type: 'string' },
} });
if (!values.train || !values.validation || !values.out) throw new Error('Required --train PATH --validation PATH --out PATH');

const dimension = Y_FINAL_POLICY_FEATURES.length;
type Example = { x: number[]; p: number };
const asRecord = (value: unknown) =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {};

async function load(path: string) {
  const raw = await readFile(path);
  const dataset = asRecord(JSON.parse(raw.toString()));
  if (dataset.mode !== 'selfplay' || !Array.isArray(dataset.results)) throw new Error('Expected selfplay output');
  const keys = new Set<number>();
  const prefixes = new Set<string>();
  const rows: Example[][] = [];
  for (const result of dataset.results) {
    const { pair, games } = asRecord(result);
    const { seed, prefix } = asRecord(pair);
    if (typeof seed !== 'number' || !Number.isInteger(seed) || seed < 0 || seed >= 2 ** 31 || keys.has(seed) ||
      !Array.isArray(prefix) || !Array.isArray(games) || games.length !== 1) {
      throw new Error('Invalid selfplay game');
    }
    const key = canonical(replay(prefix.map(code => actionCode(decodeAction(code)))));
    if (isReserved(key) || prefixes.has(key)) throw new Error('Invalid selfplay prefix');
    keys.add(seed);
    prefixes.add(key);
    const { examples } = asRecord(games[0]);
    if (!Array.isArray(examples)) throw new Error('Missing examples');
    for (const row of examples) {
      const { target } = asRecord(row);
      if (!Array.isArray(target) || target.length < 2) throw new Error('Expected policy targets');
      const examples = target.map(value => {
        const { features, visits } = asRecord(value);
        if (!Array.isArray(features) || features.length !== dimension ||
          features.some(x => typeof x !== 'number' || !Number.isFinite(x)) ||
          typeof visits !== 'number' || !Number.isSafeInteger(visits) || visits < 0) throw new Error('Invalid target');
        return { x: features.map(Number), p: Math.sqrt(visits) };
      });
      const total = examples.reduce((sum, { p }) => sum + p, 0);
      if (!total) throw new Error('Missing visits');
      rows.push(examples.map(({ x, p }) => ({ x, p: p / total })));
    }
  }
  if (!rows.length) throw new Error('No positions');
  return { rows, keys, prefixes, digest: sha256(raw), winnerSeats: dataset.winnerSeats };
}

const [train, validation] = await Promise.all([load(values.train), load(values.validation)]);
if ([...train.keys].some(seed => validation.keys.has(seed)) || [...train.prefixes].some(prefix => validation.prefixes.has(prefix))) {
  throw new Error('Training and validation games overlap');
}
const weights = [...Y_FINAL_INITIAL_WEIGHTS];
const scores = new Float64Array(Math.max(...[...train.rows, ...validation.rows].map(row => row.length)));

function score(row: Example[], gradient?: Float64Array) {
  let max = -Infinity;
  for (let i = 0; i < row.length; i++) {
    const { x } = row[i]!;
    let logit = 0;
    for (let j = 0; j < dimension; j++) logit += x[j]! * weights[j]!;
    scores[i] = logit;
    max = Math.max(max, logit);
  }
  let sum = 0;
  for (let i = 0; i < row.length; i++) sum += Math.exp(scores[i]! - max);
  const logTotal = Math.log(sum);
  let loss = 0;
  for (let i = 0; i < row.length; i++) {
    const { x, p } = row[i]!;
    const logProbability = scores[i]! - max - logTotal;
    loss -= p * logProbability;
    if (gradient) {
      const difference = Math.exp(logProbability) - p;
      for (let j = 0; j < dimension; j++) gradient[j]! += difference * x[j]!;
    }
  }
  return loss;
}

const lossOn = (rows: Example[][]) => rows.reduce((total, row) => total + score(row), 0) / rows.length;
const initialLoss = { train: lossOn(train.rows), validation: lossOn(validation.rows) };
let best = { epoch: 0, validationLoss: initialLoss.validation, weights: [...weights] };
const epochs = 30;
const batch = 48;
const step = .32;
const regularization = .003;
const random = stream('y-n5-dev-fit-v1', 'row-order');
const order = train.rows.map((_, i) => i);
const gradient = new Float64Array(dimension);
const curve = [];
for (let epoch = 1; epoch <= epochs; epoch++) {
  for (let j = order.length - 1; j > 0; j--) {
    const k = Math.floor(random() / 2 ** 32 * (j + 1));
    [order[j], order[k]] = [order[k]!, order[j]!];
  }
  for (let i = 0; i < order.length; i += batch) {
    gradient.fill(0);
    const end = Math.min(order.length, i + batch);
    for (let j = i; j < end; j++) score(train.rows[order[j]!]!, gradient);
    for (let j = 0; j < dimension; j++) {
      const penalty = regularization * (weights[j]! - Y_FINAL_INITIAL_WEIGHTS[j]!);
      weights[j]! -= step / Math.sqrt(epoch) * (gradient[j]! / (end - i) + penalty);
    }
  }
  const validationLoss = lossOn(validation.rows);
  curve.push({ epoch, trainLoss: lossOn(train.rows), validationLoss });
  if (validationLoss < best.validationLoss) best = { epoch, validationLoss, weights: [...weights] };
}
const result = {
  features: Y_FINAL_POLICY_FEATURES, initialWeights: Y_FINAL_INITIAL_WEIGHTS, initialLoss,
  target: 'square-root-normalized root visit counts from development selfplay',
  parameters: { epochs, batch, step, regularization }, curve, ...best,
  train: { games: train.keys.size, positions: train.rows.length, winnerSeats: train.winnerSeats, sha256: train.digest },
  validation: { games: validation.keys.size, positions: validation.rows.length, winnerSeats: validation.winnerSeats, sha256: validation.digest },
};
await writeFile(values.out, json(result));
process.stdout.write(json({ ...result, curve: undefined }));
