import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, fsyncSync, linkSync, lstatSync, mkdirSync, mkdtempSync,
  openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { asInput, freeze, paths, readJson, validatePlan } from '../atari-go-matches/experiment.mjs';
import { schedule } from '../atari-go-matches/matches.mjs';
import { fileHash, verifyPartitions } from '../atari-go-matches/openings.mjs';
import { wasmIdentity } from '../atari-go-matches/engines.mjs';
import { workerEvidence } from '../atari-go-matches/worker-probe.mjs';
import { progression } from '../atari-go-tactical-evaluation/corpus.mjs';
import { r1Runner } from '../atari-go-tactical-evaluation/evaluate-r1.mjs';
import { atariChoiceQualification } from '../atari-go-tactical-evaluation/atari-choice.mjs';
import { fallbackVerdict, r2Runner } from '../atari-go-tactical-evaluation/fallback-r2.mjs';
import { PROTOCOL, SOURCE as BOUNDED, validatePair, workload } from './bounded-work.mjs';
import { V7_PILOT, assertV7Inputs, sizeV7, v7Inputs, v7Screen, v7Validation } from './v7-pilot.mjs';
import { ASSET_REVISION, CPU, DATA, HISTORICAL_CHECKPOINT, SLOW_PERCENT, assets, assertPrivate, certificateCpus, checkCpu,
  cpuCommands, cpuRecord, serverConfig, serverManifest } from './preflight.mjs';

const SELF = fileURLToPath(import.meta.url);
const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const ARENA = join(ROOT, 'scripts/atari-go-matches/arena.mjs');
const TACTICS_DIR = join(ROOT, 'scripts/atari-go-tactical-evaluation');
const TACTICS = join(TACTICS_DIR, 'evaluate.mjs');
const TACTICS_R1 = join(TACTICS_DIR, 'evaluate-r1.mjs');
const CORPUS = join(ROOT, 'artifacts/atari-go-2027/corpus');
const CORPUS_MANIFEST = join(CORPUS, 'TACTICS-MANIFEST.json');
const OPENINGS = join(ROOT, 'artifacts/atari-go-2027/arena/openings-commitment.json');
const CERTIFIER = join(ROOT, 'scripts/atari-go-certificates/verify_certs.py');
const VERIFIER_BIN = join(dirname(SELF), 'verifier-bin');
// Keep this path in sync with scripts/benchmark-gate.ts.
const LOCK = `/tmp/crjm-benchmark-${process.getuid?.() ?? 'user'}.lock`;
const P = process.execPath;

function print(value) {
  console.log(JSON.stringify(value, null, 2));
}

function need(value, name) {
  assert.ok(value, `--${name} is required`);
  return value;
}

function sha(value, name) {
  assert.match(need(value, name), /^[a-f0-9]{64}$/, `--${name} expects a SHA-256 digest`);
  return value;
}

