import { readFileSync } from 'node:fs';
import { play, replay } from '../../../scripts/atari-go-matches/referee.mjs';

const file = 'artifacts/atari-go-2027/arena/development.json';
const pool = JSON.parse(readFileSync(file, 'utf8'));
if (pool.partition !== 'development') throw new Error('Expected development pool');
const samples = [
  ...Array.from({ length: 5 }, () => ({ moves: [], kind: 'empty' })),
  ...pool.openings.slice(64, 76).map(({ moves }) => ({ moves, kind: 'opening' })),
  { moves: [74, 3, 11, 42, 75, 8, 50, 47, 58, 9, 77, 63, 51, 48, 46, 53, 7, 17, 14, 60, 61, 13, 78],
    kind: 'seven-ply' },
];

async function request(endpoint, { moves, kind }) {
  const { board, side, lastMove } = replay(moves);
  const started = performance.now();
  const response = await fetch(endpoint + '/move', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(2500),
    body: JSON.stringify({ board: Array.from(board), toPlay: side, lastMove,
      rulesVersion: 'crjm-2027', timeBudgetMs: 2000 }),
  });
  const result = await response.json();
  const ms = performance.now() - started;
  if (!response.ok || ms > 2500) throw new Error(JSON.stringify({ kind, response: result, ms }));
  play(replay(moves), result.move);
  if (kind === 'seven-ply' && (result.move !== 16 || result.stats.capturePlies !== 7)) {
    throw new Error(JSON.stringify(result));
  }
  return { kind, moves, ms, ...result };
}

for (const port of process.argv.slice(2)) {
  const endpoint = 'http://127.0.0.1:' + port;
  const response = await fetch(endpoint + '/health', { signal: AbortSignal.timeout(2500) });
  if (!response.ok) throw new Error('Health HTTP ' + response.status);
  const health = await response.json();
  await request(endpoint, { moves: [], kind: 'warmup' });
  for (const sample of samples) console.log(JSON.stringify({ endpoint, health, ...await request(endpoint, sample) }));
}
