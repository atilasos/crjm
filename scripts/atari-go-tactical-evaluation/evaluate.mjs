import { closeSync, existsSync, fdatasyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync, writeSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { describeEngine } from '../atari-go-matches/engines.mjs';
import { asInput, freeze, machine, paths, readJson, runnerHash, tacticalInput, validatePlan } from '../atari-go-matches/experiment.mjs';
import { verifyCpuProfile } from '../atari-go-matches/cpu-profile.mjs';
import { readJournal } from '../atari-go-matches/journal.mjs';
import { schedule } from '../atari-go-matches/matches.mjs';
import { json, sha256 } from '../atari-go-matches/openings.mjs';
import { normalizedMotif, oracleInputs, progression, readCorpus, verifyPosition } from './corpus.mjs';
import { decide, fallbackDescriptor, validateDecision } from './decisions.mjs';

const minimumRate = (motif) => progression.indexOf(motif) < 3 ? 1 : 0.75;
const keyOf = (engine, id) => json([engine, id]);
const runner = () => ['evaluate.mjs', 'corpus.mjs', 'decisions.mjs', 'fallback-thread.mjs', 'prepare_corpus.py', 'evaluate.sh']
  .map((file) => asInput(fileURLToPath(new URL(file, import.meta.url))));

function pin(path, expected) {
  const bytes = readFileSync(path);
  const sha = sha256(bytes);
  if (expected !== undefined && expected !== sha) throw new Error(`SHA-256 mismatch at ${path}`);
  return { value: JSON.parse(bytes), input: { path: resolve(path), sha256: sha } };
}

function groupPlan(config, profile, phase, sizing, options) {
  const levels = phase === 'smoke' ? options.levels.split(',').map(Number) :
    Array.from({ length: profile === 'slow' && config.candidateN6 === 'server' ? 5 : 6 }, (_, index) => index + 1);
  if (new Set(levels).size !== levels.length || levels.some((level) => !Number.isInteger(level) || level < 1 || level > 6)) {
    throw new Error('Use unique levels from 1 to 6');
  }
  const size = phase === 'smoke' ? Number(options.count) : 24;
  if (phase === 'smoke' && (!Number.isInteger(size) || size < 1 || size > 4)) throw new Error('Smoke count must be between 1 and 4');
  const historyMatches = schedule(config);
  const required = [];
  for (const level of levels) {
    const historical = sizing?.matches[`historical-${level}`] ??
      historyMatches.find(({ id }) => id === `historical-${level}`);
    const included = progression.slice(0, [0, 1, 2, 3, 4, 6, 7][level]);
    const inherited = new Set(included);
    if (profile === 'normal' && historical.gate === 'pedagogical') {
      if (!progression.includes(historical.motif)) throw new Error(`No independent certificate for ${historical.motif}`);
      if (!included.includes(historical.motif)) included.push(historical.motif);
    }
    for (const motif of included) {
      const count = profile === 'normal' && historical.motif === motif ? Math.max(size, historical.items ?? 0) : size;
      required.push({
        level, motif, count, minimum: inherited.has(motif) ? minimumRate(motif) : null, candidate: `c${level}`, historical: `h${level}`,
        fallback: level <= 3 && progression.indexOf(motif) < level ? `ts${level}` : null,
      });
    }
  }
  return required;
}

function select(required, inputs, allowMissing) {
  const groups = [];
  for (const { count, ...group } of required) {
    const chosen = new Map();
    for (const item of inputs) {
      if (normalizedMotif(item.motif) !== group.motif || chosen.has(item.family)) continue;
      chosen.set(item.family, item.id);
      if (chosen.size === count) break;
    }
    if (!chosen.size && allowMissing) continue;
    if (chosen.size !== count) throw new Error(`${group.motif} needs ${count} independent families, found ${chosen.size}`);
    groups.push({ ...group, ids: [...chosen.values()] });
  }
  if (!groups.length) throw new Error('The corpus has no eligible items for the requested levels');
  return groups;
}

function work(header) {
  const descriptors = new Map(header.engines.map((engine) => [engine.id, engine]));
  const items = new Map(header.items.map((item) => [item.id, { ...item, state: verifyPosition(item) }]));
  const tasks = new Map();
  for (const group of header.groups) {
    for (const id of group.ids) {
      for (const engine of [group.candidate, group.historical, group.fallback].filter(Boolean)) {
        tasks.set(keyOf(engine, id), { descriptor: descriptors.get(engine), item: items.get(id) });
      }
    }
  }
  return tasks;
}

function readDecisions(rows, tasks) {
  const done = new Map();
  for (const row of rows) {
    const key = keyOf(row.engine, row.id);
    const task = tasks.get(key);
    if (!task || done.has(key)) throw new Error(`Unexpected or repeated decision ${key}`);
    validateDecision(task.descriptor, task.item, row);
    done.set(key, row);
  }
  return done;
}

function summarize(header, done, raw) {
  const { phase, profile, config, groups, commitment, corpus, plan, frozen, certificateReport, certifier, evaluator, hardware, refereeSha256, simulated } = header;
  const items = new Map(header.items.map((item) => [item.id, item]));
  const itemDecision = (engine, id) => done.get(keyOf(engine, id));
  const competency = [];
  const normalized = groups.map(({ level, motif, ids, minimum, candidate, historical, fallback }) => {
    const paired = [];
    const fallbackScores = [];
    for (const id of ids) {
      const c = itemDecision(candidate, id);
      const h = itemDecision(historical, id);
      const f = itemDecision(fallback, id);
      const { family, itemSha256 } = items.get(id);
      const invalid = c?.invalid ?? h?.invalid ?? f?.invalid;
      if (c && (h || invalid)) paired.push({
        family, id, itemSha256, candidate: c.passed, historical: h?.passed ?? 0,
        ...(invalid && { invalid }),
      });
      if (f) fallbackScores.push({ family, id, passed: f.passed, ...(f.invalid && { invalid: f.invalid }) });
    }
    if (fallback) competency.push({
      profile, level, motif, credited: false, items: fallbackScores,
      pass: fallbackScores.length === ids.length && fallbackScores.every(({ passed, invalid }) => passed && !invalid),
    });
    const correct = paired.filter((item) => item.candidate === 1).length;
    return {
      level, profile, motif, items: paired, planned: ids.length, minimum,
      pass: minimum === null ? null :
        paired.length === ids.length && paired.every((item) => !item.invalid) && correct / ids.length >= minimum,
    };
  });
  const invalidDecisions = [...done.values()].filter((row) => row.invalid);
  return {
    schema: 1, phase, profile, configSha256: config.sha256, config, frozen, plan, evaluator, hardware, refereeSha256, simulated,
    corpus, commitment, certificateReport, certifier, raw,
    complete: normalized.every((group) => group.items.length === group.planned) &&
      competency.every((group) => group.items.length === normalized.find(({ level, motif }) => level === group.level && motif === group.motif).planned),
    valid: invalidDecisions.length === 0,
    groups: normalized, fallback: competency,
  };
}

function writeReport(path, data) {
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(data, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  renameSync(temporary, path);
}

export async function run(options, decideMove = decide) {
  const { phase, profile } = options;
  const simulated = decideMove !== decide;
  if (simulated && phase !== 'smoke') throw new Error('Simulated decisions require smoke phase');
  const smokeSplit = options.split ?? 'development';
  if (!['smoke', 'pilot', 'promotion'].includes(phase) || !['normal', 'slow'].includes(profile) ||
      !options.config || !options.corpus || !options.commitment || !options.out ||
      (phase === 'smoke' && (!options.levels || !['development', 'validation'].includes(smokeSplit))) ||
      (phase !== 'smoke' && (options.count || options.levels || options.split || !options['commitment-sha256']))) {
    throw new Error('Run requires --phase, --profile, --config, --corpus, --commitment and --out. Declare --levels for smoke and pin --commitment-sha256 for pilot or promotion.');
  }
  const { value: config, input: configInput } = pin(options.config);
  verifyCpuProfile(config, profile);
  const frozen = phase === 'smoke' ? null : freeze(config, options.config);
  if (frozen && frozen.config.sha256 !== configInput.sha256) throw new Error('Config changed while freezing engine identities');

  let plan = null;
  let planInput = null;
  if (phase === 'promotion') {
    if (!options.plan || !options['plan-sha256']) throw new Error('Promotion requires --plan and the preregistered --plan-sha256 before opening the corpus');
    ({ value: plan, input: planInput } = pin(options.plan, options['plan-sha256']));
    validatePlan(plan, frozen, paths({ commitment: options['opening-commitment'] }), config);
  }
  const split = phase === 'promotion' ? (plan.partition === 'heldout' ? 'test' : 'reserve') :
    phase === 'pilot' || smokeSplit === 'validation' ? 'pilot' : 'dev';
  const required = groupPlan(config, profile, phase, plan, { ...options, count: options.count ?? '1' });
  const { value: commitment, input: commitmentInput } = pin(options.commitment, options['commitment-sha256']);
  const committedCounts = commitment.countsPerMotif ??
    Object.fromEntries(Object.entries(commitment.counts ?? {}).map(([motif, count]) => [motif, count.items]));
  for (const { motif, count } of required) {
    const available = Object.entries(committedCounts).find(([name]) => normalizedMotif(name) === motif)?.[1];
    if (phase !== 'smoke' && !(Number.isSafeInteger(available) && available >= count)) {
      throw new Error(`The ${split} commitment has ${available ?? 0} families for ${motif}. The plan requires ${count}.`);
    }
  }
  let pilotSha256;
  if (plan?.tacticalPilot) {
    const { value: pilot } = pin(plan.tacticalPilot.path, plan.tacticalPilot.sha256);
    if (pilot.phase !== 'pilot' || pilot.configSha256 !== configInput.sha256 || !pilot.commitment?.sha256) {
      throw new Error('Tactical pilot differs from the frozen sizing inputs');
    }
    pilotSha256 = pilot.commitment.sha256;
  }
  const jobs = Number(options['verify-jobs'] ?? '1');
  if (!Number.isSafeInteger(jobs) || jobs < 1) throw new Error('--verify-jobs must be a positive integer');
  const certifier = oracleInputs();
  let selectedGroups;
  const { inputs, corpus, certificateReport } = readCorpus({
    path: resolve(options.corpus), split, commitment: commitmentInput, manifest: commitment,
    prior: options.prior ?? [], requirePrior: phase !== 'smoke', pilotSha256, jobs,
    selectIds: phase === 'smoke' ? (items) => {
      selectedGroups = select(required, items, true);
      return new Set(selectedGroups.flatMap(({ ids }) => ids));
    } : undefined,
  });
  if (json(certifier) !== json(oracleInputs())) throw new Error('Certificate verifier changed during verification');
  const groups = selectedGroups ?? select(required, inputs, false);
  const selectedIds = new Set(groups.flatMap(({ ids }) => ids));
  const items = inputs.filter(({ id }) => selectedIds.has(id)).map(({ state, ...item }) => item);
  const engines = [...new Set(groups.flatMap(({ candidate, historical, fallback }) => [candidate, historical, fallback]).filter(Boolean))]
    .map((id) => id.startsWith('ts') ? fallbackDescriptor(Number(id.slice(2)), config) : describeEngine(id, config));
  if (frozen && engines.some((engine) => engine.kind !== 'fallback' &&
      json(engine) !== json(frozen.engines.find(({ id }) => id === engine.id)))) throw new Error('Engine changed while verifying corpus');

  const header = {
    type: 'header', schema: 1, phase, partition: split, profile, simulated, config: configInput, frozen, plan: planInput,
    hardware: machine(), evaluator: runner(), refereeSha256: runnerHash(), certifier, commitment: commitmentInput, corpus, certificateReport,
    cpuControl: {
      allowedCpus: readFileSync('/proc/self/status', 'utf8').match(/^Cpus_allowed_list:\s*(.*)$/m)?.[1],
      processQuotaPercent: profile === 'slow' ? config.slowProfile.maxPercent : null,
      record: profile === 'slow' ? asInput(config.slowProfile.record) : null,
    },
    groups, items, engines,
  };
  mkdirSync(options.out, { recursive: true, mode: 0o700 });
  const rawPath = resolve(options.out, `${profile}.jsonl`);
  const reportPath = join(options.out, `${profile}.json`);
  const previous = existsSync(rawPath) ? readJournal(rawPath, { recover: true }) : [];
  if (previous.length && json(previous[0]) !== json(header)) throw new Error(`Frozen input changed for ${rawPath}`);
  const tasks = work(header);
  const done = readDecisions(previous.slice(1), tasks);
  const fd = openSync(rawPath, 'a', 0o600);
  const opened = new Map();
  function append(row) {
    const line = Buffer.from(json(row) + '\n');
    let offset = 0;
    while (offset < line.length) offset += writeSync(fd, line, offset);
    fdatasyncSync(fd);
  }

  try {
    if (!previous.length) append(header);
    if (![...done.values()].some((row) => row.invalid)) {
      for (const [key, { descriptor, item }] of tasks) {
        if (done.has(key)) continue;
        const row = await decideMove(descriptor, item, opened.get(descriptor.id), (engine) => opened.set(descriptor.id, engine));
        validateDecision(descriptor, item, row);
        append(row);
        done.set(key, row);
        if (row.invalid) {
          console.error(`${row.engine} item ${row.id}: ${json(row.invalid)}`);
          break;
        }
      }
    }
  } finally {
    closeSync(fd);
    await Promise.all([...opened.values()].map((engine) => engine.close?.()));
  }
  const report = summarize(header, done, asInput(rawPath));
  writeReport(reportPath, report);
  console.error(`${profile}: ${done.size}/${tasks.size} decisions, valid=${report.valid}, complete=${report.complete}`);
  if (!report.complete || !report.valid || (phase === 'promotion' && report.groups.some(({ pass }) => pass === false))) process.exitCode = 1;
}

export function merge(options) {
  if (!options.normal || !options.slow || !options.out) throw new Error('Merge requires --normal, --slow and --out');
  const reports = ['normal', 'slow'].map((profile) => {
    const report = readJson(options[profile]);
    const raw = asInput(report.raw.path);
    if (raw.sha256 !== report.raw.sha256) throw new Error(`Trace changed at ${raw.path}`);
    const [header, ...rows] = readJournal(raw.path);
    const verified = summarize(header, readDecisions(rows, work(header)), raw);
    if (json(verified) !== json(report) || profile !== report.profile || !report.valid || !report.complete) {
      throw new Error(`Invalid or incomplete ${profile} tactical trace`);
    }
    return report;
  });
  const [normal, slow] = reports;
  for (const field of ['phase', 'config', 'frozen', 'plan', 'commitment', 'corpus', 'certifier', 'evaluator', 'hardware', 'refereeSha256', 'simulated']) {
    if (json(normal[field]) !== json(slow[field])) throw new Error(`Profiles disagree on ${field}`);
  }
  const result = {
    schema: 1, phase: normal.phase, configSha256: normal.configSha256, simulated: normal.simulated,
    commitment: normal.commitment, corpus: normal.corpus, plan: normal.plan,
    raw: reports.map(({ profile, raw }) => ({ profile, ...raw })),
    groups: reports.flatMap(({ groups }) => groups), fallback: reports.flatMap(({ fallback }) => fallback),
  };
  writeReport(options.out, result);
  tacticalInput(options.out, normal.phase, { config: normal.config });
  if (normal.phase === 'promotion' && result.groups.some(({ pass }) => pass === false)) process.exitCode = 1;
}

async function cli() {
  const [command, ...args] = process.argv.slice(2);
  const { values } = parseArgs({
    args, options: { ...Object.fromEntries([
      'phase', 'profile', 'split', 'config', 'corpus', 'commitment', 'out', 'levels', 'count', 'plan',
      'plan-sha256', 'commitment-sha256', 'verify-jobs', 'opening-commitment', 'normal', 'slow',
    ].map((name) => [name, { type: 'string' }])), prior: { type: 'string', multiple: true } },
  });
  if (command === 'run') await run(values);
  else if (command === 'merge') merge(values);
  else throw new Error('Use evaluate.sh run or evaluate.sh merge');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await cli();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
