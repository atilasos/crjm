import { cpus, availableParallelism, platform, release } from 'node:os';
import { readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { computeY, Y_DIFFICULTIES } from '../src/games/y/ai/engine';
import { aplicarJogada } from '../src/games/y/logic';
import type { YMove, YState } from '../src/games/y/types';
import type { DifficultyLevel } from '../src/ai-core/types';
import { actionCode, bootstrapSamples, json, sha256, stream } from './y-arena-data';

export const levels: readonly DifficultyLevel[] = [1, 2, 3, 4, 5];
export const profiles: Partial<Record<DifficultyLevel, { timeBudgetMs: number }>> = Y_DIFFICULTIES;
const phases = ['opening', 'midgame', 'endgame'] as const;
type Phase = typeof phases[number];
export type EngineOptions = { workLimit?: number; variant?: 'distance' | 'bridges' };
type Profile = Omit<EngineOptions, 'workLimit'> & { timeBudgetMs?: number; workLimits?: Record<Phase, number> };
export type Config = Partial<Record<DifficultyLevel, Profile>>;
const runEngine: (request: Parameters<typeof computeY>[0], options?: EngineOptions) => ReturnType<typeof computeY> = computeY;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const nonnegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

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
    const changes: Profile = { variant, timeBudgetMs };
    if (workLimits !== undefined) {
      if (!isObject(workLimits) || Object.keys(workLimits).length !== phases.length ||
        !nonnegative(workLimits.opening) || !nonnegative(workLimits.midgame) || !nonnegative(workLimits.endgame)) {
        throw new Error('Work limits must specify nonnegative integers for opening, midgame, endgame');
      }
      changes.workLimits = { opening: workLimits.opening, midgame: workLimits.midgame, endgame: workLimits.endgame };
    }
    config[level] = changes;
  }
  return config;
}

export const publicationPhase = (placements: number): Phase =>
  placements <= 2 ? 'opening' : placements < 32 ? 'midgame' : 'endgame';

export function decide(state: YState, level: DifficultyLevel, seed: number, config: Config, requestId: string) {
  const phase = publicationPhase(state.colocacoes);
  const override = config[level];
  const timeBudgetMs = override?.timeBudgetMs ?? profiles[level]?.timeBudgetMs;
  if (!timeBudgetMs) throw new Error(`Unavailable level N${level}`);
  const request = { version: '1.0', gameId: 'y', requestId, state, level, mode: 'competitive', seed,
    timeBudgetMs: override?.timeBudgetMs } satisfies Parameters<typeof computeY>[0];
  const start = performance.now();
  const response = runEngine(request, { workLimit: override?.workLimits?.[phase], variant: override?.variant });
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
  const workLimit = 'workLimit' in stats ? stats.workLimit : override?.workLimits?.[phase];
  const deadlineReached = typeof reportedDeadline === 'boolean' ? reportedDeadline : null;
  if (level >= 3 && override?.workLimits && workLimit !== override.workLimits[phase]) {
    throw new Error(`Engine ignored the configured work limit in ${requestId}`);
  }
  return { next, log: { action: actionCode(move), level, seat: state.jogadorAtual, placements: state.colocacoes,
    phase, seed, latencyMs, engineMs: stats.elapsedMs, nodes: stats.nodes ?? null, simulations: stats.simulations ?? null,
    deadlineReached, deadlineInferred: deadlineReached === null && stats.elapsedMs >= timeBudgetMs, timeBudgetMs, workLimit } };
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
    }];
  }));
}

const quantile = (sorted: number[], p: number) => sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)]!;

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

async function arenaHash() {
  const files = ['scripts/y-arena.ts', 'scripts/y-arena-runtime.ts'];
  return sha256(json(await Promise.all(files.map(async file => sha256(await readFile(file))))));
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
  lots: Record<string, Receipt>;
};

export async function writeFreeze(attempt: string, normal: Config, reduced: Config, mobileEvidence: string, path: string) {
  if (!/^n[3-5]-a[1-3]$/.test(attempt)) throw new Error('Invalid release/attempt');
  const { manifest, hash } = await readManifest();
  const lots = Object.fromEntries(Object.entries(manifest.lots).filter(([id]) => id.startsWith(attempt + '-')));
  if (!Object.keys(lots).length) throw new Error('No reserved lots for attempt');
  const frozen: Frozen = { schema: 1, attempt, engineSha256: await engineHash(), manifestSha256: hash,
    arenaSha256: await arenaHash(), frozenAt: new Date().toISOString(), openingTieTolerance: 0, normal, reduced, mobileEvidenceSha256: sha256(await readFile(mobileEvidence)), lots };
  await writeFile(path, json(frozen), { flag: 'wx' });
  return frozen;
}

export async function readReserved(directory: string, id: string, freezePath: string, fingerprint: string, reduced = false) {
  const { manifest, hash } = await readManifest();
  const freezeText = await readFile(freezePath, 'utf8');
  const frozen: Frozen = JSON.parse(freezeText);
  const published = manifest.lots[id];
  const receipt = frozen.lots[id];
  if (frozen.schema !== 1 || frozen.openingTieTolerance !== 0 || !/^n[3-5]-a[1-3]$/.test(frozen.attempt) ||
    !/^[0-9a-f]{64}$/.test(frozen.mobileEvidenceSha256) || frozen.engineSha256 !== fingerprint ||
    frozen.manifestSha256 !== hash || frozen.arenaSha256 !== await arenaHash() || !id.startsWith(frozen.attempt + '-') ||
    !published || !receipt || published.sha256 !== receipt.sha256 || published.length !== receipt.length) {
    throw new Error('Frozen candidate does not match the engine and reserved commitment');
  }
  const checkout = await realpath('.');
  const privateDir = await realpath(directory);
  if (privateDir === checkout || privateDir.startsWith(checkout + sep)) throw new Error('Reserved files must stay outside the checkout');
  const freezeSha256 = sha256(freezeText);
  const bytes = await readFile(resolve(privateDir, id + '.json'), 'utf8');
  if (sha256(bytes) !== receipt.sha256) throw new Error('Reserved lot failed SHA-256 verification');
  const lot: { id: string; data: unknown[]; bootstrapSeed: number } = JSON.parse(bytes);
  if (lot.id !== id || lot.data.length !== receipt.length) throw new Error('Invalid reserved lot shape');
  const configuration = (reduced || id.endsWith('-reduced')) ? frozen.reduced : frozen.normal;
  const config = parseConfig(configuration);
  const marker = resolve(privateDir, frozen.attempt + '-frozen.sha256');
  try {
    await writeFile(marker, freezeSha256 + '\n', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (!(error instanceof Error) || !('code' in error) || error.code !== 'EEXIST') throw error;
    if ((await readFile(marker, 'utf8')).trim() !== freezeSha256) {
      throw new Error('Attempt already used with a different freeze');
    }
  }
  const evaluation = reduced ? id + '-reduced' : id;
  const claim = resolve(privateDir, evaluation + '-started.sha256');
  await writeFile(claim, freezeSha256 + '\n', { flag: 'wx', mode: 0o600 });
  return { lot, config, freezeSha256 };
}
