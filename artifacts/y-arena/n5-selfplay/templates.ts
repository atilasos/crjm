// Ligações ao lado provadas por pesquisa exaustiva: uma peça isolada liga-se ao
// lado mesmo jogando o adversário primeiro, usando só as casas da «zona».
// Condição suficiente: o ligador nunca joga fora da zona. Escreve templates.json.
import { writeFileSync } from 'node:fs';
import { classes, distancesFrom, ids, neighbors, sideDistance, sideMask, sides } from './geometry';

/** O ligador (peça em `start`) vence se chegar ao lado dentro de `zone`; o cortador joga primeiro. */
export function connects(start: number, side: number, zone: number[], cutterFirst = true): boolean {
  return makeSolver(start, side, zone).solve(0, 0, cutterFirst);
}

/** A ligação continua garantida com peças já postas na zona? `own` são as do ligador (além de `start`), `blocked` as do cortador. */
export function connectsWith(start: number, side: number, zone: number[], own: number[], blocked: number[], cutterToMove = true): boolean {
  const { cells, solve } = makeSolver(start, side, zone);
  const mask = (nodes: number[]) => nodes.reduce((bits, node) => {
    if (!cells.includes(node)) throw new Error('Casa fora da zona');
    return bits | 1 << cells.indexOf(node);
  }, 0);
  return solve(mask(own), mask(blocked), cutterToMove);
}

/** Respostas do ligador a todas as sequências de cortes dentro da zona.
 * Chave: cortes pela ordem jogada, separados por espaço. Valor: resposta, ou
 * «ligado» quando a peça já chegou ao lado. */
export function strategy(start: number, side: number, zone: number[]): Record<string, string> {
  const { cells, solve, reach } = makeSolver(start, side, zone);
  const table: Record<string, string> = {};
  const near = distancesFrom([start]);
  const order = cells.map((_, i) => i).sort((a, b) => near[cells[a]!]! - near[cells[b]!]!);
  // Jogadas que o ligador ainda precisa, no pior caso, com o cortador a jogar.
  const depths = new Map<number, number>();
  const depth = (own: number, blocked: number): number => {
    if (reach(own, blocked, false)) return 0;
    const key = own * 2 ** 26 + blocked;
    const cached = depths.get(key);
    if (cached !== undefined) return cached;
    let worst = 0;
    for (let i = 0; i < cells.length; i++) {
      if ((own | blocked) >> i & 1) continue;
      let quickest = Infinity;
      for (let j = 0; j < cells.length; j++) {
        if (j === i || (own | blocked) >> j & 1 || !solve(own | 1 << j, blocked | 1 << i, true)) continue;
        quickest = Math.min(quickest, 1 + depth(own | 1 << j, blocked | 1 << i));
      }
      worst = Math.max(worst, quickest);
    }
    depths.set(key, worst);
    return worst;
  };
  const visit = (own: number, blocked: number, cuts: string[]) => {
    for (let i = 0; i < cells.length; i++) {
      if ((own | blocked) >> i & 1) continue;
      const after = blocked | 1 << i;
      const key = [...cuts, ids[cells[i]!]!].join(' ');
      // Escolhe a resposta que garante a ligação no menor número de jogadas; em caso de empate, a mais próxima da peça.
      let reply = -1, best = Infinity;
      for (const j of order) {
        if ((own | after) >> j & 1 || !solve(own | 1 << j, after, true)) continue;
        const need = depth(own | 1 << j, after);
        if (need < best) { best = need; reply = j; }
      }
      if (reply < 0) throw new Error('A zona não garante a ligação');
      table[key] = ids[cells[reply]!]!;
      if (!reach(own | 1 << reply, after, false)) visit(own | 1 << reply, after, [...cuts, ids[cells[i]!]!]);
      else table[key] += ' ligado';
    }
  };
  visit(0, 0, []);
  return table;
}

