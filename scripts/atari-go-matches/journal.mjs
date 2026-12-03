import { closeSync, existsSync, fdatasyncSync, openSync, readFileSync, truncateSync, writeSync } from 'node:fs';
import { RULES, play, replay } from './referee.mjs';
import { json, seed32 } from './openings.mjs';

export const positionString = (board) => Array.from(board).join('');
export const moveSeed = (opening, ply) => seed32('arena-move-v1', opening.seed, ply);
export const gameKey = (opening, subjectColor) => `${opening.family}:${subjectColor}`;

export function verifyGame(header, game, opening) {
  if (game.type !== 'game' || game.rulesVersion !== RULES || ![1, 2].includes(game.subjectColor) ||
      game.key !== gameKey(opening, game.subjectColor) || json(game.opening) !== json(opening)) {
    throw new Error(`Invalid game header ${game.key}`);
  }
  let state = replay(opening.moves);
  let ply = opening.moves.length;
  for (const step of game.moves) {
    const descriptor = header.engines[state.side === game.subjectColor ? 0 : 1];
    if (step.position !== positionString(state.board) || step.side !== state.side || step.ply !== ply ||
        step.lastMove !== state.lastMove || step.engine !== descriptor.id ||
        step.budgetMs !== (header.phase === 'smoke' && descriptor.kind !== 'beginner' ? 1 : descriptor.budgetMs) ||
        step.seed !== (descriptor.kind === 'http' ? null : moveSeed(opening, ply)) ||
        !Number.isFinite(step.elapsedMs) || step.elapsedMs < 0 ||
        step.engineUsed !== ({ wasm: 'rust-wasm', http: 'server-nn', beginner: 'beginner-v1' })[descriptor.kind] ||
        (descriptor.kind === 'wasm' && (!Number.isFinite(step.directMs) || step.directMs < 0 ||
          step.directMs > step.budgetMs + 100 || step.elapsedMs > step.budgetMs + 250)) ||
        (descriptor.kind === 'http' && step.elapsedMs > 2500) ||
        (descriptor.kind === 'beginner' && step.elapsedMs > step.budgetMs)) {
      throw new Error(`Game ${game.key} disagrees with replay at ply ${ply}`);
    }
    state = play(state, step.move);
    ply += 1;
  }
  if (game.plies !== ply || game.finalPosition !== positionString(state.board) ||
      json(game.result) !== json(state.terminal) || !(state.terminal || game.invalid) ||
      (state.terminal && game.invalid && game.invalid.stage !== 'post-game-health') || !Number.isFinite(game.wallMs) || game.wallMs < 0) {
    throw new Error(`Game ${game.key} has an inconsistent outcome`);
  }
  return game;
}

export function readJournal(path, { recover = false } = {}) {
  const raw = readFileSync(path);
  const end = raw.lastIndexOf(10) + 1;
  if (end !== raw.length) {
    if (!recover) throw new Error(`Unterminated journal ${path}. Resume it to recover the interrupted append.`);
    truncateSync(path, end);
  }
  const lines = raw.subarray(0, end).toString().trimEnd();
  return lines ? lines.split('\n').map((line) => JSON.parse(line)) : [];
}

export function openJournal(path, header, openings) {
  const rows = existsSync(path) ? readJournal(path, { recover: true }) : [];
  if (rows.length && json(rows[0]) !== json(header)) {
    throw new Error(`Cannot resume ${path}: inputs or profiles changed`);
  }
  const byFamily = new Map(openings.map((opening) => [opening.family, opening]));
  const done = new Map();
  for (const game of rows.slice(1)) {
    const opening = byFamily.get(game.opening?.family);
    if (!opening || done.has(game.key)) throw new Error(`Unexpected or repeated game ${game.key}`);
    done.set(game.key, verifyGame(header, game, opening));
  }
  const fd = openSync(path, 'a', 0o600);
  const append = (row) => {
    const line = Buffer.from(json(row) + '\n');
    let offset = 0;
    while (offset < line.length) offset += writeSync(fd, line, offset, line.length - offset);
    fdatasyncSync(fd);
  };
  if (!rows.length) append(header);
  return {
    done,
    save(game) {
      verifyGame(header, game, byFamily.get(game.opening.family));
      append(game);
      done.set(game.key, game);
    },
    close: () => closeSync(fd),
  };
}
