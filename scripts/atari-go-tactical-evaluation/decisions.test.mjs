import assert from 'node:assert/strict';
import test from 'node:test';
import { replay } from '../atari-go-matches/referee.mjs';
import { decide, validateDecision } from './decisions.mjs';

const item = {
  id: 'capture', family: 'capture', motif: 'immediate-capture',
  state: replay([9, 0, 80, 70]), correctMoves: [1],
};
const descriptor = { id: 'c1', kind: 'wasm', effectiveLevel: 1, budgetMs: 100 };

for (const [label, result, expected] of [
  ['correct capture', { move: 1 }, { legal: true, passed: 1, invalid: null }],
  ['legal tactical error', { move: 2 }, { legal: true, passed: 0, invalid: null }],
  ['illegal move', { move: 0 }, { legal: false, passed: 0, invalid: { reason: 'illegal-move' } }],
  ['over-budget capture', { move: 1, directMs: 201 }, { legal: true, passed: 0, invalid: { reason: 'timeout' } }],
]) {
  test(label, async () => {
    const engine = { choose: () => ({ engine: 'rust-wasm', directMs: 1, ...result }) };
    const row = await decide(descriptor, item, engine, () => {});
    const { legal, passed, invalid } = row;
    assert.deepEqual({ legal, passed, invalid }, expected);
    validateDecision(descriptor, item, row);
  });
}

test('timeout without a move', async () => {
  const engine = { choose: () => { throw new Error('WASM worker timeout'); } };
  const row = await decide(descriptor, item, engine, () => {});
  assert.equal(row.move, null);
  assert.equal(row.passed, 0);
  assert.equal(row.invalid.reason, 'timeout');
});
