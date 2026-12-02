import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { automorphisms, bootstrapSamples, emptyPairs, json, pairSeeds, sha256, strata, stratifiedPairs, stream } from './y-arena-data';
import { categories, generateTactics, tacticsPerCategory } from './y-arena-oracle';

const privateDir = await realpath(process.argv[2] ?? '');
const checkout = await realpath('.');
if (privateDir === checkout || privateDir.startsWith(checkout + sep)) {
  throw new Error('Keep master seeds and reserved lots outside the checkout');
}
const publicDir = resolve('artifacts/y-arena/commitments');
const initialText = await readFile(resolve(publicDir, 'initial.json'), 'utf8');
const initial: { seeds: Record<string, string> } = JSON.parse(initialText);
const masters: Record<string, string> = JSON.parse(await readFile(resolve(privateDir, 'masters.json'), 'utf8'));
const positions = new Set<string>();
const seeds = new Set<number>();
const commitments: Record<string, { sha256: string; length: number }> = {};
const files = ['scripts/y-arena-data.ts', 'scripts/y-arena-oracle.ts', 'scripts/y-arena-commit.ts',
  'src/games/y/board.ts', 'src/games/y/logic.ts'];
const sources = Object.fromEntries(await Promise.all(files.map(async file => [file, sha256(await readFile(file))])));
for (const [id, commitment] of Object.entries(initial.seeds)) {
  const master = masters[id];
  if (!master || !/^[0-9a-f]{64}$/.test(master) || sha256(master) !== commitment) {
    throw new Error(`Master seed commitment mismatch for ${id}`);
  }
  const bootstrapSeed = stream(master, 'bootstrap')();
  const data = id.endsWith('-tactics')
    ? generateTactics(master, positions, seeds)
    : id.endsWith('-empty')
      ? pairSeeds(master, emptyPairs, true, seeds).map(seed => ({ prefix: [], seed }))
      : stratifiedPairs(master, strata, true, positions, seeds);
  const bytes = json({ id, bootstrapSeed, data });
  const path = resolve(privateDir, id + '.json');
  // Existing files must match the receipt exactly when regenerating from the master seeds.
  const existing = await Bun.file(path).exists();
  if (existing && await readFile(path, 'utf8') !== bytes) throw new Error(`Existing receipt differs for ${id}`);
  if (!existing) await writeFile(path, bytes, { flag: 'wx', mode: 0o600 });
  commitments[id] = { sha256: sha256(bytes), length: data.length };
}
await mkdir(publicDir, { recursive: true });
const manifest = {
  schema: 1,
  hash: 'SHA-256 of exact UTF-8 bytes including trailing newline',
  mastersCommitment: sha256(initialText),
  sources,
  options: {
    strata, emptyPairs, tacticsPerCategory, categories, bootstrapSamples, automorphisms: automorphisms.length,
    prefixPartition: 'reserved iff first byte of SHA-256 of canonical key is >= 128',
    pairSeedPartition: 'reserved iff uint32 seed is >= 2^31',
    openingTieTolerance: 0,
    thresholds: { 'n2-n1': 0.6, 'n3-n2': 0.75, 'n4-n3': 0.6, 'n5-n4': 0.6 },
    intervals: [0.9834, 0.95],
  },
  lots: commitments,
};
const readyPath = resolve(publicDir, 'n3-ready.json');
const bytes = json(manifest);
if (await Bun.file(readyPath).exists()) {
  if (await readFile(readyPath, 'utf8') !== bytes) throw new Error('Published commitment differs');
} else {
  await writeFile(readyPath, bytes, { flag: 'wx' });
}
console.log(`Verified and committed ${Object.keys(commitments).length} lots, ${positions.size} distinct positions and ${seeds.size} distinct seeds.`);
