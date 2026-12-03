import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { arch, cpus, hostname } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeEngine } from './engines.mjs';
import { gameKey, readJournal, verifyGame } from './journal.mjs';
import { schedule } from './matches.mjs';
import { fileHash, json, readCommitted, seed32, sha256 } from './openings.mjs';
import { bootstrap, matchResults, mean, paired, passGate, simulatePower, variance } from './stats.mjs';
import { workerEvidence, percentile } from './worker-probe.mjs';

export const PILOT_PAIRS = 24;
const POWER_TRIALS = 600;
const MAIN_FILES = readdirSync(dirname(fileURLToPath(import.meta.url))).filter((name) =>
  (name.endsWith('.mjs') && !name.endsWith('.test.mjs')) || name === 'arena.sh').sort();
export const readJson = (path) => JSON.parse(readFileSync(path));
export const writeNew = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
export const runnerHash = () => sha256(json(MAIN_FILES.map((name) => [name, fileHash(fileURLToPath(new URL(name, import.meta.url)))])));

export function paths(options) {
  const commitment = resolve(options.commitment ?? 'artifacts/atari-go-2027/arena/openings-commitment.json');
  const publicDir = dirname(commitment);
  const sealed = resolve(options.sealed ?? '/tmp/crjm-atari-dec/arena-sealed');
  const manifest = readJson(commitment);
  return {
    commitment, manifest, publicDir, sealed,
    read(partition) {
      const dir = ['heldout', 'reserve'].includes(partition) ? sealed : publicDir;
      return readCommitted(join(dir, `${partition}.json`), manifest, partition);
    },
  };
}

export function asInput(path) {
  return { path: resolve(path), sha256: fileHash(path) };
}

export function freeze(config, configPath) {
  if (!['local', 'server'].includes(config.candidateN6) || !config.revision ||
      !config.candidateWorker || !config.slowProfile?.record ||
      !Number.isFinite(config.slowProfile.maxPercent) || config.slowProfile.maxPercent <= 0 || config.slowProfile.maxPercent > 25) {
    throw new Error('Declare candidate revision, N6 backend, production worker and slow profile CPU control record');
  }
  const descriptors = new Map(schedule(config).flatMap(({ subject, opponent }) => [subject, opponent])
    .map((id) => [id, describeEngine(id, config)]));
  if (config.preserveHistoricalNetwork &&
      descriptors.get('c6').identity.checkpoint !== descriptors.get('h6').identity.checkpoint) {
    throw new Error('Historical network exception requires the same checkpoint');
  }
  return {
    config: asInput(configPath), revision: config.revision, engines: [...descriptors.values()],
    cpuControl: asInput(config.slowProfile.record),
    runnerSha256: runnerHash(),
  };
}

export function machine() {
  const cpu = cpus();
  return { hostname: hostname(), arch: arch(), cpu: cpu[0]?.model, logicalCpus: cpu.length, node: process.version };
}

export function emptyOpening() {
  return { family: 'empty', position: sha256('0'.repeat(81)), moves: [], seed: seed32('arena-empty-v1') };
}

export function selection(spec, phase, config, plan, files, count) {
  const partition = { development: 'development', smoke: 'development', pilot: 'validation', promotion: plan?.partition }[phase];
  const document = files.read(partition);
  const openings = document.openings;
  const slow = spec.gate === 'slow';
  let chosen;
  if (phase === 'promotion') {
    const n = plan.matches[spec.id].n;
    chosen = slow ? openings.slice(plan.normalSpan, plan.normalSpan + n) : openings.slice(0, n);
    if (chosen.length !== n) throw new Error('Promotion asks for more openings than committed');
  } else {
    const start = phase === 'pilot' && slow ? PILOT_PAIRS : 0;
    const n = phase === 'pilot' ? PILOT_PAIRS : count;
    chosen = openings.slice(start, start + n);
    if (chosen.length !== n) throw new Error('Opening count exceeds the chosen partition');
  }
  if (phase === 'promotion' && !slow) chosen.push(emptyOpening());
  return { partition, chosen };
}

export function headerFields(phase, files, partition, configPath, spec, config, planInput) {
  return {
    config: asInput(configPath),
    runnerSha256: runnerHash(),
    machine: machine(),
    openingCommitment: asInput(files.commitment),
    openingHash: files.manifest.partitions[partition].sha256,
    partition,
    profile: spec.gate === 'slow' ? 'slow' : 'normal',
    cpuControl: spec.gate === 'slow' ? asInput(config.slowProfile.record) : null,
    plan: planInput ?? null,
  };
}

