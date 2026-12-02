import { randomBytes } from 'node:crypto';
import { readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { archiveRulesSource, archiveSource, geometrySource, replayArchive } from './y-external-archive';
import { canonical, isReserved, json, pairSeeds, replay, sha256, strata, stratifiedPairs, stream } from './y-arena-data';
import { oracle, validateTactic, type TacticalCase } from './y-arena-oracle';

const publicDir = 'artifacts/y-arena/commitments';
const privateDir = await realpath(process.argv[2] ?? '');
const checkout = await realpath('.');
if (privateDir === checkout || privateDir.startsWith(checkout + sep) || ((await stat(privateDir)).mode & 0o077)) {
  throw new Error('Supply a restricted evaluator directory outside the checkout');
}

async function writeOnce(path: string, value: unknown, mode: number) {
  const bytes = json(value);
  try {
    await writeFile(path, bytes, { flag: 'wx', mode });
  } catch (error) {
    if (!(error instanceof Error) || !('code' in error) || error.code !== 'EEXIST' ||
      await readFile(path, 'utf8') !== bytes) throw error;
  }
  return sha256(bytes);
}

const originalPath = join(publicDir, 'n3-ready.json');
const originalBytes = await readFile(originalPath);
const original: { lots: Record<string, { sha256: string; length: number }> } = JSON.parse(originalBytes.toString('utf8'));
const positions = new Set<string>();
const seeds = new Set<number>();
function addSeed(seed: number) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff || seeds.has(seed)) throw new Error('Invalid or overlapping seed');
  seeds.add(seed);
}
for (const [id, receipt] of Object.entries(original.lots)) {
  const bytes = await readFile(join(privateDir, id + '.json'));
  if (sha256(bytes) !== receipt.sha256) throw new Error(`Original commitment differs: ${id}`);
  const lot: { id: string; bootstrapSeed: number; data: { seed: number; prefix?: string[]; actions?: string[] }[] } =
    JSON.parse(bytes.toString('utf8'));
  if (lot.id !== id || lot.data.length !== receipt.length) throw new Error(`Invalid original lot: ${id}`);
  addSeed(lot.bootstrapSeed);
  for (const item of lot.data) {
    if (item.seed < 2 ** 31) throw new Error('Original seed outside reserved partition');
    addSeed(item.seed);
    const actions = item.prefix ?? item.actions;
    if (!actions) throw new Error('Missing original position');
    if (!actions.length) continue; // Empty-board experiments deliberately share their initial position.
    const key = canonical(replay(actions));
    if (positions.has(key) || !isReserved(key)) throw new Error('Overlapping or non-reserved original position');
    positions.add(key);
  }
}
const originalCounts = { lots: Object.keys(original.lots).length, positions: positions.size, seeds: seeds.size };

const privateMasterPath = join(privateDir, 'n5-external-master.json');
if (!await Bun.file(privateMasterPath).exists()) {
  await writeOnce(privateMasterPath, { master: randomBytes(32).toString('hex'), sealedAt: new Date().toISOString() }, 0o600);
}
const masterBytes = await readFile(privateMasterPath);
const { master, sealedAt }: { master: string; sealedAt: string } = JSON.parse(masterBytes.toString('utf8'));
if (!/^[a-f0-9]{64}$/.test(master) || !Number.isFinite(Date.parse(sealedAt))) throw new Error('Invalid private master');
const nextBootstrap = stream(master, 'external bootstrap');
function bootstrapSeed(reserved: boolean) {
  let seed: number;
  do seed = nextBootstrap(); while (seeds.has(seed) || (seed >= 2 ** 31) !== reserved);
  addSeed(seed);
  return seed;
}

const archive = await replayArchive(join(privateDir, 'boardspace-sources'));
const categories = ['win', 'block', 'fork'] as const;
const gamePool = [...archive.games].sort((a, b) =>
  sha256(master + a.file).localeCompare(sha256(master + b.file)));
const archiveCandidates = gamePool.flatMap(game => game.states.flatMap((state, index) => {
  const key = canonical(state);
  if (!isReserved(key) || positions.has(key)) return [];
  const correct = oracle(state, categories);
  if (correct.win?.length !== 1) delete correct.win;
  return [{ key, correct, actions: game.actions.slice(0, index), game: game.file, sha256: game.sha256 }];
}));
const lots: Record<string, { sha256: string; length: number }> = {};
for (const attempt of ['n5-a1', 'n5-a2', 'n5-a3']) {
  const referenceId = attempt + '-reference';
  const referenceSeed = bootstrapSeed(true);
  const pairs = stratifiedPairs(`${master}:${referenceId}`, strata, true, positions, seeds);
  lots[referenceId] = {
    sha256: await writeOnce(join(privateDir, referenceId + '.json'), { id: referenceId, bootstrapSeed: referenceSeed, data: pairs }, 0o600),
    length: pairs.length,
  };

  const archiveId = attempt + '-archive';
  const archiveSeed = bootstrapSeed(true);
  const tacticSeeds = pairSeeds(`${master}:${archiveId}`, categories.length, true, seeds);
  const tests = (['block', 'win', 'fork'] as const).map((category, index) => {
    const source = archiveCandidates.find(item => !positions.has(item.key) && item.correct[category]);
    const correct = source?.correct[category];
    if (!source || !correct) throw new Error(`Insufficient distinct archive positions for ${category}`);
    const test: TacticalCase = { category, correct, actions: source.actions, seed: tacticSeeds[index]! };
    validateTactic(test);
    positions.add(source.key);
    return { ...test, provenance: { kind: 'archive', game: source.game, sha256: source.sha256, actions: source.actions.length } };
  });
  lots[archiveId] = {
    sha256: await writeOnce(join(privateDir, archiveId + '.json'), { id: archiveId, bootstrapSeed: archiveSeed, data: tests }, 0o600),
    length: tests.length,
  };
}

const development = { id: 'n5-reference-development', bootstrapSeed: bootstrapSeed(false),
  data: stratifiedPairs(`${master}:development`, strata, false, positions, seeds) };
const developmentSha256 = await writeOnce(join(privateDir, development.id + '.json'), development, 0o600);
const files = ['scripts/y-external-archive.ts', 'scripts/y-external-seal.ts', 'scripts/y-arena-data.ts',
  'scripts/y-arena-oracle.ts', 'src/games/y/board.ts', 'src/games/y/logic.ts'];
const manifest = {
  schema: 1, sealedAt, originalManifestSha256: sha256(originalBytes), masterSha256: sha256(masterBytes),
  sources: Object.fromEntries(await Promise.all(files.map(async file => [file, sha256(await readFile(file))]))),
  archive: {
    sources: [archiveSource, geometrySource, archiveRulesSource],
    graph: archive.graph, originals: archive.originals,
    completeGamesVerified: archive.games.length, rejectedGames: archive.rejected.length,
    corpusSha256: sha256(json(archive.games.map(({ file, sha256 }) => ({ file, sha256 })))),
    casesPerAttempt: { win: 1, block: 1, fork: 1 }, continuations: 0,
  },
  originalCounts,
  options: { strata, prefixPartition: 'original arena canonical partition', seeds: 'reserved upper half, development lower half',
    bootstrapSamples: 20_000, coverage: 0.9834, openingTieTolerance: 0 },
  lots,
  development: { id: development.id, sha256: developmentSha256, length: development.data.length },
};
const manifestSha256 = await writeOnce(join(publicDir, 'n5-external-ready.json'), manifest, 0o644);
console.log(json({ manifestSha256, lots, archive: manifest.archive, originalCounts }));
