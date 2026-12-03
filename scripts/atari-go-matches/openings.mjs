import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CELLS, RULES, captures, forcesCapture, initial, legal, play, replay } from './referee.mjs';

export const sha256 = (data) => createHash('sha256').update(data).digest('hex');
export const json = (value) => JSON.stringify(value);
export const fileHash = (path) => sha256(readFileSync(path));
export const seed32 = (...parts) => Number.parseInt(sha256(json(parts)).slice(0, 8), 16);

export function rng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const transforms = Array.from({ length: 8 }, (_, code) => Array.from({ length: CELLS }, (_, point) => {
  let row = Math.floor(point / 9);
  let col = point % 9;
  if (code & 1) [row, col] = [col, row];
  if (code & 2) row = 8 - row;
  if (code & 4) col = 8 - col;
  return 9 * row + col;
}));

export function canonicalMoves(moves) {
  return transforms.map((map) => moves.map((point) => String(map[point]).padStart(2, '0')).join('')).sort()[0];
}

function canonicalBoard(state) {
  return transforms.map((map) => Array.from(map, (point) => state.board[point]).join('')).sort()[0];
}

function identifiers(moves, state) {
  return {
    family: sha256(canonicalBoard(replay(moves.slice(0, 4)))),
    position: sha256(canonicalBoard(state)),
  };
}

function sample(random, depth, contact) {
  let state = initial();
  const moves = [];
  for (let ply = 0; ply < depth; ply += 1) {
    const all = legal(state).filter((move) => !captures(state).includes(move));
    const nearby = all.filter((move) => moves.some((stone) =>
      Math.abs(Math.floor(move / 9) - Math.floor(stone / 9)) + Math.abs(move % 9 - stone % 9) <= 2));
    const options = contact && nearby.length ? nearby : all;
    if (!options.length) return null;
    const move = options[Math.floor(random() * options.length)];
    state = play(state, move);
    moves.push(move);
    if (state.terminal) return null;
  }
  return { moves, state };
}

export function generate(partition, seed, count, used) {
  const random = rng(seed32('arena-openings-v1', partition, seed));
  const openings = [];
  let proposals = 0;
  while (openings.length < count) {
    if (++proposals > count * 2_000) throw new Error(`Exhausted generator in ${partition}`);
    const depth = 4 + openings.length % 9;
    const contact = Math.floor(openings.length / 9) % 2 === 1;
    const proposal = sample(random, depth, contact);
    if (!proposal) continue;
    const { moves, state } = proposal;
    const ids = identifiers(moves, state);
    if (used.families.has(ids.family) || used.positions.has(ids.position) ||
        forcesCapture(state, 1, 3) || forcesCapture(state, 2, 3)) continue;
    used.families.add(ids.family);
    used.positions.add(ids.position);
    openings.push({ ...ids, moves, seed: seed32('arena-pair-v1', seed, ids.family) });
  }
  return { schema: 1, rulesVersion: RULES, partition, seed, proposals, openings };
}

export function verifyPartitions(documents) {
  const families = new Set();
  const positions = new Set();
  for (const document of documents) {
    if (document.rulesVersion !== RULES || document.schema !== 1) throw new Error('Invalid opening schema');
    for (const { moves, family, position, seed } of document.openings) {
      const state = replay(moves);
      const ids = identifiers(moves, state);
      if (moves.length < 4 || moves.length > 12 || state.terminal ||
          family !== ids.family || position !== ids.position ||
          seed !== seed32('arena-pair-v1', document.seed, family) ||
          families.has(family) || positions.has(position) ||
          forcesCapture(state, 1, 3) || forcesCapture(state, 2, 3)) {
        throw new Error(`Invalid or duplicated opening ${family} in ${document.partition}`);
      }
      families.add(family);
      positions.add(position);
    }
  }
}

export function commitOpenings(publicDir, sealedDir) {
  mkdirSync(publicDir, { recursive: true });
  mkdirSync(sealedDir, { recursive: true, mode: 0o700 });
  const used = { families: new Set(), positions: new Set() };
  const manifest = { schema: 1, rulesVersion: RULES, generator: 'arena-openings-v1', created: new Date().toISOString(), partitions: {} };
  for (const [partition, count, dir] of [
    ['development', 256, publicDir],
    ['validation', 256, publicDir],
    ['heldout', 2048, sealedDir],
    ['reserve', 2048, sealedDir],
  ]) {
    const seed = randomBytes(32).toString('hex');
    const doc = generate(partition, seed, count, used);
    const bytes = json(doc) + '\n';
    writeFileSync(join(dir, `${partition}.json`), bytes, { flag: 'wx', mode: 0o600 });
    manifest.partitions[partition] = { sha256: sha256(bytes), count, proposals: doc.proposals };
  }
  writeFileSync(join(publicDir, 'openings-commitment.json'), json(manifest) + '\n', { flag: 'wx' });
  return manifest;
}

export function readCommitted(path, manifest, partition) {
  const bytes = readFileSync(path);
  const doc = JSON.parse(bytes);
  const entry = manifest.partitions[partition];
  if (doc.partition !== partition || doc.openings.length !== entry.count || sha256(bytes) !== entry.sha256) {
    throw new Error(`Opening commitment mismatch for ${partition}`);
  }
  return doc;
}
