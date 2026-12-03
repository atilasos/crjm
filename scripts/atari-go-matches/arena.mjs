import { parseArgs } from 'node:util';
import { basename } from 'node:path';
import { verifyCpuProfile } from './cpu-profile.mjs';
import { describeEngine } from './engines.mjs';
import {
  asInput, emptyOpening, freeze, headerFields, paths, readJson, reportExperiment, selection,
  sizeExperiment, validatePlan, writeNew,
} from './experiment.mjs';
import { readJournal, verifyGame } from './journal.mjs';
import { matchResults } from './stats.mjs';
import { schedule } from './matches.mjs';
import { commitOpenings, verifyPartitions } from './openings.mjs';
import { runMatch } from './play.mjs';
import { workerProbe } from './worker-probe.mjs';

const strings = ['config', 'commitment', 'sealed', 'public', 'phase', 'match', 'out', 'pilot', 'count',
  'plan', 'profile', 'partition', 'previous-plan', 'improvement', 'tactical-pilot', 'tactics',
  'worker-normal', 'worker-slow', 'transitions', 'journal'];
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: Object.fromEntries(strings.map((key) => [key, { type: 'string' }])),
});
const [command] = positionals;
if (positionals.length !== 1) throw new Error(`Usage: ${basename(process.argv[1])} <commit|verify-openings|run|replay|worker-probe|size|report>`);
function need(...names) {
  for (const name of names) if (!values[name]) throw new Error(`--${name} is required`);
}

if (command === 'commit') {
  need('public', 'sealed');
  console.log(commitOpenings(values.public, values.sealed));
} else if (command === 'verify-openings') {
  const files = paths(values);
  verifyPartitions(Object.keys(files.manifest.partitions).map((partition) => files.read(partition)));
  console.log('Verified all opening hashes, disjoint families, legal histories and three-ply minimax.');
} else if (command === 'run') {
  need('config', 'phase', 'match', 'out');
  const config = readJson(values.config);
  const phase = values.phase;
  if (!['smoke', 'development', 'pilot', 'promotion'].includes(phase)) throw new Error('Unknown phase');
  const files = paths(values);
  let plan;
  if (phase === 'promotion') {
    need('plan');
    plan = readJson(values.plan);
    validatePlan(plan, freeze(config, values.config), files, config);
  }
  if (phase === 'pilot') freeze(config, values.config);
  let specs = schedule(config, plan?.accessException).filter((spec) => {
    if (values.match === 'all') return spec.gate !== 'slow';
    if (values.match === 'slow') return spec.gate === 'slow';
    return spec.id === values.match;
  });
  if (!specs.length && ['smoke', 'development'].includes(phase)) {
    const [subject, opponent, ...rest] = values.match.split('-');
    if (!subject || !opponent || rest.length) throw new Error('Use a scheduled ID or an engine pair such as c1-h1');
    [subject, opponent].forEach((id) => describeEngine(id, config));
    specs = [{ id: values.match, subject, opponent, gate: 'triage' }];
  }
  if (!specs.length) throw new Error('No matching confrontation');
  const profile = values.profile ?? 'normal';
  if (!['normal', 'slow'].includes(profile) || specs.some((spec) => (spec.gate === 'slow') !== (profile === 'slow'))) {
    throw new Error('Slow matches require --profile slow under the recorded CPU control');
  }
  verifyCpuProfile(config, profile);
  if (values.count && ['pilot', 'promotion'].includes(phase)) throw new Error('Pilot and promotion counts are fixed by the procedure');
  const count = Number(values.count ?? (phase === 'smoke' ? 1 : 16));
  if (!Number.isInteger(count) || count < 1) throw new Error('Positive integer opening count required');
  for (const spec of specs) {
    const { partition, chosen } = selection(spec, phase, config, plan, files, count);
    await runMatch({
      spec, config, phase, openings: chosen, out: values.out,
      headerFields: headerFields(phase, files, partition, values.config, spec, config, plan ? asInput(values.plan) : null),
    });
  }
} else if (command === 'replay') {
  need('journal');
  const files = paths(values);
  const rows = readJournal(values.journal);
  const header = rows[0];
  const openings = files.read(header.partition);
  if (asInput(files.commitment).sha256 !== header.openingCommitment.sha256 ||
      files.manifest.partitions[header.partition].sha256 !== header.openingHash) {
    throw new Error('Journal opening commitment mismatch');
  }
  const byFamily = new Map([...openings.openings, emptyOpening()].map((opening) => [opening.family, opening]));
  const keys = new Set();
  for (const game of rows.slice(1)) {
    if (!header.families.includes(game.opening.family) || keys.has(game.key)) throw new Error(`Unexpected or repeated game ${game.key}`);
    verifyGame(header, game, byFamily.get(game.opening.family));
    keys.add(game.key);
  }
  const { scores, pairMs, ...result } = matchResults(rows);
  const complete = keys.size === header.families.length * 2;
  console.log(JSON.stringify({ complete, verifiedGames: keys.size, raw: asInput(values.journal),
    scores: Object.fromEntries(scores), pairMs, ...result }, null, 2));
  if (!complete || result.invalid.length) process.exitCode = 1;
} else if (command === 'worker-probe') {
  need('config', 'profile', 'out');
  const config = readJson(values.config);
  if (!['normal', 'slow'].includes(values.profile)) throw new Error('Expected normal or slow profile');
  if (values.phase && values.phase !== 'smoke') throw new Error('Worker probe phase must be smoke when supplied');
  verifyCpuProfile(config, values.profile);
  const result = await workerProbe(config, paths(values).read('validation'), values.profile, values.phase === 'smoke');
  writeNew(values.out, result);
} else if (command === 'size') {
  need('config', 'pilot', 'out');
  if (values.partition === 'reserve') need('previous-plan', 'improvement');
  const config = readJson(values.config);
  const files = paths(values);
  const plan = sizeExperiment(values, config, files, freeze(config, values.config));
  writeNew(values.out, plan);
  console.log(JSON.stringify({ plan: asInput(values.out), jointPowerLower: plan.jointPowerLower, estimatedHours: plan.estimatedHours }));
} else if (command === 'report') {
  need('config', 'out', 'plan');
  const config = readJson(values.config);
  const files = paths(values);
  const plan = readJson(values.plan);
  const frozen = freeze(config, values.config);
  validatePlan(plan, frozen, files, config);
  const result = reportExperiment(values, config, files, plan, frozen);
  console.log(JSON.stringify(result, null, 2));
  if (!result.arenaEligible) process.exitCode = 1;
} else {
  throw new Error(`Unknown command ${command}`);
}