function makeSolver(start: number, side: number, zone: number[]) {
  const cells = zone.filter(node => node !== start);
  const bit = new Map(cells.map((node, i) => [node, i]));
  if (cells.length > 26) throw new Error('Zona demasiado grande');
  const local = cells.map(node => neighbors[node]!.flatMap(next => bit.has(next) ? [bit.get(next)!] : []));
  const fromStart = neighbors[start]!.flatMap(next => bit.has(next) ? [bit.get(next)!] : []);
  const goal = cells.reduce((mask, node, i) => mask | (sideMask[node]! & (1 << side) ? 1 << i : 0), 0);
  const memo = new Map<number, boolean>();
  // 0: o ligador já chegou; 1: ainda pode chegar; 2: já não pode.
  const reach = (own: number, blocked: number, throughEmpty: boolean) => {
    let seen = 0;
    const stack: number[] = [];
    for (const i of fromStart) if (!(blocked >> i & 1) && (throughEmpty || own >> i & 1)) { seen |= 1 << i; stack.push(i); }
    while (stack.length) {
      const i = stack.pop()!;
      if (goal >> i & 1) return true;
      for (const j of local[i]!) {
        if (seen >> j & 1 || blocked >> j & 1 || !(throughEmpty || own >> j & 1)) continue;
        seen |= 1 << j; stack.push(j);
      }
    }
    return false;
  };
  const solve = (own: number, blocked: number, cutterToMove: boolean): boolean => {
    if (reach(own, blocked, false)) return true;
    if (!reach(own, blocked, true)) return false;
    const key = (own * 2 ** 26 + blocked) * 2 + Number(cutterToMove);
    const cached = memo.get(key);
    if (cached !== undefined) return cached;
    let result = cutterToMove;
    for (let i = 0; i < cells.length; i++) {
      if ((own | blocked) >> i & 1) continue;
      if (cutterToMove) { if (!solve(own, blocked | 1 << i, false)) { result = false; break; } }
      else if (solve(own | 1 << i, blocked, true)) { result = true; break; }
    }
    memo.set(key, result);
    return result;
  };
  return { cells, solve, reach };
}

/** Reduz a zona casa a casa enquanto a ligação continuar provada. */
export function minimalZone(start: number, side: number, zone: number[]): number[] {
  let current = [...zone];
  // Tira primeiro as casas mais afastadas da peça.
  const far = distancesFrom([start]);
  for (const node of [...zone].sort((a, b) => far[b]! - far[a]!)) {
    if (node === start) continue;
    const trial = current.filter(cell => cell !== node);
    if (connects(start, side, trial)) current = trial;
  }
  return current;
}

if (import.meta.main) {
  const results = [];
  for (const { rep, members } of classes) {
    for (let side = 0; side < 3; side++) {
      const depth = sideDistance[side]![rep]!;
      if (depth < 1 || depth > 2 || sideMask[rep]) continue; // a 4.ª linha excede a pesquisa exaustiva simples
      // Só o lado mais próximo de cada casa representante.
      if (depth !== Math.min(...sideDistance.map(d => d[rep]!))) continue;
      const around = distancesFrom([rep]);
      let found: number[] | null = null;
      for (const width of [1, 2, 3, 4]) {
        const zone = ids.flatMap((_, node) => sideDistance[side]![node]! <= depth && around[node]! <= depth + width - 1 ? [node] : []);
        if (zone.length > 27) break;
        if (connects(rep, side, zone)) { found = minimalZone(rep, side, zone); break; }
      }
      results.push({ node: ids[rep]!, line: depth + 1, side: sides[side]!, classSize: members.length, connected: !!found,
        zone: found ? found.filter(n => n !== rep).map(n => ids[n]!) : null });
      console.log(ids[rep], 'linha', depth + 1, sides[side], found ? `ligada; zona ${found.length - 1}: ${found.filter(n => n !== rep).map(n => ids[n]).join(' ')}` : 'não provada');
    }
  }
  writeFileSync('artifacts/y-arena/n5-selfplay/templates.json', JSON.stringify(results, null, 1));
}
