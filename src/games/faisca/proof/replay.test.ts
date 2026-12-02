import { expect, test } from 'bun:test';
import { readReplay, snapshot } from './replay';
import official from './fixtures/official.json';
import pilot from '../../../../artifacts/faisca-pilot/issue41-validated-20260918/evaluation/000.json';

test('reconstructs the official position including exhausted distance-three pieces', () => {
  const replay = readReplay(official);
  expect(snapshot(replay.state)).toMatchObject({
    target: 13, to_play: 0, reserves: [[2, 3, 0], [1, 3, 1]], status: 'a-jogar',
  });
  expect(replay.actions).toHaveLength(20);
});

test('validates the entire pilot replay even when selecting an earlier position', () => {
  expect(readReplay(pilot, 18).actions).toHaveLength(pilot.moves.length);
  const corrupted = structuredClone(pilot);
  corrupted.final_state.reserves[0]![0] = 5;
  expect(() => readReplay(corrupted, 18)).toThrow(/reserves/);
});

test('rejects illegal actions, forged reserves, targets and terminal declarations', () => {
  expect(() => readReplay({ ...official, actions: [1, 1] })).toThrow(/Illegal/);
  for (const field of ['reserves', 'target', 'status'] as const) {
    const corrupted = structuredClone(pilot);
    if (field === 'reserves') corrupted.moves[1]!.state.reserves[0]![0] = 5;
    if (field === 'target') corrupted.moves[1]!.state.target = 2;
    if (field === 'status') corrupted.moves[1]!.state.status = 'vitoria-jogador1';
    expect(() => readReplay(corrupted)).toThrow(field);
  }
});