function safeWrite(path, value, immutable = false) {
  const data = typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n';
  if (immutable && existsSync(path)) {
    assert.equal(readFileSync(path, 'utf8'), data, `Frozen input already differs at ${path}`);
    return;
  }
  const dir = dirname(path);
  const scratch = mkdtempSync(join(dir, '.write-'));
  const temp = join(scratch, 'value');
  try {
    const fd = openSync(temp, 'wx', immutable ? 0o400 : 0o600);
    try {
      writeFileSync(fd, data);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    if (immutable) {
      try { linkSync(temp, path); }
      catch (error) {
        if (error.code !== 'EEXIST') throw error;
        assert.equal(readFileSync(path, 'utf8'), data, `Frozen input already differs at ${path}`);
      }
    } else {
      renameSync(temp, path);
    }
    const parent = openSync(dir, 'r');
    try { fsyncSync(parent); } finally { closeSync(parent); }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function invoke(argv, { capture = false, accept = [0], env = process.env } = {}) {
  const [command, ...args] = argv;
  const result = spawnSync(command, args, { cwd: ROOT, encoding: 'utf8', env,
    stdio: capture ? ['inherit', 'pipe', 'inherit'] : 'inherit', maxBuffer: 8 * 1024 * 1024 });
  if (result.error) throw result.error;
  assert.ok(accept.includes(result.status), `${command} stopped with ${result.signal ?? result.status}`);
  return capture ? { status: result.status, result: JSON.parse(result.stdout) } : result.status;
}

function readRoutes(path) {
  const routes = path ? readJson(path) : {};
  for (const [level, config] of Object.entries(routes)) {
    assert.match(level, /^[1-6]$/, 'Historical route levels are 1 to 6');
    assert.ok(config.route === 'superiority' || (config.route === 'pedagogical' && progression.includes(config.motif)),
      `N${level} must declare superiority or a certified pedagogical motif`);
  }
  return routes;
}

async function verifyServices(manifests, names) {
  for (const name of names) {
    const expected = manifests[name];
    assert.ok(expected, `Missing ${name} inference manifest`);
    assert.deepEqual(await serverManifest(expected), expected, `Live ${name} service differs from its reviewed manifest`);
  }
}

function pinnedInput(path, digest, name) {
  const input = asInput(need(path, name));
  assert.equal(input.sha256, sha(digest, `${name}-sha256`), `Reviewed ${name} SHA-256 differs`);
  return input;
}

function reservePreflight(dataRoot, options, declared) {
  if (!options['candidate-release']) {
    assert.ok(!options['candidate-release-sha256'] && !options.equivalence && !options['equivalence-sha256'] &&
      !options['previous-plan'] && !options['previous-plan-sha256'], 'Supply the candidate release for reserve preparation');
    return null;
  }
  const release = pinnedInput(options['candidate-release'], options['candidate-release-sha256'], 'candidate-release');
  const selected = assets(dataRoot, readJson(release.path));
  assert.notEqual(selected.revision, ASSET_REVISION, 'Use the standard preparation for V5');
  const previous = pinnedInput(options['previous-plan'], options['previous-plan-sha256'], 'previous-plan');
  assert.deepEqual(readJson(join(dataRoot, 'partition-use/heldout.json')), previous, 'Reserve requires the previously evaluated held-out plan');
  const prior = readJson(previous.path);
  assert.equal(prior.partition, 'heldout', 'Reserve requires a held-out predecessor');
  assert.equal(prior.frozen.revision, ASSET_REVISION, 'This reserve preparation expects the frozen V5 predecessor');
  assert.deepEqual(prior.openingCommitment, asInput(OPENINGS), 'Prior opening commitment differs');
  assert.deepEqual(asInput(prior.frozen.config.path), prior.frozen.config, 'Prior study config changed');
  const priorConfig = readJson(prior.frozen.config.path);
  assert.ok(priorConfig.candidateN6 === 'server' && declared.candidate, 'This N1-only reserve preparation keeps the remote N6');
  for (const [role, manifest] of Object.entries(declared)) {
    const [path] = priorConfig[`${role}Server`].files;
    const engine = prior.frozen.engines.find(({ id }) => id === (role === 'candidate' ? 'c6' : 'h6'));
    assert.deepEqual(asInput(path), engine.identity.files[0], `Prior ${role} N6 identity changed`);
    assert.deepEqual(manifest, readJson(path), `The ${role} N6 service differs from the held-out study`);
  }
  const equivalence = pinnedInput(options.equivalence, options['equivalence-sha256'], 'equivalence');
  const proof = readJson(equivalence.path);
  assert.ok(proof.schema === 1 && proof.pass === true &&
    proof.method === 'deterministic-clock-public-position-sample' && proof.positions === 14,
  'An exact sampled N2–N5 worker comparison is required');
  assert.deepEqual(proof.release, release, 'Equivalence compared a different release manifest');
  assert.deepEqual(proof.openings, asInput(OPENINGS), 'Equivalence compared different public openings');
  for (const [route, levels] of Object.entries({ arena: [2, 3, 4, 5], worker: [2, 3, 4, 5], fallback: [2, 3] })) {
    const observed = proof.comparisons?.[route];
    assert.deepEqual(observed?.levels, levels, `Equivalence did not cover the expected ${route} levels`);
    assert.equal(observed.decisions, levels.length * proof.positions, `Equivalence did not cover every ${route} decision`);
    assert.match(observed.sha256, /^[a-f0-9]{64}$/, 'Missing equivalence signature digest');
  }
  const priorWasm = prior.frozen.engines.find(({ id }) => id === 'c1').identity;
  assert.deepEqual(wasmIdentity(priorConfig.candidatePkg, priorConfig.candidateWorker), priorWasm, 'Prior candidate bundle changed');
  assert.deepEqual(proof.old, priorWasm, 'Equivalence compared a different prior bundle');
  assert.deepEqual(proof.candidate, wasmIdentity(selected.candidatePkg, selected.candidateWorker), 'Equivalence compared a different candidate');
  return { release, previous, equivalence, selected, priorConfig };
}

export function reserveOpenings(study, v7 = false) {
  const original = paths({ commitment: OPENINGS });
  const development = original.read('development');
  const validation = original.read('validation');
  // The held-out pilot used validation indices 0–23 and 24–47. The worker
  // probe also stayed within those indices.
  const fresh = v7 ? v7Validation(validation, original.manifest.partitions.validation.sha256) :
    { ...validation, openings: validation.openings.slice(48) };
  assert.ok(fresh.openings.length >= 48, 'Need fresh normal and slow public pilot cohorts');
  verifyPartitions([development, validation]);
  const directory = join(study, 'openings');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  safeWrite(join(directory, 'development.json'), readFileSync(join(original.publicDir, 'development.json'), 'utf8'), true);
  const validationPath = join(directory, 'validation.json');
  safeWrite(validationPath, fresh, true);
  const path = join(directory, 'openings-commitment.json');
  safeWrite(path, { ...original.manifest, partitions: { ...original.manifest.partitions,
    validation: { ...original.manifest.partitions.validation, sha256: fileHash(validationPath), count: fresh.openings.length },
  } }, true);
  return asInput(path);
}

function certificateReplay(text, services) {
  if (!text) return null;
  const cpus = certificateCpus(text, services);
  const python = spawnSync('which', ['python3'], { encoding: 'utf8' });
  assert.equal(python.status, 0, 'Cannot locate the Python certificate verifier interpreter');
  return { cpus, python: asInput(realpathSync(python.stdout.trim())), launcher: asInput(join(VERIFIER_BIN, 'python3')) };
}

async function prepare(study, options) {
  const dataRoot = realpathSync(resolve(options.assets ?? DATA));
  const declared = { historical: readJson(need(options['historical-manifest'], 'historical-manifest')) };
  const server = Boolean(options['candidate-manifest']);
  const local = Number(options['local-n6-level']);
  assert.ok(server ? options['local-n6-level'] === undefined : local === 6,
    'Select exactly one N6 backend with --candidate-manifest or --local-n6-level 6');
  if (server) declared.candidate = readJson(options['candidate-manifest']);
  await verifyServices(declared, Object.keys(declared));
  if (server) assert.equal(declared.candidate.gpu, declared.historical.gpu, 'Use the same GPU for both N6 services');
  if (options['preserve-historical-network']) {
    assert.ok(server && declared.candidate.checkpointSha256 === HISTORICAL_CHECKPOINT, 'The preserved network requires the original checkpoint');
  }
  const historical = readRoutes(options.routes);
  const reserve = reservePreflight(dataRoot, options, declared);
  const v7 = options['pilot-protocol-sha256'] && v7Inputs();
  if (v7) {
    assert.ok(reserve, 'The V7 pilot requires a separately pinned reserve study');
    assert.equal(v7.protocol.sha256, sha(options['pilot-protocol-sha256'], 'pilot-protocol-sha256'),
      'V7 pilot preregistration SHA-256 differs');
    const v6 = join(dataRoot, 'study-v6', 'config.json');
    if (existsSync(v6)) assert.notEqual(reserve.selected.revision, readJson(v6).revision, 'V7 requires a new candidate revision');
  }
  if (reserve) {
    assert.notEqual(study, dirname(reserve.previous.path), 'Use a separate study directory for the reserve');
    assert.deepEqual(historical, reserve.priorConfig.historical, 'An N1-only reserve cannot reselect historical comparison routes');
    assert.equal(Boolean(options['preserve-historical-network']), reserve.priorConfig.preserveHistoricalNetwork);
  }
  const verifier = certificateReplay(options['certificate-cpus'], Object.values(declared));
  assert.ok(!options['preserve-historical-network'] || !historical[6], 'Omit the N6 route when preserving the historical network');
  const profile = cpuRecord();
  const configPath = join(study, 'config.json');
  const config = {
    ...(reserve?.selected ?? assets(dataRoot)), candidateN6: server ? 'server' : 'local', historical,
    ...(server ? {} : { candidateLocalN6Level: local }),
    preserveHistoricalNetwork: Boolean(options['preserve-historical-network']),
    slowProfile: { record: join(study, 'cpu.json'), maxPercent: SLOW_PERCENT },
    ...Object.fromEntries(Object.entries(declared).map(([role, manifest]) => [`${role}Server`,
      serverConfig(join(study, `${role}-inference.json`), manifest, role === 'historical')])),
  };
  const anchors = [OPENINGS, join(CORPUS, 'dev/manifest.json'), join(CORPUS, 'pilot/manifest.json'),
    join(CORPUS, 'commitments/test.json'), join(CORPUS, 'commitments/reserve.json'),
    ...['evaluate.mjs', 'corpus.mjs', 'decisions.mjs', 'fallback-thread.mjs', 'prepare_corpus.py', 'evaluate.sh']
      .map((file) => join(TACTICS_DIR, file)),
    ...['verify_certs.py', 'rules_ref.py', 'motifs.py', 'proposals.py'].map((file) => join(ROOT, 'scripts/atari-go-certificates', file)),
  ].map(asInput);
  if (options['dry-run']) return print({ config, profile, declared, anchors, reserve: reserve && {
    previousPlan: reserve.previous, release: reserve.release, equivalence: reserve.equivalence,
    publicValidation: v7 ? 'Original validation indices 96–255 and V7 cohort selection' : 'Original validation indices 48–255',
    ...(v7 && { pilotV7: v7 }),
  }, verifier });
  mkdirSync(study, { recursive: true, mode: 0o700 });
  assertPrivate(study, dirname(study));
  safeWrite(config.slowProfile.record, profile, true);
  for (const [role, manifest] of Object.entries(declared)) safeWrite(join(study, `${role}-inference.json`), manifest, true);
  const openingCommitment = reserve ? reserveOpenings(study, Boolean(v7)) : undefined;
  if (v7) {
    config.pilotV7 = v7;
    config.pilotCommitment = openingCommitment;
  }
  safeWrite(configPath, config, true);
  const receipt = { dataRoot, frozen: freeze(config, configPath), anchors,
    ...(reserve ? { reserve: { previousPlan: reserve.previous, release: reserve.release, equivalence: reserve.equivalence,
      openingCommitment,
    } } : {}),
    ...(verifier ? { verifier } : {}),
  };
  safeWrite(join(study, 'study.json'), receipt, true);
  print({ config: receipt.frozen.config, study: asInput(join(study, 'study.json')) });
}

function context(study) {
  assertPrivate(study, dirname(study));
  const configPath = join(study, 'config.json');
  const config = readJson(configPath);
  const receipt = readJson(join(study, 'study.json'));
  const frozen = freeze(config, configPath);
  assert.deepEqual(frozen, receipt.frozen, 'Frozen study inputs changed');
  const { reserve, verifier } = receipt;
  const v7 = config.pilotV7;
  if (v7) {
    assertV7Inputs(v7, configPath);
    assert.deepEqual(config.pilotCommitment, reserve?.openingCommitment, 'V7 opening commitment differs');
  }
  if (reserve) {
    for (const input of Object.values(reserve)) assert.deepEqual(asInput(input.path), input, 'Reserve study pin changed');
    const original = paths({ commitment: OPENINGS }).manifest;
    const files = paths({ commitment: reserve.openingCommitment.path });
    const fresh = files.manifest;
    const validation = files.read('validation');
    for (const split of ['development', 'heldout', 'reserve']) {
      assert.deepEqual(fresh.partitions[split], original.partitions[split], `Unexpected ${split} opening commitment`);
    }
    if (v7) {
      assert.deepEqual(validation, v7Validation(paths({ commitment: OPENINGS }).read('validation'),
        original.partitions.validation.sha256), 'V7 public validation tail changed');
    }
  }
  const assetInputs = assets(receipt.dataRoot, reserve && readJson(reserve.release.path));
  for (const [key, value] of Object.entries(assetInputs)) assert.equal(config[key], value, `Unexpected ${key}`);
  for (const anchor of receipt.anchors) assert.deepEqual(asInput(anchor.path), anchor, 'Public commitment or evaluator changed');
  assert.deepEqual(cpuRecord(), readJson(config.slowProfile.record), 'Benchmark CPU configuration changed');
  const manifests = Object.fromEntries((config.candidateN6 === 'server' ? ['historical', 'candidate'] : ['historical'])
    .map((role) => [role, readJson(config[`${role}Server`].files[0])]));
  if (verifier) {
    assert.deepEqual(asInput(verifier.python.path), verifier.python, 'Python verifier interpreter changed');
    assert.deepEqual(asInput(join(VERIFIER_BIN, 'python3')), verifier.launcher, 'Certificate scope launcher changed');
  }
  return { study, config, configPath, dataRoot: receipt.dataRoot, manifests, frozen, anchors: receipt.anchors,
    reserve, verifier, v7, openingCommitment: reserve?.openingCommitment.path ?? OPENINGS };
}

function readingPlan(ctx, value) {
  const expected = sha(value, 'plan-sha256');
  const path = join(ctx.study, 'plan.json');
  const actual = asInput(path);
  assert.equal(actual.sha256, expected, 'Plan differs from the explicitly approved SHA-256');
  const plan = readJson(path);
  assert.deepEqual(asInput(path), actual, 'Plan changed during review');
  validatePlan(plan, ctx.frozen, paths({ commitment: ctx.openingCommitment }), ctx.config);
  if (ctx.reserve) {
    assert.equal(plan.partition, 'reserve', 'A successor study must use the reserve partition');
    assert.deepEqual(plan.previousPlan, ctx.reserve.previousPlan, 'The powered plan references another predecessor');
    assert.deepEqual(plan.reserveInputs, ctx.reserve, 'Reserve study inputs differ from the powered plan');
    assert.deepEqual(plan.certificateVerifier, ctx.verifier, 'Certificate scope differs from the powered plan');
  }
  const review = readJson(join(ctx.study, 'plan-review.json'));
  assert.deepEqual(review.plan, actual, 'Plan has no completed sizing receipt');
  if (ctx.v7) {
    assert.deepEqual(plan.pilotScreen, asInput(join(ctx.study, 'n1-pilot-screen.json')), 'V7 screening evidence changed');
    assert.deepEqual(readJson(plan.pilotScreen.path).replayRunner, asInput(V7_PILOT), 'V7 pilot replay runner changed');
    assert.deepEqual(plan.tacticalQualification, tacticalQualification(ctx, plan.tacticalPilot.path),
      'V7 tactical qualification differs from the powered plan');
  }
  assert.deepEqual(review.workerInputs, workerInputs(ctx),
    'Worker evidence has changed since plan review');
  assert.deepEqual(review.workerSelection, workerSelection(ctx), 'Worker selection changed since plan review');
  assert.deepEqual(review.tacticalCommitment, tacticsCommitment(ctx), 'Tactical commitments have changed since plan review');
  const promotion = promotionCommitment(ctx);
  assert.deepEqual(plan.tacticalPromotion, promotion.input, 'The powered plan binds a different sealed tactical commitment');
  assertTacticalCapacity(plan, promotion.binding);
  assert.deepEqual(plan.tacticalVerification, tacticalVerificationEvidence(ctx), 'Tactical verification evidence changed after sizing');
  if (plan.tacticalPilot) assert.deepEqual(asInput(plan.tacticalPilot.path), plan.tacticalPilot, 'Tactical pilot changed');
  return { ...plan, path, sha256: expected, promotionTactics: promotion.binding };
}

export function matchJobs(ctx, match, phase, plan, sealed) {
  const specs = schedule(ctx.config, plan?.accessException).filter((spec) =>
    match === 'all' ? spec.gate !== 'slow' : match === 'slow' ? spec.gate === 'slow' : spec.id === match);
  assert.ok(specs.length, `Unknown scheduled match ${match}`);
  return specs.map((spec) => {
    const profile = spec.gate === 'slow' ? 'slow' : 'normal';
    const runner = ctx.v7 && phase === 'pilot' ? [P, V7_PILOT] : [P, ARENA, 'run', '--phase', phase];
    return {
      name: spec.id, profile,
      services: [...new Set([spec.subject, spec.opponent].flatMap((engine) =>
        engine === 'h6' ? ['historical'] : engine === 'c6' && ctx.config.candidateN6 === 'server' ? ['candidate'] : []))],
      argv: [...runner, '--profile', profile, '--match', spec.id,
        '--config', ctx.configPath, '--commitment', ctx.openingCommitment ?? OPENINGS, '--out', join(ctx.study, phase),
        ...(plan ? ['--plan', plan.path, '--sealed', sealed] : [])],
    };
  });
}

export function tacticsJob(ctx, profile, phase, plan, sealed) {
  const runner = ctx.v7 ? TACTICS_R1 : TACTICS;
  const out = join(ctx.study, ctx.v7 && phase === 'pilot' ? 'tactical-pilot-r1' : `tactical-${phase}`);
  if (profile === 'merge') return { stageOutput: true, argv: [P, runner, 'merge', '--normal', join(out, 'normal.json'),
    '--slow', join(out, 'slow.json'), '--out', join(ctx.study, `tactics-${phase}.json`)] };
  assert.ok(profile === 'normal' || profile === 'slow', 'Use --profile normal, slow or merge');
  const split = phase === 'pilot' ? 'pilot' : plan.partition === 'heldout' ? 'test' : 'reserve';
  const items = join(phase === 'pilot' ? CORPUS : sealed, split, 'items.jsonl');
  const pinned = phase === 'pilot' ? ctx.anchors.find((entry) => entry.path === join(CORPUS, 'pilot/manifest.json')) :
    plan.promotionTactics?.partitions[split].input;
  assert.ok(pinned, 'Tactical commitment was not frozen');
  const prior = [join(CORPUS, 'dev'), ...(plan ? [join(CORPUS, 'pilot')] : []), ...(split === 'reserve' ? [join(sealed, 'test')] : [])];
  const priorPilot = join(ctx.study, 'tactical-pilot', `${profile}.json`);
  return {
    name: `tactics-${phase}-${profile}`, profile,
    services: profile === 'normal' ? Object.keys(ctx.manifests) : ctx.config.candidateN6 === 'local' ? ['historical'] : [],
    argv: [P, runner, 'run', '--phase', phase, '--profile', profile, '--config', ctx.configPath,
      '--corpus', items, '--commitment', pinned.path, '--commitment-sha256', pinned.sha256,
      '--out', out, '--opening-commitment', ctx.openingCommitment ?? OPENINGS, ...prior.flatMap((path) => ['--prior', path]),
      ...(ctx.verifier ? ['--verify-jobs', String(ctx.verifier.cpus.length)] : []),
      ...(ctx.v7 && phase === 'pilot' && existsSync(priorPilot) ? ['--reuse', priorPilot] : []),
      ...(plan ? ['--plan', plan.path, '--plan-sha256', plan.sha256] : [])],
  };
}

function workerJob(ctx, profile, directory = ctx.study) {
  assert.ok(profile === 'normal' || profile === 'slow', 'Use --profile normal, slow or verify');
  return {
    name: `worker-${profile}`, profile, services: [], stageOutput: true,
    argv: [P, ARENA, 'worker-probe', '--config', ctx.configPath, '--profile', profile, '--commitment', ctx.openingCommitment,
      '--out', join(directory, `worker-${profile}.json`)],
  };
}

function tacticsCommitment(ctx, write = false) {
  const corpus = asInput(CORPUS_MANIFEST);
  const { partitions } = readJson(corpus.path);
  const publicManifests = Object.fromEntries(['dev', 'pilot', 'test', 'reserve'].map((split) => {
    const sealed = split === 'test' || split === 'reserve';
    const path = join(CORPUS, sealed ? `commitments/${split}.json` : `${split}/manifest.json`);
    const input = asInput(path);
    assert.deepEqual(ctx.anchors.find((entry) => entry.path === path), input, 'Frozen tactical commitment changed');
    assert.equal(input.sha256, partitions[split][sealed ? 'commitmentSha256' : 'manifestSha256'],
      `Combined tactical manifest disagrees on ${split}`);
    return [split, input];
  }));
  const path = join(ctx.study, 'public-tactics-commitment.json');
  const value = { corpus, publicManifests };
  if (write) safeWrite(path, value, true);
  else assert.deepEqual(readJson(path), value, 'Public tactical commitment changed after the pilot');
  return asInput(path);
}

function publicTacticInput(path) {
  const target = realpathSync(resolve(ROOT, path));
  const within = relative(CORPUS, target);
  assert.ok(within && !within.startsWith('../') && within !== '..' && !within.startsWith('sealed/'),
    'Promotion binding may read public corpus artifacts only');
  return asInput(target);
}

function inspectPromotionCommitment(ctx, aggregate) {
  assert.deepEqual(publicTacticInput(aggregate.path), aggregate, 'Replacement tactical aggregate changed');
  const candidate = readJson(aggregate.path);
  const previous = readJson(CORPUS_MANIFEST);
  assert.equal(candidate.generation, 'v2', 'Use the privately seeded v2 tactical aggregate');
  assert.equal(candidate.rulesVersion, previous.rulesVersion, 'Tactical rules changed');
  assert.deepEqual(candidate.caps, previous.caps, 'Tactical solver caps changed');
  assert.deepEqual(candidate.motifIds, previous.motifIds, 'Tactical motif IDs changed');
  for (const split of ['dev', 'pilot']) {
    assert.deepEqual(candidate.partitions[split], previous.partitions[split], `Replacement changed public ${split} corpus`);
  }
  const pilot = ctx.anchors.find((entry) => entry.path === join(CORPUS, 'pilot/manifest.json'));
  assert.equal(pilot?.sha256, candidate.partitions.pilot.manifestSha256, 'Replacement does not retain the frozen pilot commitment');
  const seedPrecommit = publicTacticInput(candidate.seedPrecommit.file);
  assert.equal(seedPrecommit.sha256, candidate.seedPrecommit.sha256, 'Tactical seed precommit digest differs');
  const seeds = readJson(seedPrecommit.path);
  assert.equal(seeds.generation, candidate.generation, 'Tactical seed precommit generation differs');
  assert.equal(seeds.rulesVersion, candidate.rulesVersion, 'Tactical seed precommit rules differ');
  assert.equal(seeds.nodeCap, candidate.caps.nodes, 'Tactical seed precommit node cap differs');
  assert.equal(seeds.proposalCap, candidate.caps.proposalsPerMotifPartition, 'Tactical seed precommit proposal cap differs');
  const partitions = Object.fromEntries(['test', 'reserve'].map((split) => {
    const declared = candidate.partitions[split];
    const input = publicTacticInput(declared.commitment);
    const actual = readJson(input.path);
    assert.equal(input.sha256, declared.commitmentSha256, `Invalid public ${split} v2 commitment digest`);
    assert.notEqual(input.sha256, previous.partitions[split].commitmentSha256, `Old tactical ${split} is ineligible`);
    assert.ok(actual.schema === 1 && actual.partition === split && actual.sealed === true && declared.sealed === true &&
      actual.seed === undefined && declared.seed === undefined, `Expected a private seed commitment for ${split}`);
    assert.match(actual.seedCommitment, /^[a-f0-9]{64}$/, `Invalid ${split} seed commitment`);
    assert.equal(actual.seedCommitment, declared.seedCommitment, `Mismatched ${split} seed commitment`);
    assert.equal(actual.seedCommitment, seeds.seedCommitments[split], `The ${split} seed differs from the precommit`);
    assert.equal(actual.itemCount, seeds.expectedItems[split], `The ${split} item count differs from the precommit`);
    assert.notEqual(actual.seedCommitment, previous.partitions[split].seedCommitment, `The ${split} seed was reused`);
    assert.deepEqual(actual.countsPerMotif, declared.countsPerMotif, `Mismatched ${split} motif counts`);
    assert.equal(actual.itemsSha256, declared.itemsSha256, `Mismatched ${split} item digest`);
    assert.equal(actual.certsSha256, declared.certsSha256, `Mismatched ${split} certificate digest`);
    assert.ok(typeof declared.privateDir === 'string' && declared.privateDir.startsWith('/') &&
      basename(declared.privateDir) === split, `Declare the private ${split} directory`);
    return [split, { input, privateDir: declared.privateDir, counts: actual.countsPerMotif, seedCommitment: actual.seedCommitment }];
  }));
  assert.equal(dirname(partitions.test.privateDir), dirname(partitions.reserve.privateDir), 'Tactical test and reserve need one private archive');
  assert.notEqual(partitions.test.seedCommitment, partitions.reserve.seedCommitment, 'Promotion partitions must use distinct seeds');
  const validation = publicTacticInput(candidate.validation.file);
  assert.equal(validation.sha256, candidate.validation.sha256, 'Replacement tactical validation digest differs');
  const structural = readJson(validation.path);
  assert.ok(structural.ok === true && structural.generation === candidate.generation && structural.errors.length === 0,
    'Replacement corpus structural and differential validation did not pass');
  const certificateProof = publicTacticInput(candidate.verifyReport.file);
  assert.equal(certificateProof.sha256, candidate.verifyReport.sha256, 'Replacement certificate report digest differs');
  const proofs = readJson(certificateProof.path);
  assert.ok(proofs.failed === 0 && proofs.failures.length === 0 &&
    proofs.total === seeds.expectedItems.test + seeds.expectedItems.reserve, 'Replacement certificate replay is incomplete');
  return { aggregate, pilot, seedPrecommit, partitions, validation };
}

function promotionCommitment(ctx) {
  const path = join(ctx.study, 'promotion-tactics-commitment.json');
  assert.ok(existsSync(path), 'Bind the reviewed replacement tactical commitment before sizing or promotion');
  const binding = readJson(path);
  assert.deepEqual(inspectPromotionCommitment(ctx, binding.aggregate), binding, 'Replacement tactical binding changed');
  return { input: asInput(path), binding };
}

function bindPromotionTactics(ctx, options) {
  const aggregate = publicTacticInput(need(options['public-manifest'], 'public-manifest'));
  assert.equal(aggregate.sha256, sha(options['manifest-sha256'], 'manifest-sha256'), 'Explicit replacement manifest SHA-256 differs');
  const binding = inspectPromotionCommitment(ctx, aggregate);
  if (options['dry-run']) return print(binding);
  const publicPilot = tacticsCommitment(ctx, true);
  const path = join(ctx.study, 'promotion-tactics-commitment.json');
  safeWrite(path, binding, true);
  print({ binding: asInput(path), publicPilot, aggregate, partitions: binding.partitions });
}

function assertTacticalCapacity(plan, binding) {
  const split = plan.partition === 'heldout' ? 'test' : 'reserve';
  const { counts } = binding.partitions[split];
  for (const motif of progression) {
    const minimum = Math.max(24, ...Object.values(plan.matches).filter((match) => match.motif === motif).map(({ items }) => items ?? 0));
    assert.ok(Number.isInteger(counts[motif]) && counts[motif] >= minimum,
      `The v2 ${split} commitment has ${counts[motif] ?? 0} families for ${motif}. The plan requires ${minimum}.`);
  }
}

function supervisingUserUnit() {
  const cgroup = readFileSync('/proc/self/cgroup', 'utf8').split('\n').find((line) => line.startsWith('0::'));
  if (!cgroup?.includes(`/user@${process.getuid()}.service/`)) return undefined;
  const name = cgroup.split('/').at(-1);
  return /\.(service|scope)$/.test(name) ? name : undefined;
}

export function withProfile(ctx, job, owner = supervisingUserUnit()) {
  if (!job.profile) return job.argv;
  const profile = cpuCommands()[job.profile];
  if (job.profile === 'slow' && owner) {
    // Stop the separate slow cgroup before systemd stops the flock-owning unit.
    profile.splice(profile.indexOf('--'), 0, '-p', `BindsTo=${owner}`, '-p', `After=${owner}`);
  }
  return [...profile, P, SELF, '_cpu-exec', job.profile, ctx.configPath, ...job.argv];
}

function runJob(ctx, job) {
  const launch = withProfile(ctx, job);
  if (!job.stageOutput) return invoke(launch, { accept: [0, 1] });
  const destination = launch.at(-1);
  const scratch = mkdtempSync(join(ctx.study, '.result-'));
  try {
    const output = join(scratch, 'result.json');
    const status = invoke([...launch.slice(0, -1), output], { accept: [0, 1] });
    if (status !== 0 && !existsSync(output)) throw new Error(`Evidence was not produced for ${destination}`);
    safeWrite(destination, readJson(output), true);
    return status;
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}

async function runJobs(ctx, jobs, dryRun, beforeLaunch) {
  if (dryRun) return print(jobs.map((job) => ({ checks: job.services ?? [], launch: ['flock', '--close', LOCK, ...withProfile(ctx, job)] })));
  for (const job of jobs) {
    await verifyServices(ctx.manifests, job.services ?? []);
    beforeLaunch?.();
    let status;
    try { status = runJob(ctx, job); }
    finally { await verifyServices(ctx.manifests, job.services ?? []); }
    if (status !== 0) {
      process.exitCode = status;
      return;
    }
  }
}

const PROFILES = ['normal', 'slow'];
const workerPaths = (directory) => PROFILES.map((profile) => join(directory, `worker-${profile}.json`));

function workerSelection(ctx) {
  const selection = join(ctx.study, 'worker-selection.json');
  return existsSync(selection) ? asInput(selection) : null;
}

function workerInputs(ctx) {
  const selection = workerSelection(ctx);
  if (!selection) return workerPaths(ctx.study).map(asInput);
  const receipt = readJson(selection.path);
  const original = workerPaths(ctx.study).map(asInput);
  assert.deepEqual(original, receipt.original, 'Original worker evidence changed');
  assert.deepEqual(asInput(receipt.protocol.path), receipt.protocol, 'Worker throughput protocol changed');
  const boundedFirst = receipt.strategy === 'bounded-first';
  const attempt = boundedFirst ? original : workerPaths(join(ctx.study, 'worker-attempt-2')).map(asInput);
  if (boundedFirst) assert.ok(ctx.v7 && receipt.supplement, 'V7 bounded work evidence is required');
  else assert.deepEqual(attempt, receipt.retry, 'Worker retry evidence changed');
  if (receipt.supplement) {
    const protocol = readJson(receipt.protocol.path);
    const expected = workload(ctx.config, ctx.configPath, ctx.openingCommitment);
    assert.deepEqual(expected, protocol.fallback, 'Bounded work protocol or source changed');
    assert.deepEqual(receipt.supplement.raw.map(({ path }) => asInput(path)), receipt.supplement.raw, 'Bounded work evidence changed');
    const bounded = receipt.supplement.raw.map(({ path }) => readJson(path));
    assert.deepEqual(validatePair(...bounded, expected), receipt.supplement.result, 'Bounded work verification changed');
    receipt.selected.forEach(({ path }, i) => {
      assert.deepEqual(readJson(path), { ...readJson(attempt[i].path), workload: { complete: true, rows: bounded[i].rows } },
        'Bounded work changed data outside the workload');
    });
  } else {
    assert.deepEqual(receipt.selected, attempt, 'Unexpected worker retry selection');
  }
  assert.deepEqual(receipt.selected.map(({ path }) => asInput(path)), receipt.selected, 'Selected worker evidence changed');
  return receipt.selected;
}

function throughput(ctx) {
  const [normal, slow] = workerInputs(ctx).map(({ path }) => path);
  return workerEvidence(normal, slow, ctx.config);
}

function boundedJob(ctx, profile, out) {
  return { name: `bounded-work-${profile}`, profile, stageOutput: true,
    argv: [P, BOUNDED, '--config', ctx.configPath, '--profile', profile, '--commitment', ctx.openingCommitment, '--out', out] };
}

function measureBounded(ctx, expected, latencyInputs) {
  const supplementDir = join(ctx.study, 'worker-supplement-v1');
  mkdirSync(supplementDir, { mode: 0o700, recursive: true });
  const raw = PROFILES.map((profile) => join(supplementDir, `bounded-${profile}.json`));
  for (const [i, profile] of PROFILES.entries()) {
    if (!existsSync(raw[i])) assert.equal(runJob(ctx, boundedJob(ctx, profile, raw[i])), 0, 'Bounded work failed');
  }
  const bounded = raw.map(readJson);
  const result = validatePair(...bounded, expected);
  for (const [i, path] of workerPaths(supplementDir).entries()) {
    safeWrite(path, { ...readJson(latencyInputs[i].path), workload: { complete: true, rows: bounded[i].rows } }, true);
  }
  return {
    selected: workerPaths(supplementDir).map(asInput),
    supplement: { raw: raw.map(asInput), result, protocol: PROTOCOL },
  };
}

function boundedWorker(ctx, dryRun) {
  assert.ok(ctx.v7, 'The independently preregistered throughput method is for V7');
  assert.ok(!existsSync(join(ctx.study, 'plan.json')), 'Worker evidence must precede plan sizing');
  const protocolPath = join(ctx.study, 'worker-bounded-protocol.json');
  const protocol = {
    schema: 1, phase: 'pilot', strategy: 'bounded-first', pilot: ctx.v7.protocol,
    policy: 'Use only the dedicated N3 workload for throughput, and every worker sample for latency and diversity.',
    fallback: workload(ctx.config, ctx.configPath, ctx.openingCommitment),
  };
  const paths = workerPaths(ctx.study);
  if (dryRun) return print(protocol);
  if (!existsSync(protocolPath)) {
    assert.ok(paths.every((path) => !existsSync(path)), 'Register the V7 workload before collecting worker evidence');
  }
  safeWrite(protocolPath, protocol, true);
  for (const [i, profile] of PROFILES.entries()) {
    if (!existsSync(paths[i])) assert.equal(runJob(ctx, workerJob(ctx, profile)), 0, 'Worker profile failed');
  }
  const original = paths.map(asInput);
  const { selected, supplement } = measureBounded(ctx, protocol.fallback, original);
  safeWrite(join(ctx.study, 'worker-selection.json'), {
    strategy: protocol.strategy, original, protocol: asInput(protocolPath), selected, supplement,
  }, true);
  const evidence = throughput(ctx);
  print({ ...evidence, selection: workerSelection(ctx), supplement });
  process.exitCode = evidence.pass ? 0 : 1;
}

function retryWorker(ctx, dryRun) {
  const original = workerPaths(ctx.study).map(asInput);
  const [normal, slow] = original.map(({ path }) => path);
  const initial = workerEvidence(normal, slow, ctx.config);
  assert.equal(initial.throughputEvidence, null, 'A complete worker measurement is ineligible for a retry');
  const protocolPath = join(ctx.study, 'worker-retry-protocol.json');
  const protocol = {
    schema: 1, phase: 'pilot', policy: 'one paired retry after an incomplete measurement',
    reason: 'First measurement has neither complete identical searches nor sufficient timed pairs',
    original, selection: 'Retry first. Use the bounded fallback only if the retry lacks complete identical work.',
    fallback: workload(ctx.config, ctx.configPath, ctx.openingCommitment),
  };
  const directory = join(ctx.study, 'worker-attempt-2');
  if (dryRun) return print({ protocol, jobs: PROFILES.map((profile) => withProfile(ctx, workerJob(ctx, profile, directory))) });
  assert.ok(!existsSync(join(ctx.study, 'plan.json')), 'Worker retry must precede plan sizing');
  safeWrite(protocolPath, protocol, true);
  mkdirSync(directory, { mode: 0o700, recursive: true });
  for (const [i, profile] of PROFILES.entries()) {
    if (!existsSync(workerPaths(directory)[i])) assert.equal(runJob(ctx, workerJob(ctx, profile, directory)), 0, 'Worker retry failed');
  }
  const retry = workerPaths(directory).map(asInput);
  const second = workerEvidence(...retry.map(({ path }) => path), ctx.config);
  let selected = retry;
  let supplement = null;
  if (second.throughputEvidence?.method !== 'identical-search-work') {
    ({ selected, supplement } = measureBounded(ctx, protocol.fallback, retry));
  }
  safeWrite(join(ctx.study, 'worker-selection.json'), { original, protocol: asInput(protocolPath), retry, selected, supplement }, true);
  const evidence = throughput(ctx);
  print({ ...evidence, selection: workerSelection(ctx), supplement });
  process.exitCode = evidence.pass ? 0 : 1;
}

function tacticalVerificationEvidence(ctx) {
  const proof = join(ctx.study, 'tactical-slow-certificate-proof.json');
  const relocation = join(ctx.study, 'tactical-slow-verifier-relocation.log');
  if (!existsSync(proof) && !existsSync(relocation)) return null;
  const digest = readJson(proof);
  for (const profile of PROFILES) {
    const report = readJson(join(ctx.study, 'tactical-pilot', `${profile}.json`));
    const { scope, ...certificateReport } = report.certificateReport;
    assert.equal(scope, 'partition', 'Expected verification of the full tactical pilot partition');
    assert.deepEqual(digest, certificateReport, `Retained certificate report differs from the ${profile} tactical trace`);
  }
  return { proof: asInput(proof), relocation: asInput(relocation) };
}

function tacticalQualification(ctx, path) {
  const pilot = readJson(path);
  const runner = r1Runner();
  assert.equal(pilot.phase, 'pilot', 'V7 R1 evidence must be public pilot evidence');
  assert.deepEqual(pilot.r1Runner, runner, 'V7 R1 pilot evaluator changed');
  assert.ok(pilot.groups.every(({ pass }) => pass === true), 'V7 tactical pilot failed a candidate competence gate');
  assert.ok(pilot.qualification?.qualifyingFamilies >= 24 && pilot.qualification.selected.length >= 24,
    'V7 R1 pilot lacks a qualified atari-choice cohort');
  const fallback = fallbackVerdict(path, 'pilot', ctx.frozen, r2Runner());
  assert.ok(fallback.pass, 'TypeScript fallback failed pilot competence');
  return { runner, orchestrator: asInput(SELF), pilot: asInput(path), fallback };
}

function size(ctx, options) {
  const result = throughput(ctx);
  assert.ok(result.pass, 'Worker evidence must pass latency, diversity and fourfold throughput reduction before sizing');
  const tacticsPilot = join(ctx.study, 'tactics-pilot.json');
  assert.ok(existsSync(tacticsPilot), 'Merge the normal and slow tactical pilots before sizing');
  const tacticalCommitment = tacticsCommitment(ctx);
  const promotion = promotionCommitment(ctx);
  assert.equal(runJob(ctx, tacticsJob(ctx, 'merge', 'pilot')), 0, 'Tactical pilot failed verification');
  const tacticalVerification = tacticalVerificationEvidence(ctx);
  const qualification = ctx.v7 ? tacticalQualification(ctx, tacticsPilot) : undefined;
  const destination = join(ctx.study, 'plan.json');
  const reserve = Boolean(options['previous-plan']);
  assert.ok(reserve === Boolean(options.improvement) && reserve === Boolean(options['previous-plan-sha256']),
    'Reserve sizing needs --previous-plan, --previous-plan-sha256 and --improvement');
  if (reserve) {
    assert.ok(ctx.reserve, 'Prepare a separately pinned successor study before sizing the reserve');
    assert.deepEqual(pinnedInput(options['previous-plan'], options['previous-plan-sha256'], 'previous-plan'),
      ctx.reserve.previousPlan, 'Previous plan digest differs from the prepared study');
  } else assert.ok(!ctx.reserve, 'A successor study requires reserve sizing arguments');
  if (!existsSync(destination)) {
    const files = paths({ commitment: ctx.openingCommitment });
    const sizeOptions = { ...options, 'tactical-pilot': tacticsPilot };
    const value = ctx.v7 ? sizeV7(ctx, files, sizeOptions) : legacySize(ctx, sizeOptions, reserve);
    validatePlan(value, ctx.frozen, files, ctx.config);
    assertTacticalCapacity(value, promotion.binding);
    safeWrite(destination, { ...value, tacticalPromotion: promotion.input, tacticalVerification,
      ...(qualification && { tacticalQualification: qualification }),
      ...(ctx.reserve ? { reserveInputs: ctx.reserve, ...(ctx.verifier && { certificateVerifier: ctx.verifier }) } : {}),
    }, true);
  }
  const plan = readJson(destination);
  assert.equal(plan.partition, reserve ? 'reserve' : 'heldout', 'This study already has a plan for the other partition');
  validatePlan(plan, ctx.frozen, paths({ commitment: ctx.openingCommitment }), ctx.config);
  assert.deepEqual(plan.tacticalPromotion, promotion.input, 'This plan binds a different sealed tactical commitment');
  assert.deepEqual(plan.tacticalVerification, tacticalVerification, 'Tactical verification differs from the sized plan');
  assert.deepEqual(plan.tacticalPilot, asInput(tacticsPilot), 'Tactical pilot differs from the sized plan');
  if (ctx.v7) {
    assert.deepEqual(plan.pilotScreen, asInput(join(ctx.study, 'n1-pilot-screen.json')), 'V7 screening evidence changed');
    assert.deepEqual(plan.tacticalQualification, qualification, 'V7 tactical qualification changed');
  }
  if (reserve) {
    assert.deepEqual(plan.previousPlan, asInput(options['previous-plan']), 'Prior plan differs from the sized plan');
    assert.deepEqual(plan.improvement, asInput(options.improvement), 'Improvement evidence differs from the sized plan');
    assert.deepEqual(plan.reserveInputs, ctx.reserve, 'Reserve provenance differs from the sized plan');
    assert.deepEqual(plan.certificateVerifier, ctx.verifier, 'Certificate scope differs from the sized plan');
  }
  const review = {
    plan: asInput(destination), partition: plan.partition, throughput: result.throughputEvidence, workerInputs: result.inputs,
    workerSelection: workerSelection(ctx), tacticalCommitment, tacticalPromotion: promotion.input, tacticalVerification,
    ...(ctx.reserve ? { reserveInputs: ctx.reserve, ...(ctx.verifier && { certificateVerifier: ctx.verifier }) } : {}),
    ...(ctx.v7 ? { pilotScreen: plan.pilotScreen, tacticalQualification: qualification } : {}),
    jointPowerLower: plan.jointPowerLower, estimatedMatchHours: plan.estimatedHours,
    accessException: plan.accessException,
    matches: Object.values(plan.matches).map(({ id, gate, n, items, seconds, pilotRaw }) => ({ id, gate, pairs: n, items, seconds, pilotRaw })),
  };
  safeWrite(join(ctx.study, 'plan-review.json'), review, true);
  print(review);
}

function legacySize(ctx, options, reserve) {
  const scratch = mkdtempSync(join(ctx.study, '.size-'));
  try {
    const output = join(scratch, 'plan.json');
    invoke([P, ARENA, 'size', '--config', ctx.configPath, '--commitment', ctx.openingCommitment, '--pilot', join(ctx.study, 'pilot'),
      '--tactical-pilot', options['tactical-pilot'], '--out', output,
      ...(reserve ? ['--partition', 'reserve', '--previous-plan', resolve(options['previous-plan']), '--improvement', resolve(options.improvement)] : [])]);
    return readJson(output);
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}

function reviewTransitions(ctx, options) {
  if (!options.transitions) return undefined;
  const declared = readJson(options.transitions);
  assert.equal(declared.configSha256, ctx.frozen.config.sha256, 'Transition record references another config');
  assert.ok(declared.validated && typeof declared.validated === 'object', 'Transition record needs validated evidence paths');
  const evidence = Object.fromEntries(Object.entries(declared.validated).map(([id, path]) => {
    assert.match(id, /^adjacent-[2-6]$/, 'Transition IDs are adjacent-2 through adjacent-6');
    assert.ok(typeof path === 'string' && path.startsWith('/') && lstatSync(path).isFile(), `Expected an absolute evidence file for ${id}`);
    const input = asInput(path);
    return [id, `${input.path} SHA-256 ${input.sha256}`];
  }));
  const path = join(ctx.study, 'transitions-reviewed.json');
  safeWrite(path, { configSha256: declared.configSha256, validated: evidence });
  return path;
}

function checkArchives(ctx, plan, options, needs) {
  const openings = resolve(options['sealed-openings'] ?? join(ctx.dataRoot, 'arena-sealed'));
  const tactics = resolve(options['sealed-corpus'] ?? dirname(plan.promotionTactics.partitions.test.privateDir));
  if (options['dry-run']) return { openings, tactics };
  if (needs.openings) assertPrivate(join(openings, `${plan.partition}.json`), openings);
  if (needs.tactics) {
    const test = plan.partition === 'heldout' ? 'test' : 'reserve';
    const splits = test === 'reserve' ? ['test', 'reserve'] : ['test'];
    for (const split of splits) {
      assertPrivate(join(tactics, split), tactics);
      for (const file of ['items.jsonl', 'certs.jsonl.gz', 'salt.txt']) assertPrivate(join(tactics, split, file), tactics);
    }
  }
  return { openings, tactics };
}

function recordPromotion(ctx, plan, mustExist = false) {
  const directory = join(ctx.dataRoot, 'partition-use');
  const receipt = join(directory, `${plan.partition}.json`);
  const input = asInput(plan.path);
  if (mustExist) {
    assert.deepEqual(readJson(receipt), input, 'This plan has no recorded promotion');
    return;
  }
  mkdirSync(directory, { mode: 0o700, recursive: true });
  assertPrivate(directory, ctx.dataRoot);
  if (plan.partition === 'reserve') {
    assert.deepEqual(readJson(join(directory, 'heldout.json')), plan.previousPlan, 'Reserve requires the previously run held-out plan');
  }
  safeWrite(receipt, input, true);
}

function qualifyPromotionTactics(ctx, plan, archives) {
  const { partition } = plan;
  const split = partition === 'heldout' ? 'test' : 'reserve';
  const { input } = plan.promotionTactics.partitions[split];
  assert.deepEqual(asInput(input.path), input, 'Promotion tactical commitment changed');
  const manifest = readJson(input.path);
  const directory = join(archives.tactics, split);
  const items = { path: join(directory, 'items.jsonl'), sha256: manifest.itemsSha256 };
  const certificates = asInput(join(directory, 'certs.jsonl.gz'));
  assert.equal(certificates.sha256, manifest.certsSha256, 'Promotion certificates differ from the committed bytes');
  const count = Math.max(24, ...Object.values(plan.matches)
    .filter(({ motif }) => motif === 'atari-choice').map(({ items }) => items));
  const qualification = atariChoiceQualification({ items }, count);
  safeWrite(join(ctx.study, 'promotion-tactical-qualification.json'), {
    plan: asInput(plan.path), runner: plan.tacticalQualification.runner, commitment: input, items, certificates, qualification,
  }, true);
}

export function prepareV7Promotion(ctx, plan, archives, needsQualification, dryRun) {
  if (dryRun) return;
  recordPromotion(ctx, plan, !needsQualification);
  if (needsQualification) qualifyPromotionTactics(ctx, plan, archives);
}

function report(ctx, options, plan, archives) {
  const worker = throughput(ctx);
  const review = readJson(join(ctx.study, 'plan-review.json'));
  assert.deepEqual(worker.inputs, review.workerInputs, 'Worker evidence has changed since plan review');
  runJob(ctx, tacticsJob(ctx, 'merge', 'promotion', plan, archives.tactics));
  const tactics = join(ctx.study, 'tactics-promotion.json');
  const grouped = readJson(tactics);
  assert.deepEqual(grouped.plan, asInput(plan.path), 'Tactical evidence came from a different plan');
  const transitions = reviewTransitions(ctx, options);
  const { status, result } = invoke([P, ARENA, 'report', '--config', ctx.configPath, '--commitment', ctx.openingCommitment,
    '--plan', plan.path, '--sealed', archives.openings, '--out', join(ctx.study, 'promotion'),
    '--worker-normal', worker.inputs[0].path, '--worker-slow', worker.inputs[1].path,
    '--tactics', tactics, ...(transitions ? ['--transitions', transitions] : [])], { capture: true, accept: [0, 1] });
  assert.equal(result.arenaEligible, status === 0, 'Arena eligibility differs from exit status');
  assert.deepEqual(result.worker, worker, 'Arena throughput evidence differs');
  result.workerSelection = workerSelection(ctx);
  if (ctx.v7) {
    result.fallback = fallbackVerdict(tactics, 'promotion', ctx.frozen, plan.tacticalQualification.fallback.runner);
    result.arenaEligible = result.arenaEligible && result.fallback.pass;
  }
  safeWrite(join(ctx.study, 'arena-report.json'), result);
  print({ report: asInput(join(ctx.study, 'arena-report.json')), arenaEligible: result.arenaEligible,
    throughput: worker.throughputEvidence, transitionsRequired: result.matches.filter((row) => row.reexamineJump && !row.jumpReviewed).map((row) => row.id) });
  process.exitCode = result.arenaEligible ? 0 : 1;
}

const stringOptions = ['study', 'assets', 'historical-manifest', 'candidate-manifest', 'local-n6-level', 'routes',
  'role', 'container', 'image', 'checkpoint', 'checkpoint-sha256', 'match', 'profile', 'plan-sha256',
  'sealed-openings', 'sealed-corpus', 'previous-plan', 'previous-plan-sha256', 'improvement', 'transitions',
  'public-manifest', 'manifest-sha256', 'candidate-release', 'candidate-release-sha256',
  'equivalence', 'equivalence-sha256', 'certificate-cpus', 'pilot-protocol-sha256'];
const verbs = ['snapshot-server', 'prepare', 'verify', 'pilot', 'screen-n1', 'tactics-pilot', 'bind-promotion-tactics', 'worker', 'size', 'promote', 'report'];

async function main(args) {
  const [command, ...commandArgs] = args;
  if (command === '_cpu-exec') {
    const [profile, configPath, ...argv] = commandArgs;
    assert.ok(PROFILES.includes(profile) && argv[0] === P && [ARENA, V7_PILOT, TACTICS, TACTICS_R1, BOUNDED].includes(argv[1]),
      'Internal CPU runner requires an arena, pilot, tactical evaluation or bounded work job');
    const config = readJson(configPath);
    checkCpu(config, profile);
    const { verifier } = readJson(join(dirname(configPath), 'study.json'));
    let env = process.env;
    if ([TACTICS, TACTICS_R1].includes(argv[1]) && argv[2] === 'run' && verifier) {
      assert.deepEqual(asInput(verifier.python.path), verifier.python, 'Python verifier interpreter changed');
      assert.deepEqual(asInput(join(VERIFIER_BIN, 'python3')), verifier.launcher, 'Certificate scope launcher changed');
      env = { ...env, PATH: `${VERIFIER_BIN}:${env.PATH}`, CRJM_STUDY_PYTHON: verifier.python.path,
        CRJM_STUDY_CERTIFIER: CERTIFIER, CRJM_STUDY_CERTIFICATE_CPUS: verifier.cpus.join(','),
        CRJM_STUDY_TACTICAL_PROFILE: profile };
    }
    process.exitCode = invoke(argv, { accept: [0, 1], env });
    checkCpu(config, profile);
    return;
  }
  const locked = command === '_locked';
  const [verb, ...optionsArgs] = locked ? commandArgs : args;
  if (!verb || verb === '--help') return console.log(`Usage: node scripts/atari-go-study/study.mjs <${verbs.join('|')}> [options]`);
  assert.ok(verbs.includes(verb), `Unknown study command ${verb}`);
  const { values: options } = parseArgs({ args: optionsArgs, options: {
    ...Object.fromEntries(stringOptions.map((key) => [key, { type: 'string' }])),
    'dry-run': { type: 'boolean' }, 'preserve-historical-network': { type: 'boolean' }, services: { type: 'boolean' },
  } });
  if (verb === 'snapshot-server') {
    return print(await serverManifest({ role: need(options.role, 'role'), name: need(options.container, 'container'),
      image: need(options.image, 'image'), checkpoint: resolve(need(options.checkpoint, 'checkpoint')),
      checkpointSha256: sha(options['checkpoint-sha256'], 'checkpoint-sha256') }));
  }
  const study = resolve(need(options.study, 'study'));
  // Take the benchmark lock, then invoke the Node CLIs directly. The .sh wrappers also take the lock.
  if (!locked && !options['dry-run'] && !['verify', 'bind-promotion-tactics'].includes(verb)) {
    process.exitCode = invoke(['flock', '--close', LOCK, P, SELF, '_locked', verb, ...optionsArgs], { accept: [0, 1] });
    return;
  }
  if (verb === 'prepare') return await prepare(study, options);
  const ctx = context(study);
  if (verb === 'verify') {
    if (options.services) await verifyServices(ctx.manifests, Object.keys(ctx.manifests));
    return print({ config: ctx.frozen.config, cpu: cpuRecord(), liveServicesChecked: options.services ? Object.keys(ctx.manifests) : [],
      ...(ctx.reserve && { reserve: ctx.reserve }), ...(ctx.verifier && { verifier: ctx.verifier }), ...(ctx.v7 && { pilotV7: ctx.v7 }) });
  }
  if (verb === 'pilot') return await runJobs(ctx, matchJobs(ctx, need(options.match, 'match'), 'pilot'), options['dry-run']);
  if (verb === 'screen-n1') {
    assert.ok(ctx.v7, 'The N1 point-estimate screen requires the preregistered V7 pilot');
    const screen = v7Screen(ctx, paths({ commitment: ctx.openingCommitment }));
    if (!options['dry-run']) safeWrite(join(ctx.study, 'n1-pilot-screen.json'), screen, true);
    print(screen);
    process.exitCode = screen.pass ? 0 : 1;
    return;
  }
  if (verb === 'bind-promotion-tactics') return bindPromotionTactics(ctx, options);
  if (verb === 'tactics-pilot') {
    const job = tacticsJob(ctx, need(options.profile, 'profile'), 'pilot');
    if (!options['dry-run']) tacticsCommitment(ctx, true);
    return await runJobs(ctx, [job], options['dry-run']);
  }
  if (verb === 'worker') {
    if (options.profile === 'bounded') return boundedWorker(ctx, options['dry-run']);
    if (options.profile === 'retry') return retryWorker(ctx, options['dry-run']);
    if (options.profile === 'verify') {
      const result = throughput(ctx);
      print(result);
      process.exitCode = result.pass ? 0 : 1;
      return;
    }
    const job = workerJob(ctx, need(options.profile, 'profile'));
    if (!options['dry-run'] && existsSync(job.argv.at(-1))) {
      const result = readJson(job.argv.at(-1));
      assert.equal(result.profile, job.profile, 'Worker profile differs');
      return print({ worker: asInput(job.argv.at(-1)) });
    }
    return await runJobs(ctx, [job], options['dry-run']);
  }
  if (verb === 'size') {
    assert.ok(!options['dry-run'], 'Size reads pilot evidence, use it after the pilot and worker probes');
    return size(ctx, options);
  }
  const plan = readingPlan(ctx, options['plan-sha256']);
  if (verb === 'promote') {
    assert.ok(Boolean(options.match) !== Boolean(options.profile), 'Promotion needs one --match or one tactical --profile');
    const usesTactics = options.profile !== 'merge' && (ctx.v7 || options.profile);
    const archives = checkArchives(ctx, plan, options, { openings: options.match, tactics: usesTactics });
    const jobs = options.match ? matchJobs(ctx, options.match, 'promotion', plan, archives.openings) :
      [tacticsJob(ctx, options.profile, 'promotion', plan, archives.tactics)];
    if (ctx.v7) prepareV7Promotion(ctx, plan, archives, usesTactics, options['dry-run']);
    return await runJobs(ctx, jobs, options['dry-run'], ctx.v7 ? undefined :
      () => recordPromotion(ctx, plan, options.profile === 'merge'));
  }
  assert.ok(!options['dry-run'], 'Report reads the completed promotion evidence');
  recordPromotion(ctx, plan, true);
  return report(ctx, options, plan, checkArchives(ctx, plan, options, { openings: true }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