export function collect({ dirs, spec, phase, config, configPath, plan, planInput, files, count, allowMissing = false }) {
  const { chosen, partition } = selection(spec, phase, config, plan, files, count);
  const path = join(dirs, `${spec.id}.jsonl`);
  if (!existsSync(path) && allowMissing) return { complete: false, logged: 0, missing: path };
  const rows = readJournal(path);
  const [header] = rows;
  const expectedHeader = {
    type: 'header', schema: 1, rulesVersion: 'crjm-2027',
    ...headerFields(phase, files, partition, configPath, spec, config, planInput),
    phase, match: spec,
    engines: [spec.subject, spec.opponent].map((id) => describeEngine(id, config)),
    families: chosen.map(({ family }) => family),
  };
  if (json(header) !== json(expectedHeader)) throw new Error(`Journal provenance mismatch at ${path}`);
  const openings = new Map(chosen.map((opening) => [opening.family, opening]));
  const keys = new Set();
  for (const game of rows.slice(1)) {
    const opening = openings.get(game.opening?.family);
    if (!opening || keys.has(game.key)) throw new Error(`Unexpected or repeated game ${game.key}`);
    verifyGame(header, game, opening);
    keys.add(game.key);
  }
  const result = matchResults(rows);
  const complete = chosen.every((opening) => [1, 2].every((color) => keys.has(gameKey(opening, color)))) && !result.invalid.length;
  return { ...result, complete, logged: keys.size, raw: asInput(path), plannedGames: 2 * chosen.length, rows };
}

export function tacticalInput(path, phase, frozen) {
  const data = readJson(path);
  if (data.schema !== 1 || data.phase !== phase || data.configSha256 !== frozen.config.sha256 || !Array.isArray(data.groups)) {
    throw new Error('Tactical evidence needs the matching phase and frozen configuration hash');
  }
  const groups = new Map();
  for (const group of data.groups) {
    const { level, motif, profile, items } = group;
    const key = `${profile}:${level}:${motif}`;
    const families = new Set(items.map((item) => item.family));
    if (groups.has(key) || families.size !== items.length || !items.every(({ family, candidate, historical, invalid }) =>
      typeof family === 'string' && family.length && [0, 1].includes(candidate) &&
      (historical === undefined || [0, 1].includes(historical)) && !invalid)) {
      throw new Error(`Invalid, duplicated or incomplete tactic evidence at ${key}`);
    }
    groups.set(key, group);
  }
  return groups;
}

const REQUIREMENTS = [
  ['immediate-capture', 1], ['immediate-defense', 1], ['quiet-safety', 1],
  ['atari-chain', 0.75], ['double-threat', 0.75], ['ladder', 0.75], ['atari-choice', 0.75],
];

function pairedTactic(groups, spec, minimum) {
  const level = Number(spec.subject.slice(1));
  const result = groups?.get(`normal:${level}:${spec.motif}`)?.items;
  if (!result || result.length < minimum || result.some(({ historical }) => historical === undefined)) {
    throw new Error(`Need ${minimum} paired tactical families for ${spec.id}, ${spec.motif}`);
  }
  return result.slice(0, minimum).map(({ candidate, historical }) => [candidate, historical]);
}

function tacticalGates(groups, config, plan) {
  const results = [];
  for (const profile of ['normal', 'slow']) {
    const last = profile === 'slow' && config.candidateN6 === 'server' ? 5 : 6;
    for (let level = 1; level <= last; level += 1) {
      const count = level < 5 ? level : level === 5 ? 6 : 7;
      for (const [motif, minimum] of REQUIREMENTS.slice(0, count)) {
        const plannedItems = plan.matches[`historical-${level}`].motif === motif && profile === 'normal' ?
          Math.max(24, plan.matches[`historical-${level}`].items) : 24;
        const items = groups.get(`${profile}:${level}:${motif}`)?.items ?? [];
        const score = bootstrap(items.slice(0, plannedItems).map(({ candidate }) => candidate), `tactic:${profile}:${level}:${motif}`);
        results.push({ level, profile, motif, score, minimum, pass: items.length >= plannedItems && score.estimate >= minimum });
      }
    }
  }
  return results;
}

function candidateAssets(frozen) {
  return frozen.engines.filter((engine) => engine.source === 'candidate').map(({ identity }) =>
    identity.wasm ? [identity.wasm, identity.glue, identity.workerSha256] :
      [identity.checkpoint, ...identity.files.map(({ sha256 }) => sha256)]);
}

