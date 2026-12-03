// Ferramentas para escolher exemplos: lista de partidas, curva de avaliação por
// simulações e posições com vitória forçada. Uso: bun …/mine.ts <comando> …
import { PlayoutBoard } from '../../../src/games/y/ai/bridge-playouts';
import { VirtualConnection } from '../../../src/games/y/ai/virtual-connection';
import { load, missing, placementsOf, ring, spine, type Game } from './analyze';
import { bridges, edgeBridges, ids, neighbors, sideMask, size } from './geometry';

export function boardAt(game: Game, plies: number) {
  const board = new Uint8Array(size);
  placementsOf(game).slice(0, plies).forEach((node, ply) => { board[node] = ply % 2 === 0 ? 1 : 2; });
  return board;
}
/** Probabilidade de Azul vencer em simulações ao acaso que reparam pontes. */
export function estimate(board: Uint8Array, toMove: 1 | 2, last: number, trials: number, seed: number) {
  let state = seed >>> 0;
  const random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
  const free = [...board].flatMap((value, node) => value ? [] : [node]);
  const sim = new PlayoutBoard(board, free);
  let blue = 0;
  for (let i = 0; i < trials; i++) { sim.reset(); blue += Number(sim.finish(toMove, last, random, true) === 1); }
  return blue / trials;
}
export interface PendingLink { kind: 'ponte' | 'bordo'; carriers: [number, number] }
/** Vitória virtual que se verifica à mão: os grupos de `color`, mais um máximo de três pontes ou
 * pontes de bordo livres e sem casas em comum, tocam nos três lados. Devolve essas ligações,
 * `null` se o grupo já ganhou, `undefined` se não há vitória virtual deste tipo. */
export function simpleVirtual(board: Uint8Array, color: number): PendingLink[] | null | undefined {
  const group = new Int16Array(size).fill(-1), masks: number[] = [];
  for (let start = 0; start < size; start++) {
    if (board[start] !== color || group[start]! >= 0) continue;
    const queue = [start]; let mask = 0;
    group[start] = masks.length;
    for (const node of queue) {
      mask |= sideMask[node]!;
      for (const next of neighbors[node]!) if (board[next] === color && group[next]! < 0) { group[next] = masks.length; queue.push(next); }
    }
    masks.push(mask);
  }
  type Link = PendingLink & { a: number; b: number; side: number };
  const links: Link[] = [];
  for (const b of bridges) if (board[b.a] === color && board[b.b] === color && group[b.a] !== group[b.b] && !board[b.carriers[0]] && !board[b.carriers[1]]) links.push({ kind: 'ponte', a: group[b.a]!, b: group[b.b]!, side: -1, carriers: b.carriers });
  for (const e of edgeBridges) if (board[e.node] === color && !board[e.carriers[0]] && !board[e.carriers[1]]) links.push({ kind: 'bordo', a: group[e.node]!, b: -1, side: e.side, carriers: e.carriers });
  const wins = (set: Link[]) => {
    const cells = set.flatMap(link => link.carriers);
    if (new Set(cells).size !== cells.length) return false;
    const parent = masks.map((_, i) => i);
    const find = (x: number): number => parent[x] === x ? x : (parent[x] = find(parent[x]!));
    for (const link of set) if (link.kind === 'ponte') parent[find(link.a)] = find(link.b);
    const total = masks.map(() => 0);
    masks.forEach((mask, i) => { total[find(i)]! |= mask; });
    for (const link of set) if (link.kind === 'bordo') total[find(link.a)]! |= 1 << link.side;
    return total.some(mask => mask === 7);
  };
  const plain = (set: Link[]) => set.map(({ kind, carriers }) => ({ kind, carriers }));
  if (wins([])) return null;
  for (let i = 0; i < links.length; i++) if (wins([links[i]!])) return plain([links[i]!]);
  for (let i = 0; i < links.length; i++) for (let j = i + 1; j < links.length; j++) if (wins([links[i]!, links[j]!])) return plain([links[i]!, links[j]!]);
  for (let i = 0; i < links.length; i++) for (let j = i + 1; j < links.length; j++) for (let k = j + 1; k < links.length; k++) if (wins([links[i]!, links[j]!, links[k]!])) return plain([links[i]!, links[j]!, links[k]!]);
  return undefined;
}
/** Casas que vencem já para `color`. */
export function winningCells(board: Uint8Array, color: number): number[] {
  const result: number[] = [];
  for (let node = 0; node < size; node++) {
    if (board[node]) continue;
    board[node] = color;
    if (touchesAll(board, node, color)) result.push(node);
    board[node] = 0;
  }
  return result;
}
function touchesAll(board: Uint8Array, start: number, color: number) {
  let mask = 0;
  const seen = new Uint8Array(size); seen[start] = 1;
  const queue = [start];
  for (const node of queue) {
    mask |= sideMask[node]!;
    for (const next of neighbors[node]!) if (!seen[next] && board[next] === color) { seen[next] = 1; queue.push(next); }
  }
  return mask === 7;
}
/** Jogadas de `color` que ganham à força em duas jogadas: depois delas, contra
 * qualquer resposta, `color` tem uma casa que vence (e o adversário não vence antes). */
