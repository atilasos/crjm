import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { describeEngine } from '../atari-go-matches/engines.mjs';
import { asInput, freeze, headerFields, machine, paths, readJson, tacticalInput } from '../atari-go-matches/experiment.mjs';
import { readJournal, verifyGame } from '../atari-go-matches/journal.mjs';
import { schedule } from '../atari-go-matches/matches.mjs';
import { runMatch } from '../atari-go-matches/play.mjs';
import { RULES } from '../atari-go-matches/referee.mjs';
import { bootstrap, matchResults, mean, paired, simulatePower, variance } from '../atari-go-matches/stats.mjs';
import { checkCpu } from './preflight.mjs';

export const V7_PILOT = fileURLToPath(import.meta.url);
const protocolPath = fileURLToPath(new URL('./v7-pilot.json', import.meta.url));
const entryMatches = new Set(['access-candidate', 'access-historical', 'historical-1']);
const powerTrials = 600;

export function v7Inputs() {
  return { protocol: asInput(protocolPath), runner: asInput(V7_PILOT) };
}

export function assertV7Inputs(frozen, configPath) {
  const current = v7Inputs();
  assert.deepEqual(frozen.protocol, current.protocol, 'V7 pilot protocol changed');
  if (frozen.runner.sha256 === current.runner.sha256) {
    assert.deepEqual(frozen.runner, current.runner, 'V7 pilot runner changed');
    return;
  }
  const operations = join(dirname(configPath), 'operations');
  const receipt = readJson(join(operations, 'v7-pilot-replay-correction.json'));
  assert.deepEqual(receipt, {
    frozen: frozen.runner, current: current.runner,
    archived: asInput(join(operations, 'v7-pilot-original.mjs')),
  }, 'V7 replay correction provenance differs');
  assert.equal(receipt.archived.sha256, frozen.runner.sha256, 'Original V7 runner archive differs');
  assert.equal(frozen.runner.path, current.runner.path, 'V7 pilot runner path changed');
}

export function v7Cohort(spec, protocol = readJson(protocolPath)) {
  if (entryMatches.has(spec.id)) return protocol.entry;
  return spec.gate === 'slow' ? protocol.slow : protocol.normal;
}

export function v7Validation(document, sha256) {
  const protocol = readJson(protocolPath);
  assert.equal(sha256, protocol.source, 'V7 requires the original public validation digest');
  const { entry, normal, slow } = protocol;
  assert.ok(entry.start >= 96 && entry.start + entry.pairs <= normal.start &&
    normal.start + normal.pairs <= slow.start && slow.start + slow.pairs === document.openings.length,
  'V7 validation cohorts must be fresh, disjoint and complete');
  return { ...document, openings: document.openings.slice(entry.start) };
}

function selected(spec, files) {
  const protocol = readJson(protocolPath);
  const { start, pairs } = v7Cohort(spec, protocol);
  const { openings } = files.read('validation');
  const offset = start - protocol.entry.start;
  assert.equal(openings.length, protocol.slow.start + protocol.slow.pairs - protocol.entry.start,
    'V7 requires the pinned validation tail');
  const chosen = openings.slice(offset, offset + pairs);
  assert.equal(chosen.length, pairs, 'V7 validation cohort is incomplete');
  return chosen;
}

function collect(ctx, spec, files) {
  const openings = selected(spec, files);
  const path = join(ctx.study, 'pilot', `${spec.id}.jsonl`);
  const rows = readJournal(path);
  const expected = {
    type: 'header', schema: 1, rulesVersion: RULES,
    ...headerFields('pilot', files, 'validation', ctx.configPath, spec, ctx.config),
    phase: 'pilot', match: spec,
    engines: [spec.subject, spec.opponent].map(id => describeEngine(id, ctx.config)),
    families: openings.map(({ family }) => family),
  };
  assert.deepEqual(rows[0], JSON.parse(JSON.stringify(expected)), `V7 pilot journal provenance differs for ${spec.id}`);
  const byFamily = new Map(openings.map(opening => [opening.family, opening]));
  const games = new Set();
  for (const game of rows.slice(1)) {
    const opening = byFamily.get(game.opening?.family);
    assert.ok(opening && !games.has(game.key), `Unexpected or repeated game for ${spec.id}`);
    verifyGame(expected, game, opening);
    games.add(game.key);
  }
  const result = matchResults(rows);
  assert.ok(games.size === 2 * openings.length && result.invalid.length === 0 && result.scores.size === openings.length,
    `V7 pilot journal incomplete or invalid for ${spec.id}`);
  return { ...result, raw: asInput(path) };
}

export function v7Screen(ctx, files) {
  const protocol = readJson(protocolPath);
  const matches = Object.entries(protocol.screen).map(([id, minimum]) => {
    const spec = schedule(ctx.config).find(match => match.id === id);
    const read = collect(ctx, spec, files);
    const score = bootstrap([...read.scores.values()], id);
    return { id, minimum, score, pass: score.estimate >= minimum, raw: read.raw };
  });
  return { schema: 1, protocol: ctx.config.pilotV7.protocol, config: ctx.frozen.config, replayRunner: asInput(V7_PILOT),
    validation: asInput(files.commitment), matches, pass: matches.every(({ pass }) => pass) };
}

