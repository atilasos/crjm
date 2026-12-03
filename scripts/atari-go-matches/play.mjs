import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { checkServer, describeEngine, openEngine } from './engines.mjs';
import { gameKey, moveSeed, openJournal, positionString } from './journal.mjs';
import { RULES, play, replay } from './referee.mjs';

export async function playGame(header, engines, opening, subjectColor) {
  const start = performance.now();
  let state = replay(opening.moves);
  const moves = [];
  let invalid = null;
  while (!state.terminal) {
    const side = state.side;
    const slot = side === subjectColor ? 0 : 1;
    const descriptor = header.engines[slot];
    const budgetMs = header.phase === 'smoke' && descriptor.kind !== 'beginner' ? 1 : descriptor.budgetMs;
    const ply = opening.moves.length + moves.length;
    const seed = descriptor.kind === 'http' ? null : moveSeed(opening, ply);
    const step = {
      ply, side, engine: descriptor.id, seed, budgetMs,
      position: positionString(state.board), lastMove: state.lastMove,
    };
    const started = performance.now();
    try {
      const result = await engines[slot].choose(state, seed, budgetMs);
      Object.assign(step, {
        move: result.move, stats: result.stats, engineUsed: result.engine,
        elapsedMs: performance.now() - started, directMs: result.directMs,
      });
      if (descriptor.kind === 'wasm' && (step.elapsedMs > budgetMs + 250 || step.directMs > budgetMs + 100)) {
        throw new Error(`WASM deadline exceeded (${step.elapsedMs} ms round trip, ${step.directMs} ms direct)`);
      }
      if (descriptor.kind === 'http' && step.elapsedMs > 2500) throw new Error('HTTP deadline exceeded');
      if (descriptor.kind === 'beginner' && step.elapsedMs > budgetMs) throw new Error('Beginner deadline exceeded');
      state = play(state, result.move);
      moves.push(step);
    } catch (error) {
      invalid = { ...step, elapsedMs: performance.now() - started, error: String(error) };
      break;
    }
  }
  return {
    type: 'game',
    key: gameKey(opening, subjectColor),
    rulesVersion: RULES,
    opening,
    subjectColor,
    moves,
    plies: opening.moves.length + moves.length,
    finalPosition: positionString(state.board),
    result: state.terminal,
    invalid,
    wallMs: performance.now() - start,
  };
}

export async function runMatch({ spec, config, phase, headerFields, openings, out }) {
  const descriptors = [spec.subject, spec.opponent].map((id) => describeEngine(id, config));
  const header = {
    type: 'header',
    schema: 1,
    rulesVersion: RULES,
    ...headerFields,
    phase,
    match: spec,
    engines: descriptors,
    families: openings.map(({ family }) => family),
  };
  mkdirSync(out, { recursive: true });
  const path = join(out, `${spec.id}.jsonl`);
  const journal = openJournal(path, header, openings);
  const engines = [];
  try {
    if ([...journal.done.values()].some((row) => row.invalid)) throw new Error(`Previous invalid game in ${path}`);
    if (journal.done.size === openings.length * 2) return;
    for (const descriptor of descriptors) engines.push(await openEngine(descriptor));
    for (const opening of openings) {
      for (const subjectColor of [1, 2]) {
        if (journal.done.has(gameKey(opening, subjectColor))) continue;
        const game = await playGame(header, engines, opening, subjectColor);
        if (!game.invalid) {
          // Recheck identity after the game, outside measured move times.
          for (const descriptor of descriptors.filter(({ kind }) => kind === 'http')) {
            try {
              await checkServer(descriptor.identity);
            } catch (error) {
              game.invalid = { stage: 'post-game-health', engine: descriptor.id, error: String(error) };
              break;
            }
          }
        }
        journal.save(game);
        if (game.invalid) throw new Error(`${spec.id} ${game.key}: ${game.invalid.error}`);
        console.error(`${spec.id} ${journal.done.size}/${openings.length * 2} ${game.plies} plies ${game.result.reason}`);
      }
    }
  } finally {
    journal.close();
    for (const engine of engines) await engine.close?.();
  }
}
