import { cpus, availableParallelism, platform, release } from 'node:os';
import { readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import * as engine from '../src/games/y/ai/engine';
import { aplicarJogada } from '../src/games/y/logic';
import type { YMove, YState } from '../src/games/y/types';
import type { DifficultyLevel } from '../src/ai-core/types';
import { actionCode, bootstrapSamples, json, sha256, stream } from './y-arena-data';

export const levels: readonly DifficultyLevel[] = [1, 2, 3, 4, 5];
export const profiles: Partial<Record<DifficultyLevel, { timeBudgetMs: number }>> = engine.Y_DIFFICULTIES;
const phases = ['opening', 'midgame', 'endgame'] as const;
type Phase = typeof phases[number];
type WorkLimits = Record<Phase, number>;
export type EngineOptions = { workLimit?: number; variant?: 'distance' | 'bridges' };
type Profile = Omit<EngineOptions, 'workLimit'> & { timeBudgetMs?: number; workLimits?: Record<Phase, number> };
export type Config = Partial<Record<DifficultyLevel, Profile>>;
const { computeY } = engine;

export function normalWorkLimits(level: DifficultyLevel) {
  if (level === 3) return engine.Y_NORMAL_WORK_LIMITS;
  if (level === 4 && 'Y_LEVEL_FOUR_WORK_LIMITS' in engine) return parseWorkLimits(engine.Y_LEVEL_FOUR_WORK_LIMITS);
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const nonnegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function parseWorkLimits(value: unknown): WorkLimits {
  if (!isObject(value) || Object.keys(value).length !== phases.length ||
    !nonnegative(value.opening) || !nonnegative(value.midgame) || !nonnegative(value.endgame)) {
    throw new Error('Work limits must specify nonnegative integers for opening, midgame, endgame');
  }
  return { opening: value.opening, midgame: value.midgame, endgame: value.endgame };
}

export function parseConfig(value: unknown): Config {
  if (!isObject(value)) throw new Error('Config must map levels to overrides');
  const config: Config = {};
  for (const [key, profile] of Object.entries(value)) {
    const level = levels.find(item => String(item) === key);
    if (!level || !profiles[level] || !isObject(profile) ||
      Object.keys(profile).some(key => !['variant', 'timeBudgetMs', 'workLimits'].includes(key))) {
      throw new Error('Invalid level configuration');
    }
    const { variant, timeBudgetMs, workLimits } = profile;
    if (variant !== undefined && variant !== 'distance' && variant !== 'bridges') throw new Error('Invalid variant');
    if (timeBudgetMs !== undefined && (!nonnegative(timeBudgetMs) || timeBudgetMs === 0)) throw new Error('Invalid time budget');
    const changes: Profile = {};
    if (variant !== undefined) changes.variant = variant;
    if (timeBudgetMs !== undefined) changes.timeBudgetMs = timeBudgetMs;
    if (workLimits !== undefined) {
      changes.workLimits = parseWorkLimits(workLimits);
    }
    if (level < 3 && (variant !== undefined || workLimits !== undefined)) throw new Error(`N${level} does not accept search overrides`);
    config[level] = changes;
  }
  return config;
}

export const publicationPhase = (placements: number): Phase =>
  placements <= 2 ? 'opening' : placements < 32 ? 'midgame' : 'endgame';

export function decide(state: YState, level: DifficultyLevel, seed: number, config: Config, requestId: string) {
  const phase = publicationPhase(state.colocacoes);
  const override = config[level];
  const defaultTimeBudgetMs = profiles[level]?.timeBudgetMs;
  if (!defaultTimeBudgetMs) throw new Error(`Unavailable level N${level}`);
  const requestedTimeBudgetMs = override?.timeBudgetMs ?? defaultTimeBudgetMs;
  const timeBudgetMs = level === 4 ? Math.min(requestedTimeBudgetMs, defaultTimeBudgetMs)
    : level === 2 ? Math.min(requestedTimeBudgetMs, 1000) : requestedTimeBudgetMs;
  const request = { version: '1.0', gameId: 'y', requestId, state, level, mode: 'competitive', seed,
    timeBudgetMs: override?.timeBudgetMs } satisfies Parameters<typeof computeY>[0];
  const configuredWorkLimit = override?.workLimits?.[phase];
  const variant = override?.variant;
  const expectedWorkLimit = configuredWorkLimit ?? normalWorkLimits(level)?.[phase];
  const options = configuredWorkLimit === undefined && variant === undefined ? undefined : { workLimit: configuredWorkLimit, variant };
  const start = performance.now();
  const response = computeY(request, options);
  const latencyMs = performance.now() - start;
  if (response.requestId !== requestId || response.pedagogy?.errorCode || response.warnings?.some(w => /time.?out/i.test(w))) {
    throw new Error(`Engine error or timeout in ${requestId}`);
  }
  const move = response.bestMove;
  if (!move || !validMoveShape(move)) throw new Error(`Missing or malformed move in ${requestId}`);
  const next = aplicarJogada(state, move);
  if (next === state) throw new Error(`Illegal move in ${requestId}`);
  const { stats } = response;
  const reportedDeadline = 'deadlineReached' in stats ? stats.deadlineReached : undefined;
  const workLimit = 'workLimit' in stats ? stats.workLimit : undefined;
  const deadlineReached = typeof reportedDeadline === 'boolean' ? reportedDeadline : null;
  if (!Number.isFinite(stats.elapsedMs) || stats.elapsedMs < 0 || (level >= 3 && (!nonnegative(workLimit) ||
    (expectedWorkLimit !== undefined && workLimit !== expectedWorkLimit) || deadlineReached === null ||
    stats.phase !== phase || !nonnegative(stats.nodes) || stats.nodes > workLimit))) {
    throw new Error(`Invalid search telemetry in ${requestId}`);
  }
  const deadlineInferred = deadlineReached === null && level > 1 && stats.elapsedMs >= timeBudgetMs;
  const workLimitReached = workLimit !== undefined && stats.nodes === workLimit;
  const timeout = deadlineInferred || Math.max(latencyMs, stats.elapsedMs) > timeBudgetMs + 100;
  return { next, log: { action: actionCode(move), level, seat: state.jogadorAtual, placements: state.colocacoes,
    phase, seed, latencyMs, engineMs: stats.elapsedMs, nodes: stats.nodes ?? null, simulations: stats.simulations ?? null,
    deadlineReached, deadlineInferred, workLimitReached, timeout, timeBudgetMs, requestedTimeBudgetMs, workLimit,
    variant: level >= 3 ? variant ?? 'default' : null } };
}

function validMoveShape(move: YMove) {
  return move.type === 'swap' || (move.type === 'place' && typeof move.node === 'string');
}

export type Decision = ReturnType<typeof decide>['log'];

export function latencySummary(logs: Decision[]) {
  return Object.fromEntries([...new Set(logs.map(log => log.level))].map(level => {
    const decisions = logs.filter(log => log.level === level);
    const sorted = decisions.map(log => log.latencyMs).sort((a, b) => a - b);
    const p50 = quantile(sorted, .5);
    const p95 = quantile(sorted, .95);
    const max = sorted.at(-1)!;
    const timeBudgetMs = decisions[0]!.timeBudgetMs;
    return [level, {
      count: sorted.length, p50, p95, max, timeBudgetMs, withinBudgetPlus100: max <= timeBudgetMs + 100,
      nodes: decisions.reduce((sum, log) => sum + (log.nodes ?? 0), 0),
      deadlineHits: decisions.filter(log => log.deadlineReached).length,
      inferredHits: decisions.filter(log => log.deadlineInferred).length,
      workLimitHits: decisions.filter(log => log.workLimitReached).length,
      timeouts: decisions.filter(log => log.timeout).length,
    }];
  }));
}

export const quantile = (sorted: readonly number[], p: number) => sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)]!;

