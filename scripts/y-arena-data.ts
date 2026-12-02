import { createHash, createHmac } from 'node:crypto';
import { LIGACOES, NOS } from '../src/games/y/board';
import { aplicarJogada, criarEstadoInicial } from '../src/games/y/logic';
import type { YMove, YState } from '../src/games/y/types';

export const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
export const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';

export function stream(seed: string, domain: string) {
  let index = 0;
  return () => createHmac('sha256', seed).update(`${domain}:${index++}`).digest().readUInt32BE();
}

export function sample<T>(items: readonly T[], next: () => number): T {
  if (!items.length) throw new Error('Empty sample');
  return items[Math.floor(next() / 2 ** 32 * items.length)]!;
}

export const ids = NOS.map(node => node.id);
export const indices = new Map(ids.map((id, index) => [id, index]));
export const adjacent = NOS.map(node => LIGACOES.flatMap(([a, b]) =>
  a === node.id ? [indices.get(b)!] : b === node.id ? [indices.get(a)!] : []));
const sides = ['superior', 'esquerdo', 'direito'] as const;
export const sideMasks = NOS.map(node => sides.reduce((mask, side, index) =>
  mask | (node.lados.includes(side) ? 1 << index : 0), 0));

const corners = NOS.flatMap((node, index) => node.lados.length === 2 ? [index] : []);
function distances(start: number) {
  const values = Array<number>(ids.length).fill(Infinity);
  values[start] = 0;
  const queue = [start];
  for (const index of queue) {
    for (const neighbor of adjacent[index]!) {
      if (values[neighbor] !== Infinity) continue;
      values[neighbor] = values[index]! + 1;
      queue.push(neighbor);
    }
  }
  return values;
}

const cornerDistances = corners.map(distances);
const triples = ids.map((_, index) => cornerDistances.map(distance => distance[index]!));
const tripleIndex = new Map(triples.map((triple, index) => [triple.join(','), index]));
const permutations = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
if (ids.length !== 93 || LIGACOES.length !== 252 || tripleIndex.size !== ids.length || corners.length !== 3) {
  throw new Error('Board geometry changed');
}

export const automorphisms = permutations.flatMap(permutation => {
  const mapped = triples.map(triple => tripleIndex.get(permutation.map(index => triple[index]).join(',')) ?? -1);
  if (mapped.includes(-1) || new Set(mapped).size !== ids.length) return [];
  const preservesEdges = adjacent.every((neighbors, index) =>
    neighbors.every(neighbor => adjacent[mapped[index]!]!.includes(mapped[neighbor]!)));
  const preservesSides = sides.every(side => {
    const source = NOS.flatMap((node, index) => node.lados.includes(side) ? [index] : []);
    return sides.some(target => source.length === NOS.filter(node => node.lados.includes(target)).length &&
      source.every(index => NOS[mapped[index]!]!.lados.includes(target)));
  });
  return preservesEdges && preservesSides ? [mapped] : [];
});
if (automorphisms.length === 0) throw new Error('No verified board automorphisms');

export function canonical(state: YState) {
  const colors = ids.map(id => state.tabuleiro[id] === 'azul' ? 'a' : state.tabuleiro[id] === 'vermelho' ? 'v' : '.');
  const board = automorphisms.map(mapping => mapping.map(index => colors[index]).join('')).sort()[0];
  return `${board}:${state.cores[state.jogadorAtual]}:${state.podeTrocar}`;
}

export const isReserved = (key: string) => Number.parseInt(sha256(key).slice(0, 2), 16) >= 128;
export const actionCode = (move: YMove) => move.type === 'swap' ? 'swap' : move.node;

export function decodeAction(code: unknown): YMove {
  if (code === 'swap') return { type: 'swap' };
  if (typeof code === 'string' && indices.has(code)) return { type: 'place', node: code };
  throw new Error('Unknown action');
}

export function replay(actions: readonly string[]) {
  let state = criarEstadoInicial();
  for (const code of actions) {
    const next = aplicarJogada(state, decodeAction(code));
    if (next === state) throw new Error('Illegal action in replay');
    state = next;
  }
  return state;
}

export const openingClasses = ['corner', 'edge', 'interior'] as const;
export const strata = { corner: 17, edge: 17, interior: 16 };
type OpeningClass = typeof openingClasses[number];

export function openingClass(id: string): OpeningClass {
  const index = indices.get(id);
  if (index === undefined) throw new Error('Missing opening node');
  const sides = NOS[index]!.lados.length;
  return sides === 2 ? 'corner' : sides === 1 ? 'edge' : 'interior';
}

export type Pair = { prefix: string[]; seed: number };
export const emptyPairs = 25;
export const bootstrapSamples = 20_000;

export function pairSeeds(master: string, count: number, reserved: boolean, seeds: Set<number>) {
  const next = stream(master, 'pair-seeds');
  return Array.from({ length: count }, () => {
    let seed: number;
    do seed = next(); while ((seed >= 2 ** 31) !== reserved || seeds.has(seed));
    seeds.add(seed);
    return seed;
  });
}

export function stratifiedPairs(master: string, counts: Record<OpeningClass, number>, reserved: boolean,
  positions: Set<string>, seeds: Set<number>): Pair[] {
  const choices = stream(master, 'prefixes');
  const result: string[][] = [];
  for (const kind of openingClasses) {
    const openings = ids.filter(id => openingClass(id) === kind);
    let remaining = counts[kind];
    for (let tries = 0; remaining > 0 && tries < 100_000; tries++) {
      const first = sample(openings, choices);
      const second = sample(ids.filter(id => id !== first), choices);
      const third = sample(ids.filter(id => id !== first && id !== second), choices);
      const prefix = choices() % 2 ? [first, 'swap', second, third] : [first, second, third];
      const key = canonical(replay(prefix));
      if (positions.has(key) || isReserved(key) !== reserved) continue;
      positions.add(key);
      result.push(prefix);
      remaining--;
    }
    if (remaining > 0) throw new Error(`Exhausted ${kind} prefixes`);
  }
  return pairSeeds(master, result.length, reserved, seeds).map((seed, index) => ({ prefix: result[index]!, seed }));
}