export function forcedInTwo(board: Uint8Array, color: number): number[] {
  const enemy = 3 - color, result: number[] = [];
  for (let node = 0; node < size; node++) {
    if (board[node]) continue;
    board[node] = color;
    if (!touchesAll(board, node, color) && winningCells(board, enemy).length === 0 && winningCells(board, color).length >= 2) {
      let holds = true;
      for (let reply = 0; reply < size && holds; reply++) {
        if (board[reply]) continue;
        board[reply] = enemy;
        if (winningCells(board, color).length === 0) holds = false;
        board[reply] = 0;
      }
      if (holds) result.push(node);
    }
    board[node] = 0;
  }
  return result;
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2);
  const games = [...load('natural'), ...load('forced')];
  const byId = new Map(games.map(g => [g.id, g]));
  const virtual = new VirtualConnection();
  if (command === 'list') {
    for (const g of games.filter(g => g.mode === (args[0] ?? 'natural') && !g.clockCuts)) {
      const moves = placementsOf(g), winner = g.winnerColor === 'azul' ? 1 : 2;
      let firstVirtual = -1;
      const board = new Uint8Array(size);
      moves.forEach((node, ply) => { board[node] = ply % 2 === 0 ? 1 : 2; if (firstVirtual < 0 && board[node] === winner && virtual.provesWin(board, winner as 1 | 2)) firstVirtual = ply; });
      const s = spine(board, winner);
      console.log(g.id, 'n', moves.length, g.actions[1] === 'swap' ? 'troca' : '-', g.actions[0], 'vence', g.winnerColor, g.winnerSeat, 'virtual', moves.length - 1 - firstVirtual, 'espinha', s.length, 'junção', ids[s.junction], 'anel', ring[s.junction]);
    }
  } else if (command === 'curve') {
    const g = byId.get(args[0]!)!;
    const moves = placementsOf(g);
    console.log(g.actions.join(' '));
    for (let ply = 1; ply <= moves.length; ply++) {
      const board = boardAt(g, ply);
      const toMove = (ply % 2 === 0 ? 1 : 2) as 1 | 2;
      const done = ply === moves.length;
      const p = done ? (g.winnerColor === 'azul' ? 1 : 0) : estimate(board, toMove, moves[ply - 1]!, 4000, 12345 + ply);
      const node = moves[ply - 1]!, color = ply % 2 === 1 ? 1 : 2;
      const before = boardAt(g, ply - 1);
      const tags: string[] = [];
      if (neighbors[node]!.some(n => before[n] === color)) tags.push('lig');
      if (bridges.some(b => (b.a === node && before[b.b] === color || b.b === node && before[b.a] === color) && !before[b.carriers[0]] && !before[b.carriers[1]])) tags.push('ponte');
      if (ply > 1 && neighbors[node]!.includes(moves[ply - 2]!)) tags.push('colado');
      const wins = winningCells(board, color).length;
      if (wins) tags.push(`ameaça×${wins}`);
      if (virtual.provesWin(board, color as 1 | 2)) tags.push('VIRTUAL');
      console.log(String(ply).padStart(2), color === 1 ? 'A' : 'V', ids[node]!.padEnd(3), `anel${ring[node]}`, `azul ${(100 * p).toFixed(0).padStart(3)}%`, `falta A${missing(board, 1)} V${missing(board, 2)}`, tags.join(' '));
    }
  } else if (command === 'forced') {
    // Posições das partidas em que quem joga tem vitória forçada em duas jogadas com solução única.
    let shown = 0;
    for (const g of games.filter(g => !g.clockCuts)) {
      const moves = placementsOf(g);
      for (let ply = 20; ply < moves.length - 2 && shown < Number(args[0] ?? 40); ply++) {
        const board = boardAt(g, ply), color = ply % 2 === 0 ? 1 : 2;
        if (winningCells(board, color).length || winningCells(board, 3 - color).length) continue;
        const wins = forcedInTwo(board, color);
        if (wins.length !== 1) continue;
        console.log(g.id, 'colocações', ply, 'joga', color === 1 ? 'Azul' : 'Vermelho', 'solução', ids[wins[0]!], 'jogado', ids[moves[ply]!], 'fim em', moves.length);
        shown++;
        break;
      }
    }
  }
}
