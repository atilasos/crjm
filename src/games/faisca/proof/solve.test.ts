import { expect, test } from 'bun:test';
import { colocarPeca, getJogadasValidas } from '../logic';
import type { FaiscaState } from '../types';
import { readReplay } from './replay';
import { solveReplay } from './solve';
import { verifyCertificate } from './verify';
import official from './fixtures/official.json';
import { gunzipSync } from 'node:zlib';

// Independent exhaustive enumeration: no table, pruning, or solver helpers.
function enumerate(state: FaiscaState): 'win' | 'loss' {
  const outcomes = getJogadasValidas(state).map(move => enumerate(colocarPeca(state, move)));
  return outcomes.includes('loss') ? 'win' : 'loss';
}

test('official endgames agree with independent exhaustive enumeration and verify', async () => {
  for (const ply of [18, 19, 20]) {
    const result = await solveReplay(official, { ply });
    expect(result.status).toBe('certified');
    if (result.status !== 'certified') throw new Error(result.reason);
    expect(result.certificate.outcome).toBe(enumerate(readReplay(official, ply).state));
    expect(verifyCertificate(result.certificate)).toMatchObject({ valid: true, classification: 'proven-position' });
  }
});

test('limits and interruption return unknown without exporting a partial proof', async () => {
  for (const options of [
    { maxStates: 1 }, { maxTimeMs: 0 }, { phaseRemainingMs: 0 },
    { maxMemoryBytes: 0 }, { signal: AbortSignal.abort() },
  ]) {
    const result = await solveReplay(official, options);
    expect(result.status).toBe('unknown');
    expect(result).not.toHaveProperty('certificate');
  }
  expect(await solveReplay(official, { ply: 17 })).toMatchObject({ status: 'unknown', reason: 'outside-endgame' });
});

test('interruption during expansion and an expired phase discard completed subtrees', async () => {
  const controller = new AbortController();
  const search = solveReplay(official, { yieldEvery: 1, signal: controller.signal });
  controller.abort();
  expect(await search).toMatchObject({ status: 'unknown', reason: 'interrupted' });
  let now = 0;
  const result = await solveReplay(official, { phaseRemainingMs: 5, now: () => now++ });
  expect(result).toMatchObject({ status: 'unknown', reason: 'time-limit' });
  expect(result).not.toHaveProperty('certificate');
});

test('requested limits cannot exceed the per-position caps or bypass them with NaN', async () => {
  const result = await solveReplay(official, { maxStates: 2_000_000, maxTimeMs: 60_000 });
  expect(result.stats.limits).toMatchObject({ states: 1_000_000, time_ms: 30_000 });
  await expect(solveReplay(official, { maxTimeMs: NaN })).rejects.toThrow(/budget/);
});

test('all pilot self-play endgames agree with exhaustive enumeration using real reserves', async () => {
  const bytes = await Bun.file('artifacts/faisca-pilot/issue41-validated-20260918/selfplay.jsonl.gz').arrayBuffer();
  const games = gunzipSync(bytes).toString().trim().split('\n').map(line => JSON.parse(line));
  expect(games).toHaveLength(32);
  for (const game of games) {
    for (let ply = 18; ply <= game.positions.length; ply++) {
      const result = await solveReplay(game, { ply });
      if (result.status !== 'certified') throw new Error(result.reason);
      expect(result.certificate.outcome).toBe(enumerate(readReplay(game, ply).state));
      expect(verifyCertificate(result.certificate).valid).toBe(true);
    }
  }
});