type MobileWorkSample = { count: number; stats: { nodes: number; deadlineReached: boolean; workLimit: number } };

function parseMobileWork(value: unknown): MobileWorkSample {
  if (!isObject(value) || !nonnegative(value.count) || !isObject(value.stats) || !nonnegative(value.stats.nodes) ||
    !nonnegative(value.stats.workLimit) || typeof value.stats.deadlineReached !== 'boolean') throw new Error('Invalid mobile observation');
  return { count: value.count, stats: { nodes: value.stats.nodes, workLimit: value.stats.workLimit,
    deadlineReached: value.stats.deadlineReached } };
}

export function mobileWork(observations: readonly MobileWorkSample[],
  normal: Readonly<WorkLimits>) {
  return Object.fromEntries(phases.map(phase => {
    const samples = observations.filter(sample => publicationPhase(sample.count) === phase).map(sample => sample.stats);
    if (samples.length < 8 || samples.some(sample => !nonnegative(sample.nodes) || sample.nodes > normal[phase] ||
      sample.workLimit !== normal[phase] || typeof sample.deadlineReached !== 'boolean')) throw new Error(`Invalid ${phase} calibration samples`);
    const tail = [...samples].sort((a, b) => a.nodes - b.nodes);
    const p10 = quantile(tail.map(sample => sample.nodes), .1);
    const deadlineHits = samples.filter(sample => sample.deadlineReached).length;
    const workLimitHits = samples.filter(sample => sample.nodes === sample.workLimit).length;
    const naturallyEnded = samples.filter(sample => !sample.deadlineReached && sample.nodes < sample.workLimit).length;
    const deadlineInTail = tail.some(sample => sample.nodes <= p10 && sample.deadlineReached);
    const reason = p10 === normal[phase] ? 'normal-limit' : deadlineInTail ? 'deadline-cutoff-in-bottom-decile' : 'conservative-stress';
    return [phase, { samples: samples.length, p10, normal: normal[phase], deadlineHits, workLimitHits, naturallyEnded, reason }];
  }));
}

