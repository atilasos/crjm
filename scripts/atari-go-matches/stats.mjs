import { rng, seed32 } from './openings.mjs';

export const BOOTSTRAPS = 10_000;
const LOWER_INDEX = 249;
const UPPER_INDEX = 9749;
export const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
export function variance(values) {
  const average = mean(values);
  return values.length > 1 ? values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1) : null;
}

export function bootstrap(values, id) {
  if (!values.length) return null;
  const random = rng(seed32('arena-bootstrap-v1', id));
  const replicates = Array.from({ length: BOOTSTRAPS }, () => {
    let total = 0;
    for (let i = 0; i < values.length; i += 1) total += values[Math.floor(random() * values.length)];
    return total / values.length;
  }).sort((a, b) => a - b);
  return { estimate: mean(values), variance: variance(values), ci95: [replicates[LOWER_INDEX], replicates[UPPER_INDEX]], n: values.length };
}

const winScore = (game) => game.result.winner === 0 ? 0.5 : Number(game.result.winner === game.subjectColor);

export function matchResults(rows) {
  const games = rows.slice(1);
  const families = new Map();
  for (const game of games) {
    const pair = families.get(game.opening.family) ?? [];
    pair.push(game);
    families.set(game.opening.family, pair);
  }
  const scores = new Map();
  const pairMs = [];
  for (const [family, pair] of families) {
    if (family === 'empty' || pair.length !== 2 || pair.some(({ invalid }) => invalid)) continue;
    scores.set(family, mean(pair.map(winScore)));
    pairMs.push(pair.reduce((sum, game) => sum + game.wallMs, 0));
  }
  const valid = games.filter(({ invalid }) => !invalid);
  const colors = [1, 2].map((color) => {
    const group = valid.filter((game) => game.subjectColor === color && scores.has(game.opening.family));
    return {
      color, games: group.length, wins: group.filter((g) => winScore(g) === 1).length,
      draws: group.filter((g) => winScore(g) === 0.5).length,
      losses: group.filter((g) => winScore(g) === 0).length,
      estimate: group.length ? mean(group.map(winScore)) : null,
    };
  });
  return {
    scores, pairMs, colors, invalid: games.filter(({ invalid }) => invalid).map((g) => ({ key: g.key, ...g.invalid })),
    nearReserve: valid.filter((g) => g.plies >= 70).length,
    endedInReserve: valid.filter((g) => g.result.reason === 'reserve').length,
    empty: valid.filter((g) => g.opening.family === 'empty').map((g) => ({ color: g.subjectColor, result: g.result, plies: g.plies })),
  };
}

export function paired(a, b) {
  if (a.size !== b.size || [...a.keys()].some((key) => !b.has(key))) throw new Error('Paired observations require identical families');
  return [...a].map(([key, score]) => [score, b.get(key)]);
}

export function passGate(gate, score, auxiliary) {
  if (gate === 'superiority') return score.estimate >= 0.6 && score.ci95[0] > 0.5;
  if (gate === 'non-inferiority') return score.ci95[0] >= 0.45;
  if (gate === 'pedagogical') return score.ci95[0] >= 0.45 && auxiliary?.estimate >= 0.15 && auxiliary.ci95[0] > 0;
  if (gate === 'accessibility') return score.estimate >= 0.25;
  if (gate === 'accessibility-gain') return score.estimate >= 0.25 && auxiliary?.estimate >= 0.15 && auxiliary.ci95[0] > 0;
  if (gate === 'slow') return score.estimate > 0.5;
  if (gate === 'reference' || gate === 'replaced-by-accessibility') return true;
  throw new Error(`Unknown gate ${gate}`);
}

function histogram(values, space) {
  return space.map((value) => values.filter((observed) => observed.every((x, i) => value[i] === x)).length + 0.5 / space.length);
}

// Tilt the smoothed pilot histogram to the predeclared design effects. With two
// margins, alternate fitting them and keep the original joint cells in the model.
function designDistribution(observations, space, targets) {
  let mass = histogram(observations, space);
  for (let iteration = 0; iteration < 200; iteration += 1) {
    for (const [feature, target] of targets) {
      let low = -40;
      let high = 40;
      for (let step = 0; step < 48; step += 1) {
        const mid = (low + high) / 2;
        const weights = mass.map((p, i) => p * Math.exp(mid * feature(space[i])));
        const total = weights.reduce((sum, p) => sum + p, 0);
        const estimate = weights.reduce((sum, w, i) => sum + w * feature(space[i]), 0) / total;
        if (estimate < target) low = mid;
        else high = mid;
      }
      mass = mass.map((p, i) => p * Math.exp((low + high) / 2 * feature(space[i])));
      const total = mass.reduce((sum, p) => sum + p, 0);
      mass = mass.map((p) => p / total);
    }
    const error = Math.max(...targets.map(([feature, target]) =>
      Math.abs(target - mass.reduce((sum, p, i) => sum + p * feature(space[i]), 0))));
    if (error < 1e-8) return mass;
  }
  throw new Error('Could not fit the pilot design distribution');
}

function counts(n, mass, random) {
  const result = mass.map(() => 0);
  let accumulation = 0;
  const thresholds = mass.map((p) => (accumulation += p));
  for (let i = 0; i < n; i += 1) {
    const value = random();
    const cell = thresholds.findIndex((threshold) => value < threshold);
    result[cell === -1 ? result.length - 1 : cell] += 1;
  }
  return result;
}

