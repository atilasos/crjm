import { appendFileSync, readFileSync } from 'node:fs';
import { describeEngine, openEngine, checkServer } from '../../../scripts/atari-go-matches/engines.mjs';
import { playGame } from '../../../scripts/atari-go-matches/play.mjs';
import { fileHash } from '../../../scripts/atari-go-matches/openings.mjs';

const [configFile, endpoint, sims, leaf, offset, count, output, ...opponents] = process.argv.slice(2);
const config = JSON.parse(readFileSync(configFile));
const manifest = 'artifacts/atari-go-2027/arena/development.json';
const pool = JSON.parse(readFileSync(manifest));
if (pool.partition !== 'development') throw new Error('Expected development pool');
const openings = pool.openings.slice(Number(offset), Number(offset) + Number(count));
if (openings.length !== Number(count)) throw new Error('Incomplete opening slice');
const candidate = describeEngine('c6', config);
candidate.identity.endpoint = endpoint;
candidate.identity.health.model = '/models/weights.pt';
Object.assign(candidate.identity.health, { targetSims: Number(sims), leafTactics: leaf === '1' });
for (const opponent of opponents) {
  const descriptor = describeEngine(opponent === 'baseline' ? 'c6' : opponent, config);
  if (opponent === 'baseline') {
    descriptor.id = 'baseline';
    // The first candidate used the same weights and the original 400-simulation image.
    descriptor.identity.files = [];
    descriptor.identity.image = 'sha256:482e1344a9e810ddf1d7a76422977fa8bbcf3b87c53d61463e7d46cb2956a099';
  }
  const header = { phase: 'development', match: opponent, engines: [candidate, descriptor],
                   openingsSha256: fileHash(manifest), offset: Number(offset), count: openings.length };
  appendFileSync(output, JSON.stringify(header) + '\n');
  const engines = [await openEngine(candidate), await openEngine(descriptor)];
  try {
    for (const opening of openings) {
      for (const color of [1, 2]) {
        const game = await playGame(header, engines, opening, color);
        await checkServer(candidate.identity);
        if (descriptor.kind === 'http') await checkServer(descriptor.identity);
        appendFileSync(output, JSON.stringify(game) + '\n');
        if (game.invalid) throw new Error(JSON.stringify(game.invalid));
        console.log(opponent, opening.position.slice(0, 7), color, game.result, game.plies);
      }
    }
  } finally {
    for (const engine of engines) await engine.close?.();
  }
}