export function pairedIntervals(winsPerPair: number[], seed: number) {
  const next = stream(String(seed), 'paired-bootstrap');
  const n = winsPerPair.length;
  const distribution = Array.from({ length: bootstrapSamples }, () => {
    let wins = 0;
    for (let i = 0; i < n; i++) wins += winsPerPair[Math.floor(next() / 2 ** 32 * n)]!;
    return wins / (2 * n);
  }).sort((a, b) => a - b);
  const interval = (coverage: number) => {
    const alpha = (1 - coverage) / 2;
    return [quantile(distribution, alpha), quantile(distribution, 1 - alpha)];
  };
  return { seed, samples: bootstrapSamples, ci9834: interval(.9834), ci95: interval(.95) };
}

export const host = () => ({
  runtime: `Bun ${Bun.version}`, platform: platform(), release: release(), cpu: cpus()[0]?.model,
  logicalCpus: cpus().length, availableParallelism: availableParallelism(),
});

export async function engineHash() {
  const build = await Bun.build({
    entrypoints: ['src/games/y/ai/engine.ts'],
    target: 'bun',
    minify: true,
  });
  const output = build.outputs[0];
  if (!build.success || !output || build.outputs.length !== 1) throw new Error('Cannot fingerprint engine bundle');
  return sha256(await output.text());
}

export async function workerHash() {
  const build = await Bun.build({ entrypoints: ['src/games/y/ai/y.worker.ts'], target: 'browser',
    format: 'esm', splitting: false, minify: true, sourcemap: 'linked' });
  const script = build.outputs.find(output => output.kind === 'entry-point');
  if (!build.success || !script) throw new Error('Cannot fingerprint browser worker');
  return sha256(new Uint8Array(await script.arrayBuffer()));
}

export async function arenaHash() {
  const files = ['scripts/y-arena.ts', 'scripts/y-arena-runtime.ts', 'scripts/y-arena-data.ts', 'scripts/y-arena-oracle.ts',
    'scripts/y-mobile-budget.ts', 'scripts/y-mobile-scope.py', 'scripts/run-browser-gate.ts'];
  return sha256(json(await Promise.all(files.map(async file => [file, sha256(await readFile(file))]))));
}

