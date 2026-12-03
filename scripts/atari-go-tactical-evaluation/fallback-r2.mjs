import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { asInput } from '../atari-go-matches/experiment.mjs';
import { sha256 } from '../atari-go-matches/openings.mjs';
import { bootstrap } from '../atari-go-matches/stats.mjs';

const PROFILES = ['normal', 'slow'];
const MOTIFS = ['immediate-capture', 'immediate-defense', 'quiet-safety'];
const keyOf = ({ profile, level, motif }) => `${profile}:${level}:${motif}`;
const isFallbackGroup = ({ profile, level, motif }) => PROFILES.includes(profile) &&
  Number.isInteger(level) && level >= 1 && level <= MOTIFS.length && MOTIFS.slice(0, level).includes(motif);
const expectedGroups = PROFILES.flatMap((profile) => MOTIFS.flatMap((_, index) => {
  const level = index + 1;
  return MOTIFS.slice(0, level).map((motif) => keyOf({ profile, level, motif }));
}));

export const r2Runner = () => [asInput(fileURLToPath(import.meta.url))];

export function tacticalEvidence(data, phase, frozen) {
  if (!['pilot', 'promotion', 'smoke'].includes(phase) || data.schema !== 1 || data.phase !== phase ||
      data.configSha256 !== frozen.config.sha256 || !Array.isArray(data.groups) || !Array.isArray(data.fallback)) {
    throw new Error('TypeScript fallback evidence needs the matching phase and frozen configuration hash');
  }
  const groups = new Map();
  for (const group of data.groups) {
    const key = keyOf(group);
    if (groups.has(key) || !Array.isArray(group.items)) throw new Error(`Invalid or duplicated tactical group at ${key}`);
    groups.set(key, group);
  }
  const smoke = phase === 'smoke';
  const expected = new Set(smoke ? data.groups.filter(isFallbackGroup).map(keyOf) : expectedGroups);
  const fallback = [];
  for (const group of data.fallback) {
    const { level, profile, motif, items, credited, pass } = group;
    const key = keyOf(group);
    const paired = groups.get(key);
    if (!isFallbackGroup(group) || !expected.delete(key) || !paired || !isFallbackGroup(paired) ||
        !Array.isArray(items) || credited !== false ||
        items.length !== paired.planned || items.length !== paired.items.length || items.length < (smoke ? 1 : 24)) {
      throw new Error(`Invalid, duplicated or incomplete TypeScript fallback group at ${key}`);
    }
    const indexed = new Map(paired.items.map(({ family, id }) => [family, id]));
    if (indexed.size !== items.length || new Set(indexed.values()).size !== items.length) {
      throw new Error(`Repeated paired item or family at ${key}`);
    }
    for (const { family, id, passed, invalid } of items) {
      if (typeof family !== 'string' || !family || typeof id !== 'string' || !id ||
          indexed.get(family) !== id || ![0, 1].includes(passed) || invalid) {
        throw new Error(`Invalid, duplicated or unpaired TypeScript fallback item at ${key}`);
      }
      indexed.delete(family);
    }
    const score = bootstrap(items.map(({ passed }) => passed), `fallback:${key}`);
    if (pass !== (score.estimate === 1)) throw new Error(`TypeScript fallback verdict disagrees with scores at ${key}`);
    fallback.push({ level, profile, motif, credited, score, minimum: 1, pass });
  }
  if (expected.size) throw new Error(`Missing TypeScript fallback groups: ${[...expected].join(', ')}`);
  return { groups, fallback };
}

export function fallbackVerdict(path, phase, frozen, expectedRunner) {
  const runner = r2Runner();
  assert.deepEqual(runner, expectedRunner, 'TypeScript fallback runner differs from the frozen plan');
  const bytes = readFileSync(path);
  const data = JSON.parse(bytes);
  assert.deepEqual(data.r2Runner, runner, 'Tactical merge lacks the pinned TypeScript fallback runner');
  const { fallback: groups } = tacticalEvidence(data, phase, frozen);
  return {
    runner, evidence: { path: resolve(path), sha256: sha256(bytes) }, groups,
    pass: groups.length === expectedGroups.length && groups.every(({ pass }) => pass),
  };
}