export function sizeExperiment(options, config, files, frozen) {
  const regular = schedule(config);
  const reads = new Map(regular.map((spec) => [spec.id, collect({
    dirs: options.pilot, spec, phase: 'pilot', config, configPath: options.config, files,
  })]));
  if ([...reads.values()].some((result) => !result.complete)) throw new Error('Pilot incomplete or contains invalid games');
  const accessException = mean([...reads.get('access-historical').scores.values()]) < 0.25;
  const specs = schedule(config, accessException);
  const required = specs.filter(({ gate }) => !['reference', 'replaced-by-accessibility'].includes(gate));
  const targetPerGate = 1 - 0.2 / required.length;
  const tactical = options['tactical-pilot'] && tacticalInput(options['tactical-pilot'], 'pilot', frozen);
  const partition = options.partition ?? 'heldout';
  if (!['heldout', 'reserve'].includes(partition)) throw new Error('Use heldout or reserve');
  if (partition === 'reserve') {
    const previous = readJson(options['previous-plan']);
    if (previous.partition !== 'heldout' ||
        json(candidateAssets(previous.frozen)) === json(candidateAssets(frozen)) ||
        !readFileSync(options.improvement, 'utf8').trim()) throw new Error('Reserve requires a changed candidate and a documented development improvement');
  }
  const ceiling = files.manifest.partitions[partition].count - 32;
  const matches = {};
  for (const spec of specs) {
    const regularResult = reads.get(spec.id);
    const strength = [...regularResult.scores.values()];
    const pairSeconds = mean(regularResult.pairMs) / 1000;
    const minimum = spec.gate === 'slow' ? 32 : 64;
    let n = minimum;
    let items = spec.gate === 'pedagogical' ? 24 : 0;
    const tacticPairs = spec.gate === 'pedagogical' ? pairedTactic(tactical, spec, 24) : [];
    const accessPairs = spec.gate === 'accessibility-gain' ? paired(regularResult.scores, reads.get('access-historical').scores) : [];
    let power = null;
    if (required.includes(spec)) {
      while (n <= ceiling) {
        power = simulatePower({ ...spec, strength, tactical: tacticPairs, accessPairs, n, items, trials: POWER_TRIALS });
        if (power.lowerPower >= targetPerGate) break;
        n += Math.max(16, 8 * Math.ceil(n / 64));
        if (items) items = Math.max(24, Math.ceil(24 * n / minimum));
      }
      if (n > ceiling) throw new Error(`${spec.id} cannot reach the power target in the committed opening pool`);
    }
    matches[spec.id] = {
      ...spec, n, items, power, pilotPairs: strength.length,
      pilotVariance: variance(strength),
      pilotTacticalVariance: tacticPairs.length ? variance(tacticPairs.map(([a, b]) => a - b)) : null,
      pilotAccessGainVariance: accessPairs.length ? variance(accessPairs.map(([a, b]) => a - b)) : null,
      pilotSecondsPerPair: pairSeconds, seconds: pairSeconds * n,
      pilotRaw: regularResult.raw,
    };
  }
  matches['access-historical'].n = matches['access-candidate'].n;
  matches['access-historical'].seconds = matches['access-historical'].n * matches['access-historical'].pilotSecondsPerPair;
  const normalSpan = Math.max(...Object.values(matches).filter(({ gate }) => gate !== 'slow').map(({ n }) => n));
  const slowSpan = Math.max(...Object.values(matches).filter(({ gate }) => gate === 'slow').map(({ n }) => n));
  if (normalSpan + slowSpan > files.manifest.partitions[partition].count) throw new Error('Insufficient disjoint committed normal and slow families');
  const estimatedHours = Object.values(matches).reduce((sum, match) => sum + match.seconds +
    (match.gate === 'slow' ? 0 : match.pilotSecondsPerPair), 0) / 3600;
  return {
    schema: 1, created: new Date().toISOString(), partition, frozen,
    openingCommitment: asInput(files.commitment), machine: machine(),
    accessException, requiredGates: required.length, targetPerGate,
    jointPowerLower: 1 - Object.values(matches).reduce((sum, match) => sum + (match.power ? 1 - match.power.lowerPower : 0), 0),
    normalSpan, slowSpan, estimatedHours, matches,
    tacticalPilot: options['tactical-pilot'] ? asInput(options['tactical-pilot']) : null,
    ...(partition === 'reserve' && { previousPlan: asInput(options['previous-plan']), improvement: asInput(options.improvement) }),
  };
}

