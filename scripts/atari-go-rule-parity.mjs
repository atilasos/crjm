import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { makeWasm, wasmIdentity } from './atari-go-matches/engines.mjs';
import { sha256 } from './atari-go-matches/openings.mjs';
import { CELLS, RULES, captures, initial, legal, play, position } from './atari-go-matches/referee.mjs';

const { values } = parseArgs({
  options: { traces: { type: 'string' }, 'wasm-pkg': { type: 'string' } },
});
assert.ok(values.traces && values['wasm-pkg'],
  'Usage: node scripts/atari-go-rule-parity.mjs --traces PATH --wasm-pkg PATH');
const traceBytes = readFileSync(values.traces);
const identity = wasmIdentity(values['wasm-pkg']);
const { api: replay } = await makeWasm(identity, 0, RULES);
const { api: probe } = await makeWasm(identity, 0, RULES);

function assertWasmMoves(api, state, context) {
  const winning = captures(state);
  assert.deepEqual(api.legal_moves(), winning.length ? winning : legal(state), context);
}

function checkAllCandidates(state, trace, context) {
  const found = [];
  const expectedCaptures = new Map(
    captures(state).map(point => [point, play(state, point).terminal.removed.length]),
  );
  for (let point = 0; point < CELLS; point += 1) {
    probe.set_position(state.board, state.side - 1);
    const outcome = probe.apply_move(point);
    if (!outcome.ok) continue;
    found.push(point);
    const count = expectedCaptures.get(point) ?? 0;
    assert.deepEqual(outcome, { ok: true, captured: count, winner: count ? state.side : 0 },
      `${context}, WASM candidate ${point}`);
  }
  assert.deepEqual(found, trace.legalMoves, `${context}, WASM legal moves via apply_move`);
}

let state;
let game = -1;
let ply = 0;
let plies = 0;
let terminalChecks = 0;
const gameOutcomes = {};
const fixtures = [];
for (const line of traceBytes.toString('utf8').trimEnd().split('\n')) {
  const trace = JSON.parse(line);
  const context = trace.fixture ?? `game ${trace.game}, ply ${trace.ply}`;
  assert.equal(trace.rulesVersion, RULES, context);

  if (trace.fixture) {
    if (state) assert.ok(state.terminal, 'Last game is incomplete before fixtures');
    const spent = [0, 0, 0];
    for (const cell of trace.board) if (cell) spent[cell] += 1;
    state = position(Uint8Array.from(trace.board), trace.toPlay, spent, null);
    replay.set_position(state.board, state.side - 1);
    fixtures.push(trace.fixture);
  } else {
    if (trace.game !== game) {
      if (state) assert.ok(state.terminal, `Game ${game} is incomplete`);
      assert.equal(trace.game, game + 1, context);
      assert.equal(fixtures.length, 0, 'Game after fixtures');
      game = trace.game;
      ply = 0;
      state = initial();
      replay.set_position(state.board, state.side - 1);
    }
    assert.equal(trace.ply, ply++, context);
    plies += 1;
  }

  assert.deepEqual([...state.board], trace.board, context);
  assert.equal(state.side, trace.toPlay, context);
  assert.deepEqual(legal(state), trace.legalMoves, `${context}, referee legal moves`);
  assertWasmMoves(replay, state, `${context}, WASM legal_moves before placement`);
  checkAllCandidates(state, trace, context);

  const next = play(state, trace.movePlayed);
  const removed = next.terminal?.removed ?? [];
  const status = next.terminal ? (removed.length ? 'win' : 'draw') : 'ongoing';
  const winner = next.terminal?.winner ?? 0;
  assert.deepEqual([...next.board], trace.nextBoard, `${context}, referee resulting board`);
  assert.deepEqual(removed, trace.capturedStones, `${context}, referee captured stones`);
  assert.equal(status, trace.status, context);
  assert.equal(winner, trace.winner, context);
  assert.equal(status === 'win', trace.captured, context);
  assert.equal(status === 'draw' ? next.terminal.reason : null, trace.drawReason, context);

  const outcome = replay.apply_move(trace.movePlayed);
  assert.deepEqual(outcome, { ok: true, captured: removed.length, winner }, `${context}, WASM replay`);
  assertWasmMoves(replay, next, `${context}, WASM legal_moves after placement`);
  const wasmStatus = outcome.winner ? 'win' : replay.legal_moves().length ? 'ongoing' : 'draw';
  assert.equal(wasmStatus, trace.status, `${context}, WASM resulting status`);
  if (next.terminal) {
    // A terminal replay must reject every coordinate without reloading the position.
    for (let point = 0; point < CELLS; point += 1) {
      assert.equal(replay.apply_move(point).ok, false, `${context}, terminal WASM candidate ${point}`);
      terminalChecks += 1;
    }
    if (!trace.fixture) {
      const result = trace.drawReason ?? status;
      gameOutcomes[result] = (gameOutcomes[result] ?? 0) + 1;
    }
  }

  if (trace.fixture === 'diagram-1-d3') {
    assert.deepEqual([...next.roots[trace.movePlayed].liberties].sort((a, b) => a - b),
      [45, 46, 47, 48, 58, 64, 65, 67, 72, 76], context);
  }
  // Fixtures start from independent positions. Games keep playing on the same WASM state.
  state = trace.fixture ? undefined : next;
}

assert.ok(game >= 0, 'No games in trace');
assert.ok(!state || state.terminal, 'Last game is incomplete');
assert.deepEqual(fixtures, [
  'diagram-1-d3', 'diagram-2-a8', 'diagram-2-i8', 'capture-on-40th-stone', 'draw-no-legal-moves',
]);
assert.ok(gameOutcomes.reserve >= 1, 'No game ended with reserve exhausted');
console.log(JSON.stringify({
  rulesVersion: RULES,
  divergences: 0,
  games: game + 1,
  plies,
  gameOutcomes,
  fixtures,
  wasmCandidateChecks: (plies + fixtures.length) * CELLS,
  wasmTerminalChecks: terminalChecks,
  sha256: { traces: sha256(traceBytes), glue: identity.glue, wasm: identity.wasm },
}, null, 2));