export function sizeV7Matches(config, reads, available) {
  const accessException = mean([...reads.get('access-historical').scores.values()]) < 0.25;
  const specs = schedule(config, accessException);
  assert.ok(specs.every(({ gate }) => gate !== 'pedagogical'), 'This protocol retains historical route A');
  const required = specs.filter(({ gate }) => !['reference', 'replaced-by-accessibility'].includes(gate));
  const targetPerGate = 1 - 0.2 / required.length;
  const ceiling = available - 32;
  const matches = {};
  for (const spec of specs) {
    const result = reads.get(spec.id);
    const { pairs } = v7Cohort(spec);
    assert.ok(result?.scores.size === pairs && result.pairMs.length === pairs, `Pilot pair count differs for ${spec.id}`);
  }
  for (const spec of specs) {
    const result = reads.get(spec.id);
    const strength = [...result.scores.values()];
    const pilotSecondsPerPair = mean(result.pairMs) / 1000;
    const accessPairs = spec.gate === 'accessibility-gain' ? paired(result.scores, reads.get('access-historical').scores) : [];
    let n = spec.gate === 'slow' ? 32 : 64;
    let power = null;
    if (required.includes(spec)) {
      while (n <= ceiling) {
        power = simulatePower({ ...spec, strength, accessPairs, n, trials: powerTrials });
        if (power.lowerPower >= targetPerGate) break;
        n += Math.max(16, 8 * Math.ceil(n / 64));
      }
      assert.ok(n <= ceiling, `${spec.id} cannot reach the power target in the committed reserve`);
    }
    matches[spec.id] = { ...spec, n, items: 0, power, pilotPairs: strength.length, pilotVariance: variance(strength),
      pilotTacticalVariance: null, pilotAccessGainVariance: accessPairs.length ? variance(accessPairs.map(([a, b]) => a - b)) : null,
      pilotSecondsPerPair, seconds: pilotSecondsPerPair * n, pilotRaw: result.raw };
  }
  const reference = matches['access-historical'];
  reference.n = matches['access-candidate'].n;
  reference.seconds = reference.n * reference.pilotSecondsPerPair;
  const values = Object.values(matches);
  const normalSpan = Math.max(...values.filter(({ gate }) => gate !== 'slow').map(({ n }) => n));
  const slowSpan = Math.max(...values.filter(({ gate }) => gate === 'slow').map(({ n }) => n));
  assert.ok(normalSpan + slowSpan <= available, 'Insufficient disjoint committed normal and slow reserve families');
  return { accessException, requiredGates: required.length, targetPerGate, normalSpan, slowSpan, matches,
    jointPowerLower: 1 - values.reduce((sum, match) => sum + (match.power ? 1 - match.power.lowerPower : 0), 0),
    estimatedHours: values.reduce((sum, match) => sum + match.seconds + (match.gate === 'slow' ? 0 : match.pilotSecondsPerPair), 0) / 3600,
  };
}

export function sizeV7(ctx, files, options) {
  const screen = v7Screen(ctx, files);
  const screenPath = join(ctx.study, 'n1-pilot-screen.json');
  assert.deepEqual(readJson(screenPath), screen, 'Sizing must use the same N1 observations as screening');
  assert.ok(screen.pass, 'The V7 public N1 screen failed');
  const previous = readJson(options['previous-plan']);
  assert.ok(previous.partition === 'heldout' && previous.frozen.revision !== ctx.frozen.revision &&
    readFileSync(options.improvement, 'utf8').trim(), 'Reserve requires a new candidate and a documented improvement');
  tacticalInput(options['tactical-pilot'], 'pilot', ctx.frozen);
  const reads = new Map(schedule(ctx.config).map(spec => [spec.id, collect(ctx, spec, files)]));
  for (const { id, raw } of screen.matches) assert.deepEqual(reads.get(id).raw, raw, 'Pilot observations changed during sizing');
  return { schema: 1, created: new Date().toISOString(), partition: 'reserve', frozen: ctx.frozen,
    openingCommitment: asInput(files.commitment), machine: machine(), ...sizeV7Matches(ctx.config, reads, files.manifest.partitions.reserve.count),
    tacticalPilot: asInput(options['tactical-pilot']), previousPlan: asInput(options['previous-plan']), improvement: asInput(options.improvement),
    pilotScreen: asInput(screenPath),
  };
}

async function run() {
  const { values } = parseArgs({ options: Object.fromEntries(['config', 'commitment', 'match', 'profile', 'out']
    .map(key => [key, { type: 'string' }])) });
  const { config: configPath, commitment, match, profile, out } = values;
  assert.ok(configPath && commitment && match && ['normal', 'slow'].includes(profile) && out, 'V7 pilot arguments are incomplete');
  const config = readJson(configPath);
  assertV7Inputs(config.pilotV7, configPath);
  assert.deepEqual(config.pilotCommitment, asInput(commitment), 'V7 pilot commitment changed');
  freeze(config, configPath);
  const spec = schedule(config).find(row => row.id === match);
  assert.ok(spec && (spec.gate === 'slow') === (profile === 'slow'), 'Wrong V7 match or profile');
  checkCpu(config, profile);
  const files = paths({ commitment });
  await runMatch({ spec, config, phase: 'pilot', openings: selected(spec, files), out,
    headerFields: headerFields('pilot', files, 'validation', configPath, spec, config, null) });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run();