export function validatePlan(plan, frozen, files, config) {
  const specs = schedule(config, plan.accessException);
  const required = specs.filter(({ gate }) => !['reference', 'replaced-by-accessibility'].includes(gate));
  const targetPerGate = 1 - 0.2 / required.length;
  const span = (slow) => Math.max(...specs.filter(({ gate }) => (gate === 'slow') === slow)
    .map(({ id }) => plan.matches?.[id]?.n ?? Infinity));
  const jointPower = 1 - required.reduce((sum, { id }) => sum + (1 - (plan.matches?.[id]?.power?.lowerPower ?? -1)), 0);
  if (plan.schema !== 1 || typeof plan.accessException !== 'boolean' || !['heldout', 'reserve'].includes(plan.partition) ||
      json(plan.frozen) !== json(frozen) || json(plan.openingCommitment) !== json(asInput(files.commitment)) ||
      json(plan.machine) !== json(machine()) || jointPower < 0.8 || !Number.isFinite(plan.jointPowerLower) || Math.abs(jointPower - plan.jointPowerLower) > 1e-12 ||
      plan.requiredGates !== required.length || plan.targetPerGate !== targetPerGate ||
      plan.normalSpan !== span(false) || plan.slowSpan !== span(true) ||
      plan.normalSpan + plan.slowSpan > files.manifest.partitions[plan.partition].count ||
      plan.matches['access-candidate']?.n !== plan.matches['access-historical']?.n ||
      !specs.every((spec) => {
        const match = plan.matches[spec.id];
        const inferential = required.includes(spec);
        return match?.gate === spec.gate && match.subject === spec.subject && match.opponent === spec.opponent &&
          match.motif === spec.motif && Number.isInteger(match.n) && match.n >= (spec.gate === 'slow' ? 32 : 64) &&
          (spec.gate !== 'pedagogical' || (Number.isInteger(match.items) && match.items >= 24)) &&
          (!inferential || (match.power?.lowerPower >= targetPerGate && match.power?.lowerPower <= 1));
      })) {
    throw new Error('Plan, runner, hardware, experiment routes or frozen inputs do not match');
  }
}

export function reportExperiment(options, config, files, plan, frozen) {
  const specs = schedule(config, plan.accessException);
  const planInput = asInput(options.plan);
  const reads = new Map(specs.map((spec) => [spec.id, collect({
    dirs: options.out, spec, phase: 'promotion', config, configPath: options.config, plan, planInput, files, allowMissing: true,
  })]));
  const review = options.transitions ? readJson(options.transitions) : {};
  const groups = options.tactics && tacticalInput(options.tactics, 'promotion', frozen);
  const worker = options['worker-normal'] && options['worker-slow'] ?
    workerEvidence(options['worker-normal'], options['worker-slow'], config) : null;
  const tactical = groups ? tacticalGates(groups, config, plan) : [];
  const matches = specs.map((spec) => {
    const result = reads.get(spec.id);
    if (result.missing) return { ...spec, pass: false, missing: result.missing };
    const { scores, pairMs, rows, ...record } = result;
    const score = bootstrap([...scores.values()], spec.id);
    let auxiliary = null;
    if (result.complete && spec.gate === 'pedagogical' && groups) {
      const pairs = pairedTactic(groups, spec, plan.matches[spec.id].items);
      auxiliary = bootstrap(pairs.map(([a, b]) => a - b), `${spec.id}:tactical-gain`);
    }
    const historicalAccess = reads.get('access-historical');
    if (result.complete && spec.gate === 'accessibility-gain' && historicalAccess.complete) {
      auxiliary = bootstrap(paired(scores, historicalAccess.scores).map(([a, b]) => a - b), 'accessibility-gain');
    }
    const diversityPass = spec.gate !== 'accessibility-gain' || (worker?.diversityGain >= 2 && worker.diversity >= 3);
    const reexamineJump = spec.id.startsWith('adjacent-') && score?.estimate > 0.85;
    const jumpReviewed = !reexamineJump || (review.configSha256 === frozen.config.sha256 &&
      typeof review.validated?.[spec.id] === 'string' && review.validated[spec.id].trim().length > 0);
    const latency = rows[0].engines.map(({ id, kind }) => {
      const samples = rows.slice(1).flatMap((game) => game.moves.filter((move) => move.engine === id).map((move) => move.elapsedMs));
      return { id, kind, n: samples.length, p95: percentile(samples, 0.95) };
    });
    return {
      ...spec, ...record, score, auxiliary, latency, reexamineJump, jumpReviewed,
      medianPairSeconds: percentile(pairMs, 0.5) / 1000,
      pass: result.complete && !!score && diversityPass && jumpReviewed && !!passGate(spec.gate, score, auxiliary),
    };
  });
  return {
    schema: 1, phase: 'promotion', frozen, plan: planInput, matches, tactical, worker,
    evidence: [options.tactics, options.transitions].filter(Boolean).map(asInput),
    arenaEligible: matches.every(({ pass }) => pass) && !!worker?.pass &&
      tactical.length > 0 && tactical.every(({ pass }) => pass),
  };
}