export const manifestPath = 'artifacts/y-arena/commitments/n3-ready.json';
export type Receipt = { sha256: string; length: number };
export async function readManifest() {
  const bytes = await readFile(manifestPath, 'utf8');
  const manifest: { lots: Record<string, Receipt>; sources: Record<string, string>; mastersCommitment: string } = JSON.parse(bytes);
  if (sha256(await readFile(resolve(dirname(manifestPath), 'initial.json'))) !== manifest.mastersCommitment) {
    throw new Error('Master commitment file changed');
  }
  for (const [file, hash] of Object.entries(manifest.sources)) {
    if (sha256(await readFile(file)) !== hash) throw new Error(`Committed generator changed: ${file}`);
  }
  return { manifest, hash: sha256(bytes) };
}

export type Frozen = {
  schema: 1;
  attempt: string;
  engineSha256: string;
  arenaSha256: string;
  frozenAt: string;
  manifestSha256: string;
  openingTieTolerance: 0;
  normal: Config;
  reduced: Config;
  mobileEvidenceSha256: string;
  workerSha256?: string;
  mobileByLevel?: Partial<Record<DifficultyLevel, { sha256: string; ratio: number; percent: number; calibration: ReturnType<typeof mobileWork> }>>;
  lots: Record<string, Receipt>;
};

export async function writeFreeze(attempt: string, normal: Config, reduced: Config, mobileEvidence: string[], path: string) {
  if (!/^n[3-5]-a[1-3]$/.test(attempt)) throw new Error('Invalid release/attempt');
  if (mobileEvidence.length !== (attempt.startsWith('n4-') ? 2 : 1)) {
    throw new Error('Supply separate N3 and N4 mobile reports for an N4 freeze, or one report for other releases');
  }
  const { manifest, hash } = await readManifest();
  const lots = Object.fromEntries(Object.entries(manifest.lots).filter(([id]) => id.startsWith(attempt + '-')));
  if (!Object.keys(lots).length) throw new Error('No reserved lots for attempt');
  const engineSha256 = await engineHash();
  const arenaSha256 = await arenaHash();
  const evidence = await Promise.all(mobileEvidence.map(async file => {
    const bytes = await readFile(file);
    const report: unknown = JSON.parse(bytes.toString('utf8'));
    return { sha256: sha256(bytes), report };
  }));
  const frozen: Frozen = { schema: 1, attempt, engineSha256, manifestSha256: hash, arenaSha256,
    frozenAt: new Date().toISOString(), openingTieTolerance: 0, normal, reduced,
    mobileEvidenceSha256: evidence.length === 1 ? evidence[0]!.sha256 : sha256(json(evidence.map(item => item.sha256).sort())), lots };
  if (attempt.startsWith('n4-')) {
    frozen.workerSha256 = await workerHash();
    frozen.mobileByLevel = {};
    for (const { report, sha256: evidenceHash } of evidence) {
      if (!isObject(report)) throw new Error('Invalid mobile development report');
      const { level, ratio, percent, observations } = report;
      if ((level !== 3 && level !== 4) || frozen.mobileByLevel[level] || report.reservation !== null ||
        report.workerSha256 !== frozen.workerSha256 || report.arenaSha256 !== arenaSha256 || report.engineSha256 !== engineSha256 ||
        typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio < 3.5 || ratio > 4.5 || typeof percent !== 'number' || !Number.isFinite(percent) || percent < 5 || percent > 80 ||
        !Array.isArray(observations) || observations.length !== 24 || report.passed !== true ||
        typeof report.p95 !== 'number' || !Number.isFinite(report.p95) || report.p95 >= 2000 || report.p95 < 0 ||
        report.timeBudgetMs !== profiles[level]?.timeBudgetMs) throw new Error('Invalid mobile development evidence');
      const defaults = normalWorkLimits(level);
      if (!defaults) throw new Error(`Missing N${level} normal work limits`);
      const calibration = mobileWork(observations.map(parseMobileWork), defaults);
      const normalProfile = normal[level];
      const reducedProfile = reduced[level];
      for (const profile of [normalProfile, reducedProfile]) {
        if (profile?.variant !== undefined ||
          (profile?.timeBudgetMs ?? profiles[level]?.timeBudgetMs) !== profiles[level]?.timeBudgetMs) {
          throw new Error(`N${level} freeze must use the browser worker's time budget and variant`);
        }
      }
      for (const phase of phases) {
        if ((normalProfile?.workLimits?.[phase] ?? defaults[phase]) !== defaults[phase] ||
          (reducedProfile?.workLimits?.[phase] ?? defaults[phase]) !== calibration[phase]?.p10) {
          throw new Error(`N${level} ${phase} limits differ from the calibrated worker budgets`);
        }
      }
      frozen.mobileByLevel[level] = { sha256: evidenceHash, ratio, percent, calibration };
    }
  }
  if (await engineHash() !== engineSha256 || await arenaHash() !== arenaSha256 ||
    (frozen.workerSha256 && await workerHash() !== frozen.workerSha256)) throw new Error('Candidate changed while freezing');
  await writeFile(path, json(frozen), { flag: 'wx' });
  return frozen;
}

