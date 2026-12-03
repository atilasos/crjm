import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { play, replay } from '../atari-go-matches/referee.mjs';
import { sha256 } from '../atari-go-matches/openings.mjs';
import { normalizedMotif } from './corpus.mjs';

export const SOURCE = fileURLToPath(import.meta.url);
export const RULE = 'atari-choice-h6-survivors-v1';
export const MINIMUM_FAMILIES = 24;

export function atariChoiceQualification(corpus, count = MINIMUM_FAMILIES) {
  const raw = readFileSync(corpus.items.path);
  assert.equal(sha256(raw), corpus.items.sha256, 'Tactical inputs changed before R1 qualification');
  const rows = [];
  for (const line of raw.toString('utf8').trimEnd().split('\n')) {
    const item = JSON.parse(line);
    if (normalizedMotif(item.motif) !== 'atari-choice') continue;
    const { id, family, correctMoves, hmax, history, moves } = item;
    assert.ok(hmax === 7 && correctMoves.length === 1, `Invalid atari-choice horizon at ${id}`);
    const [winner] = correctMoves;
    const state = replay(history);
    const survivors = moves.filter(({ m, sig }) => {
      if (!sig.startsWith('OOOOOO')) return false;
      const next = play(state, m);
      return !next.terminal && next.groups.some(({ color, liberties }) => color === next.side && liberties.size === 1);
    });
    const winnerSurvives = survivors.some(({ m, sig }) => m === winner && sig === 'OOOOOOW');
    const decoys = survivors.filter(({ m, sig }) => m !== winner && sig === 'OOOOOOO').map(({ m }) => m);
    rows.push({ id, family, winner, winnerSurvives, decoys, qualifies: winnerSurvives && decoys.length > 0 });
  }
  const families = new Set();
  const qualified = rows.filter(({ family, qualifies }) => {
    if (!qualifies || families.has(family)) return false;
    families.add(family);
    return true;
  });
  const needed = Math.max(MINIMUM_FAMILIES, count);
  assert.ok(qualified.length >= needed, `atari-choice needs ${needed} qualifying independent families, found ${qualified.length}`);
  return { rule: RULE, requiredFamilies: needed, qualifyingFamilies: qualified.length,
    selected: qualified.slice(0, needed).map(({ id }) => id), rows };
}
