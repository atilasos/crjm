// Factos geométricos do tabuleiro oficial de 93 intersecções, calculados só a
// partir de board.ts. Partilhado pelas análises e pelo gerador do guia.
import { LIGACOES, NOS, type Lado } from '../../../src/games/y/board';

export const ids = NOS.map(node => node.id);
export const index = new Map(ids.map((id, i) => [id, i]));
export const size = NOS.length;
export const neighbors: number[][] = NOS.map(() => []);
for (const [a, b] of LIGACOES) {
  neighbors[index.get(a)!]!.push(index.get(b)!);
  neighbors[index.get(b)!]!.push(index.get(a)!);
}
export const sides: readonly Lado[] = ['superior', 'esquerdo', 'direito'];
export const sideMask = NOS.map(node => sides.reduce((mask, side, i) => mask | (node.lados.includes(side) ? 1 << i : 0), 0));

export function distancesFrom(starts: number[], blocked: (node: number) => boolean = () => false): Int16Array {
  const distance = new Int16Array(size).fill(-1);
  const queue: number[] = [];
  for (const start of starts) { if (!blocked(start)) { distance[start] = 0; queue.push(start); } }
  for (const node of queue) for (const next of neighbors[node]!) {
    if (distance[next] !== -1 || blocked(next)) continue;
    distance[next] = distance[node]! + 1;
    queue.push(next);
  }
  return distance;
}
/** sideDistance[lado][casa]: 0 para uma casa do próprio lado. */
export const sideDistance = sides.map((_, side) => distancesFrom(ids.flatMap((_, node) => sideMask[node]! & (1 << side) ? [node] : [])));

/** Ponte: duas casas não vizinhas com exatamente duas vizinhas comuns. */
export interface Bridge { a: number; b: number; carriers: [number, number] }
export const bridges: Bridge[] = [];
for (let a = 0; a < size; a++) for (let b = a + 1; b < size; b++) {
  if (neighbors[a]!.includes(b)) continue;
  const common = neighbors[a]!.filter(node => neighbors[b]!.includes(node));
  if (common.length === 2) bridges.push({ a, b, carriers: [common[0]!, common[1]!] });
}
/** Ponte de bordo: casa fora do lado com duas vizinhas nesse lado. */
export interface EdgeBridge { node: number; side: number; carriers: [number, number] }
export const edgeBridges: EdgeBridge[] = [];
for (let node = 0; node < size; node++) for (let side = 0; side < 3; side++) {
  if (sideMask[node]! & (1 << side)) continue;
  const cells = neighbors[node]!.filter(next => sideMask[next]! & (1 << side));
  if (cells.length === 2) edgeBridges.push({ node, side, carriers: [cells[0]!, cells[1]!] });
}

/** Automorfismos que preservam ligações e lados (rotações e reflexões). */
export const symmetries: number[][] = (() => {
  const corners = ids.flatMap((_, node) => [3, 5, 6].includes(sideMask[node]!) ? [node] : []);
  const distances = corners.map(corner => distancesFrom([corner]));
  const signature = new Map(ids.map((_, node) => [distances.map(d => d[node]).join(','), node]));
  const found: number[][] = [];
  for (const a of [0, 1, 2]) for (const b of [0, 1, 2]) {
    if (a === b) continue;
    const order = [a, b, 3 - a - b];
    const mapping = ids.map((_, node) => signature.get(order.map(i => distances[i]![node]).join(',')) ?? -1);
    if (mapping.includes(-1) || new Set(mapping).size !== size) continue;
    if (!neighbors.every((list, node) => list.every(next => neighbors[mapping[node]!]!.includes(mapping[next]!)))) continue;
    found.push(mapping);
  }
  return found;
})();
export const classOf = ids.map((_, node) => Math.min(...symmetries.map(mapping => mapping[node]!)));
export const classes = [...new Set(classOf)].map(rep => ({ rep, members: ids.flatMap((_, node) => classOf[node] === rep ? [node] : []) }));

if (import.meta.main) {
  const degree = neighbors.map(list => list.length);
  const row = ids.map((_, node) => Math.min(...sideDistance.map(d => d[node]!)) + 1);
  const reach = ids.map((_, node) => sideDistance.reduce((sum, d) => sum + d[node]!, 0));
  console.log(JSON.stringify({
    nodes: size, edges: LIGACOES.length, symmetries: symmetries.length, classes: classes.length,
    classSizes: classes.map(c => `${ids[c.rep]}:${c.members.length}`).join(' '),
    degrees: Object.fromEntries([...new Set(degree)].sort().map(d => [d, degree.filter(x => x === d).length])),
    interiorDegree5: ids.filter((_, node) => degree[node] === 5 && !sideMask[node]),
    interiorOther: ids.filter((_, node) => degree[node] !== 6 && !sideMask[node]).map((id) => `${id}:${degree[index.get(id)!]}`),
    maxRow: Math.max(...row), byRow: Object.fromEntries([1, 2, 3, 4, 5, 6].map(r => [r, ids.filter((_, n) => row[n] === r).join(' ')])),
    minReach: Math.min(...reach), reachBest: ids.filter((_, n) => reach[n] === Math.min(...reach)),
    reachTable: Object.fromEntries([...new Set(reach)].sort((a, b) => a - b).map(r => [r, ids.filter((_, n) => reach[n] === r).join(' ')])),
    bridges: bridges.length, edgeBridges: edgeBridges.length,
    sideSizes: sides.map((_, s) => ids.filter((_, n) => sideMask[n]! & (1 << s)).length),
  }, null, 1));
}
