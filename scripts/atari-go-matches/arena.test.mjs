import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beginner, captures, forcesCapture, legal, play, position, replay, RULES } from './referee.mjs';
import { BASELINE, historicalIdentity, makeWasm } from './engines.mjs';
import { bootstrap, bootstrapTail, matchResults, paired, passGate, simulatePower } from './stats.mjs';
import { openJournal, readJournal, verifyGame } from './journal.mjs';
import { playGame } from './play.mjs';
import { canonicalMoves, generate, verifyPartitions } from './openings.mjs';

const captureOpening = { family: 'fixture', moves: [9, 0, 80, 70], seed: 33 };

test('DRE diagram 2: row-major labels and capture', () => {
  const board = new Uint8Array(81);
  const black = ['E7', 'A3', 'B3', 'C3', 'D3', 'H3', 'A2', 'D2', 'H2', 'B1', 'C1', 'D1', 'H1'];
  const white = ['C9', 'C8', 'A7', 'B7', 'I3', 'I2', 'I1'];
  const at = (move) => (9 - Number(move[1])) * 9 + move.charCodeAt(0) - 65;
  for (const move of black) board[at(move)] = 1;
  for (const move of white) board[at(move)] = 2;
  const state = position(board, 1, [0, black.length, white.length], null);
  assert.deepEqual(play(state, at('I4')).terminal.removed, ['I3', 'I2', 'I1'].map(at));
});

test('DRE diagram 3: groups sharing a liberty and capture before suicide', () => {
  const board = new Uint8Array(81);
  // A9 and B8/C8 share A8. A7 is white too, so A8 must capture to be legal.
  const black = [1, 2, 7, 12, 19, 20, 54, 55, 56, 57, 58, 67, 76];
  const white = [0, 8, 10, 11, 18, 63, 64, 65, 66, 73, 75];
  for (const move of black) board[move] = 1;
  for (const move of white) board[move] = 2;
  const state = position(board, 1, [0, black.length, white.length], null);
  assert.throws(() => play(state, 72), /Illegal move/);
  assert.throws(() => play(state, 74), /Illegal move/);
  assert.deepEqual(play(state, 9).terminal, { reason: 'capture', winner: 1, removed: [0, 10, 11] });
  assert.deepEqual(play(state, 17).terminal, { reason: 'capture', winner: 1, removed: [8] });
});

test('legal full histories cover both reserve draw and capture on the fortieth stone', () => {
  const history = (topWhite) => Array.from({ length: 40 }, (_, p) => [p, topWhite - p]).flat().slice(0, 79);
  const beforeDraw = replay(history(80));
  assert.deepEqual(beforeDraw.spent, [0, 40, 39]);
  assert.deepEqual(legal(beforeDraw), [40, 41]);
  const draw = play(beforeDraw, 41);
  assert.deepEqual(draw.terminal, { reason: 'reserve', winner: 0 });
  assert.deepEqual(legal(draw), []);
  assert.throws(() => play(draw, 40), /Illegal move/);

  const beforeWin = replay(history(79));
  const result = play(beforeWin, 40);
  assert.equal(result.spent[2], 40);
  assert.equal(result.terminal.winner, 2);
  assert.equal(result.terminal.reason, 'capture');
  assert.equal(result.terminal.removed.length, 40);
});

test('no legal placement draws before the reserve, and beginner captures or defends', () => {
  const board = new Uint8Array(81).fill(2);
  board[0] = 0;
  board[80] = 0;
  board[40] = 0;
  const before = position(board, 2, [0, 5, 39], 39);
  assert.deepEqual(play(before, 40).terminal, { reason: 'no-legal-moves', winner: 0 });
  const state = replay(captureOpening.moves);
  assert.deepEqual(captures(state), [1]);
  assert.equal(beginner(state, () => 0.99), 1);
  const defend = replay([9, 0, 80]);
  const move = beginner(defend, () => 0.5);
  assert.equal(move, 1);
  assert.deepEqual(captures(play(defend, move)), []);
});