export async function readReserved(directory: string, id: string, freezePath: string, fingerprint: string,
  profile: 'normal' | 'reduced' | 'mobile' = 'normal', mobileWorkerSha256?: string) {
  const { manifest, hash } = await readManifest();
  const freezeText = await readFile(freezePath, 'utf8');
  const frozen: Frozen = JSON.parse(freezeText);
  const published = manifest.lots[id];
  const receipt = frozen.lots[id];
  if (frozen.schema !== 1 || frozen.openingTieTolerance !== 0 || !/^n[3-5]-a[1-3]$/.test(frozen.attempt) ||
    !/^[0-9a-f]{64}$/.test(frozen.mobileEvidenceSha256) || frozen.engineSha256 !== fingerprint ||
    frozen.manifestSha256 !== hash || frozen.arenaSha256 !== await arenaHash() || !id.startsWith(frozen.attempt + '-') ||
    (profile === 'mobile' && (!mobileWorkerSha256 || mobileWorkerSha256 !== frozen.workerSha256 || !id.endsWith('-tactics'))) ||
    !published || !receipt || published.sha256 !== receipt.sha256 || published.length !== receipt.length) {
    throw new Error('Frozen candidate does not match the engine and reserved commitment');
  }
  const checkout = await realpath('.');
  const privateDir = await realpath(directory);
  if (privateDir === checkout || privateDir.startsWith(checkout + sep)) throw new Error('Reserved files must stay outside the checkout');
  const freezeSha256 = sha256(freezeText);
  const configuration = (profile === 'reduced' || id.endsWith('-reduced')) ? frozen.reduced : frozen.normal;
  const config = parseConfig(configuration);
  const path = resolve(privateDir, id + '.json');
  if (await realpath(path) !== path) throw new Error('Reserved lot must be a regular path in the evaluator directory');
  const marker = resolve(privateDir, frozen.attempt + '-frozen.sha256');
  try {
    await writeFile(marker, freezeSha256 + '\n', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (!(error instanceof Error) || !('code' in error) || error.code !== 'EEXIST') throw error;
    if ((await readFile(marker, 'utf8')).trim() !== freezeSha256) {
      throw new Error('Attempt already used with a different freeze');
    }
  }
  const evaluation = profile === 'normal' ? id : `${id}-${profile}`;
  const claim = resolve(privateDir, evaluation + '-started.sha256');
  const bytes = await readFile(path);
  if (sha256(bytes) !== receipt.sha256) throw new Error('Reserved lot failed SHA-256 verification');
  const lot: { id: string; data: unknown[]; bootstrapSeed: number } = JSON.parse(bytes.toString('utf8'));
  if (lot.id !== id || !Array.isArray(lot.data) || lot.data.length !== receipt.length ||
    !nonnegative(lot.bootstrapSeed) || lot.bootstrapSeed >= 2 ** 32) throw new Error('Invalid reserved lot shape');
  await writeFile(claim, freezeSha256 + '\n', { flag: 'wx', mode: 0o600 });
  return { lot, config, freezeSha256, lotSha256: receipt.sha256 };
}