function aggregate(frequencies, values) {
  const low = Math.min(...values);
  const high = Math.max(...values);
  const mass = new Array(high - low + 1).fill(0);
  for (const [i, frequency] of frequencies.entries()) mass[values[i] - low] += frequency;
  return { low, high, mass, sum: frequencies.reduce((total, count, i) => total + count * values[i], 0) };
}

function fft(real, imag) {
  const n = real.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    while (j & bit) { j ^= bit; bit >>= 1; }
    j ^= bit;
    if (i < j) {
      [real[i], real[j]] = [real[j], real[i]];
      [imag[i], imag[j]] = [imag[j], imag[i]];
    }
  }
  for (let width = 2; width <= n; width *= 2) {
    const half = width / 2;
    for (let j = 0; j < half; j += 1) {
      const angle = 2 * Math.PI * j / width;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      for (let i = j; i < n; i += width) {
        const k = i + half;
        const a = real[k] * cos - imag[k] * sin;
        const b = imag[k] * cos + real[k] * sin;
        real[k] = real[i] - a;
        imag[k] = imag[i] - b;
        real[i] += a;
        imag[i] += b;
      }
    }
  }
}

// The bootstrap numerator is a sum on a small integer lattice. Inverting its
// characteristic function gives the CDF of an individual bootstrap resample.
export function bootstrapTail({ low, high, mass }, n, limit) {
  const index = limit - low * n;
  if (index < 0) return 0;
  if (index >= (high - low) * n) return 1;
  const width = 2 ** Math.ceil(Math.log2((high - low) * n + 1));
  const real = new Float64Array(width);
  const imag = new Float64Array(width);
  for (let i = 0; i < width; i += 1) {
    const angle = 2 * Math.PI * i / width;
    let a = 0;
    let b = 0;
    for (const [value, weight] of mass.entries()) {
      a += weight / n * Math.cos(angle * value);
      b += weight / n * Math.sin(angle * value);
    }
    const magnitude = Math.min(1, Math.hypot(a, b)) ** n;
    const phase = n * Math.atan2(b, a);
    real[i] = magnitude * Math.cos(phase);
    imag[i] = -magnitude * Math.sin(phase);
  }
  fft(real, imag);
  let tail = 0;
  for (let i = 0; i <= index; i += 1) tail += real[i] / width;
  return Math.max(0, Math.min(1, tail));
}

function lowerPass(lattice, n, limit, random) {
  const probability = bootstrapTail(lattice, n, limit);
  if (probability === 0 || probability === 1) return probability === 0;
  let below = 0;
  for (let i = 0; i < BOOTSTRAPS; i += 1) {
    if (random() < probability && ++below > LOWER_INDEX) return false;
  }
  return true;
}

const pairSpace = [0, 0.25, 0.5, 0.75, 1];
const first = ([value]) => value;
const difference = ([a, b]) => a - b;
const product = (values) => values.flatMap((a) => values.map((b) => [a, b]));

export function simulatePower({ id, gate, strength, tactical = [], accessPairs = [], n, items = 0, trials }) {
  const strengthTarget = ['non-inferiority', 'pedagogical'].includes(gate) ? 0.5 :
    gate.startsWith('accessibility') ? 0.4 : 0.65;
  const accessGain = gate === 'accessibility-gain';
  const space = accessGain ? product(pairSpace) : pairSpace.map((x) => [x]);
  const targets = [[first, strengthTarget], ...(accessGain ? [[difference, 0.25]] : [])];
  const mass = designDistribution(accessGain ? accessPairs : strength.map((x) => [x]), space, targets);
  const itemSpace = product([0, 1]);
  const itemMass = gate === 'pedagogical' ? designDistribution(tactical, itemSpace, [[difference, 0.25]]) : null;
  const strengthValues = space.map((cell) => 4 * first(cell));
  const gainValues = space.map((cell) => 4 * difference(cell));
  const itemValues = itemSpace.map(difference);
  const random = rng(seed32('arena-power-v1', id, n, items, trials));
  let passed = 0;
  for (let trial = 0; trial < trials; trial += 1) {
    const observed = counts(n, mass, random);
    const score = aggregate(observed, strengthValues);
    const average = score.sum / (4 * n);
    if (gate === 'superiority' && average >= 0.6 && lowerPass(score, n, 2 * n, random)) passed += 1;
    if (gate === 'slow' && average > 0.5) passed += 1;
    if (gate === 'accessibility' && average >= 0.25) passed += 1;
    if (gate === 'non-inferiority' && lowerPass(score, n, Math.ceil(9 * n / 5) - 1, random)) passed += 1;
    if (accessGain && average >= 0.25) {
      const gain = aggregate(observed, gainValues);
      if (gain.sum >= 0.6 * n && lowerPass(gain, n, 0, random)) passed += 1;
    }
    if (itemMass && lowerPass(score, n, Math.ceil(9 * n / 5) - 1, random)) {
      const gain = aggregate(counts(items, itemMass, random), itemValues);
      if (gain.sum >= 0.15 * items && lowerPass(gain, items, 0, random)) passed += 1;
    }
  }
  const power = passed / trials;
  const z = 1.6448536269514722;
  const lowerPower = (power + z * z / (2 * trials) -
    z * Math.sqrt(power * (1 - power) / trials + z * z / (4 * trials * trials))) / (1 + z * z / trials);
  return {
    trials, passed, power, lowerPower, strengthTarget,
    model: space.map((cell, i) => ({ cell, p: mass[i] })),
    tacticalModel: itemMass && itemSpace.map((cell, i) => ({ cell, p: itemMass[i] })),
  };
}
