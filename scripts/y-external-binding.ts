import { readFile } from 'node:fs/promises';
import { bootstrapSamples, json, sha256, strata } from './y-arena-data';
import { referenceConfig } from './y-external-reference';

export const externalManifestPath = 'artifacts/y-arena/commitments/n5-external-ready.json';
export const referenceFreezePath = 'artifacts/y-arena/dev-n5-external/reference-freeze.json';
export const qualificationPath = 'artifacts/y-arena/dev-n5-external/qualification.json';

export type ExternalReceipt = { length: number; sha256: string };
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
export const isDigest = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

export function receipt(value: unknown, length: number): ExternalReceipt {
  if (!isRecord(value) || value.length !== length || !isDigest(value.sha256)) {
    throw new Error('Invalid external lot receipt');
  }
  return { length, sha256: value.sha256 };
}

async function verifySources(value: unknown, expected: readonly string[]) {
  if (!isRecord(value) || Object.keys(value).length !== expected.length) throw new Error('Invalid external source list');
  for (const file of expected) {
    if (value[file] !== sha256(await readFile(file))) throw new Error(`External source changed: ${file}`);
  }
}

export async function readExternalManifest() {
  const bytes = await readFile(externalManifestPath);
  const manifest: unknown = JSON.parse(bytes.toString('utf8'));
  if (!isRecord(manifest) || manifest.schema !== 1 || typeof manifest.sealedAt !== 'string' ||
    !Number.isFinite(Date.parse(manifest.sealedAt)) || !isRecord(manifest.lots) || !isRecord(manifest.archive) ||
    !isRecord(manifest.archive.graph) || manifest.archive.graph.nodes !== 93 || manifest.archive.graph.edges !== 252 ||
    !Array.isArray(manifest.archive.originals) || manifest.archive.originals.length !== 2 ||
    !isRecord(manifest.options) || json(manifest.options.strata) !== json(strata) ||
    manifest.options.bootstrapSamples !== bootstrapSamples || manifest.options.coverage !== 0.9834 ||
    manifest.options.openingTieTolerance !== 0 ||
    manifest.originalManifestSha256 !== sha256(await readFile('artifacts/y-arena/commitments/n3-ready.json')) ||
    !isRecord(manifest.development) || manifest.development.id !== 'n5-reference-development') {
    throw new Error('Invalid external manifest');
  }
  await verifySources(manifest.sources, [
    'scripts/y-external-archive.ts', 'scripts/y-external-seal.ts', 'scripts/y-arena-data.ts',
    'scripts/y-arena-oracle.ts', 'src/games/y/board.ts', 'src/games/y/logic.ts',
  ]);
  const lots: Record<string, ExternalReceipt> = {};
  for (const attempt of ['n5-a1', 'n5-a2', 'n5-a3']) {
    lots[attempt + '-reference'] = receipt(manifest.lots[attempt + '-reference'], 50);
    lots[attempt + '-archive'] = receipt(manifest.lots[attempt + '-archive'], 3);
  }
  const digests = Object.values(lots).map(lot => lot.sha256);
  if (Object.keys(manifest.lots).length !== Object.keys(lots).length || new Set(digests).size !== digests.length) {
    throw new Error('Invalid external attempt inventory');
  }
  return { sha256: sha256(bytes), sealedAt: manifest.sealedAt, lots,
    development: { id: manifest.development.id, ...receipt(manifest.development, 50) } };
}

export async function readReferenceFreeze() {
  const bytes = await readFile(referenceFreezePath);
  const definition: unknown = JSON.parse(bytes.toString('utf8'));
  if (!isRecord(definition) || definition.schema !== 1 || definition.algorithm !== 'External UCT/RAVE' ||
    typeof definition.frozenAt !== 'string' || !Number.isFinite(Date.parse(definition.frozenAt)) ||
    !isRecord(definition.configuration) || json(definition.configuration) !== json(referenceConfig) ||
    referenceConfig.simulations < 2000) throw new Error('Invalid frozen UCT/RAVE reference');
  await verifySources(definition.sources, ['scripts/y-external-reference.ts', 'src/games/y/board.ts']);
  return { sha256: sha256(bytes), frozenAt: definition.frozenAt, simulations: referenceConfig.simulations };
}

export async function externalBinding(attempt: string) {
  if (!/^n5-a[1-3]$/.test(attempt)) throw new Error('Invalid external attempt');
  const [manifest, reference, bytes] = await Promise.all([
    readExternalManifest(), readReferenceFreeze(), readFile(qualificationPath),
  ]);
  const report: unknown = JSON.parse(bytes.toString('utf8'));
  if (!isRecord(report) || report.schema !== 1 || report.kind !== 'development-qualification' ||
    report.referenceSha256 !== reference.sha256 || report.manifestSha256 !== manifest.sha256 ||
    report.developmentSha256 !== manifest.development.sha256 || report.simulations !== reference.simulations ||
    report.opponent !== 2 || report.games !== 100 || report.pairs !== 50 || report.invalidGames !== 0 ||
    report.timeouts !== 0 || !isDigest(report.traceSha256) || !isDigest(report.opponentEngineSha256) ||
    !Array.isArray(report.winsPerPair) ||
    report.winsPerPair.length !== 50 || report.winsPerPair.some(value => value !== 0 && value !== 1 && value !== 2) ||
    typeof report.startedAt !== 'string' || !Number.isFinite(Date.parse(report.startedAt)) ||
    Date.parse(report.startedAt) < Math.max(Date.parse(reference.frozenAt), Date.parse(manifest.sealedAt)) ||
    report.passed !== true || !isRecord(report.selfTest) || report.selfTest.completeGames !== 128 ||
    report.selfTest.archiveVictories !== 2 || report.selfTest.pieAccepted !== true ||
    report.selfTest.pieDeclined !== true || report.selfTest.deterministic !== true) throw new Error('Reference qualification evidence differs');
  const wins = report.winsPerPair.reduce((sum: number, value: number) => sum + value, 0);
  if (wins < 60 || report.wins !== wins) throw new Error('Reference needs at least 60 wins in 100 development games');
  const lots = Object.fromEntries(Object.entries(manifest.lots).filter(([id]) => id.startsWith(attempt + '-')));
  return { manifestSha256: manifest.sha256, referenceSha256: reference.sha256, qualificationSha256: sha256(bytes), lots };
}
