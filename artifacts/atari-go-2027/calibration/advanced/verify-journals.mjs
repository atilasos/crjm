import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { play, replay } from '../../../../scripts/atari-go-matches/referee.mjs';
import { fileHash } from '../../../../scripts/atari-go-matches/openings.mjs';

const openingPath = 'artifacts/atari-go-2027/arena/development.json';
const digest = fileHash(openingPath);
const { openings } = JSON.parse(readFileSync(openingPath));
for (const path of process.argv.slice(2)) {
  const [header, ...games] = readFileSync(path, 'utf8').trim().split('\n').map(JSON.parse);
  if (header.openingSha256 !== digest) throw Error(`${path}: unexpected opening hash`);
  if (games.length > 2 * header.count) throw Error(`${path}: too many games`);
  for (const [index, game] of games.entries()) {
    const opening = openings[header.from + Math.floor(index / 2)];
    if (!isDeepStrictEqual(game.opening, opening) || game.subjectColor !== index % 2 + 1) {
      throw Error(`${path}: unexpected opening or color for game ${index}`);
    }
    let state = replay(opening.moves);
    for (const { move } of game.moves) state = play(state, move);
    if (!isDeepStrictEqual(state.terminal, game.result)) throw Error(`${path}: unexpected result at game ${index}`);
  }
  console.log(`${basename(path)}: ${games.length} replays verified`);
}