test('opening commitments are deterministic, disjoint and tactically filtered', () => {
  const used = { families: new Set(), positions: new Set() };
  const dev = generate('development', 'dev', 12, used);
  const validation = generate('validation', 'val', 12, used);
  verifyPartitions([dev, validation]);
  assert.throws(() => verifyPartitions([dev, dev]), /duplicated opening/);
  assert.equal(canonicalMoves([0, 1, 9, 10]), canonicalMoves([8, 7, 17, 16]));
  assert.equal(forcesCapture(replay(captureOpening.moves), 1, 3), true);
  assert.equal(forcesCapture(replay(captureOpening.moves), 2, 3), false);
  const threePly = replay([61, 52, 55, 69, 44, 34, 39, 63, 30, 78, 71, 36, 50, 54, 43, 19]);
  assert.equal(forcesCapture(threePly, 1, 3), true);
  assert.equal(forcesCapture(threePly, 1, 1), false);
});

test('real historical glue and WASM create isolated instances and choose a forced capture', {
  skip: !existsSync(BASELINE) && 'Saved production baseline is only available on the arena machine',
}, async () => {
  const identity = historicalIdentity();
  const a = await makeWasm(identity, 1);
  const b = await makeWasm(identity, 4);
  assert.notEqual(a.exports, b.exports);
  assert.notEqual(a.exports.memory, b.exports.memory);
  const state = replay(captureOpening.moves);
  // Legal enumeration and an immediate capture do not depend on search time.
  assert.equal(a.choose(state, 17, 1).move, 1);
  b.api.set_position(new Uint8Array(81), 0);
  assert.deepEqual(a.api.legal_moves(), [1]);
  assert.equal(b.api.legal_moves().length, 81);
});

test('replay rejects a changed move or seed and resume truncates only an interrupted append', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'arena-test-'));
  const path = join(dir, 'match.jsonl');
  try {
    const header = { type: 'header', phase: 'smoke', rulesVersion: RULES,
      engines: [1, 2].map((id) => ({ id, kind: 'beginner', budgetMs: 100 })) };
    const engines = [1, 2].map(() => ({ choose: () => ({ move: 1, engine: 'beginner-v1' }) }));
    const win = await playGame(header, engines, captureOpening, 1);
    const reverse = await playGame(header, engines, captureOpening, 2);
    const illegal = await playGame(header, [{ choose: () => ({ move: 9 }) }, engines[1]], captureOpening, 1);
    assert.ok(illegal.invalid?.error.includes('Illegal move'));
    assert.equal(illegal.plies, 4);
    assert.throws(() => verifyGame(header, { ...win, moves: [{ ...win.moves[0], seed: 0 }] }, captureOpening), /replay/);

    const journal = openJournal(path, header, [captureOpening]);
    journal.save(win);
    journal.close();
    appendFileSync(path, '{"unfinished":');
    assert.throws(() => readJournal(path), /Unterminated/);
    const resumed = openJournal(path, header, [captureOpening]);
    assert.equal(resumed.done.size, 1);
    resumed.save(reverse);
    resumed.close();
    const results = matchResults(readJournal(path));
    assert.deepEqual([...results.scores.values()], [0.5]);
    assert.equal(results.colors[0].wins, 1);
    assert.equal(results.colors[1].losses, 1);
    assert.throws(() => openJournal(path, { ...header, phase: 'promotion' }, [captureOpening]), /inputs or profiles changed/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('pair bootstrap and simulated bootstrap tails use the expected thresholds', () => {
  assert.deepEqual(bootstrap([0.75, 0.75, 0.75], 'fixture').ci95, [0.75, 0.75]);
  assert.ok(Math.abs(bootstrapTail({ low: 0, high: 1, mass: [1, 1] }, 2, 1) - 0.75) < 1e-12);
  assert.ok(Math.abs(bootstrapTail({ low: -1, high: 1, mass: [1, 0, 1] }, 2, 0) - 0.75) < 1e-12);
  assert.throws(() => paired(new Map([['a', 1]]), new Map([['b', 1]])), /identical/);
  assert.equal(passGate('superiority', { estimate: 0.6, ci95: [0.5, 0.7] }), false);
  assert.equal(passGate('non-inferiority', { estimate: 0.5, ci95: [0.45, 0.6] }), true);
  const fixture = { id: 'test', gate: 'superiority', strength: [0, 0.5, 0.5, 1], n: 64, trials: 20 };
  const power = simulatePower(fixture);
  assert.ok(power.power > 0.5);
  assert.deepEqual(power, simulatePower(fixture));
});
