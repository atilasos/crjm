// Mede o que o N5 faz nas posições de fim de jogo que um jogador pode contar à mão:
// vitória numa jogada, ameaça de vitória numa jogada e vitória forçada em duas (dupla ameaça).
// Uso: bun artifacts/y-arena/n5-selfplay/tactics.ts   → tactics.json
import { writeFileSync } from 'node:fs';
import { load, placementsOf } from './analyze';
import { bridges, neighbors, size } from './geometry';
import { forcedInTwo, simpleVirtual, winningCells } from './mine';

const games = [...load('natural'), ...load('forced')];
const bridgesAt = Array.from({ length: size }, (_, node) => bridges.filter(b => b.carriers.includes(node)));
const connected = (board: Uint8Array, a: number, b: number, color: number) => {
  const seen = new Uint8Array(size); seen[a] = 1;
  const queue = [a];
  for (const node of queue) for (const next of neighbors[node]!) if (!seen[next] && board[next] === color) { seen[next] = 1; queue.push(next); }
  return seen[b] === 1;
};
/** `enemy` tem uma jogada que lhe dá uma vitória virtual das que o programa reconhece. */
const virtualNext = (board: Uint8Array, enemy: number) => {
  for (let node = 0; node < size; node++) {
    if (board[node]) continue;
    board[node] = enemy;
    const found = simpleVirtual(board, enemy) !== undefined;
    board[node] = 0;
    if (found) return true;
  }
  return false;
};
const t = {
  games: games.length,
  // O jogador da vez tinha uma casa que ganhava já.
  winInOne: { seen: 0, played: 0 },
  // O adversário ameaçava ganhar numa só casa: tapou-a?
  blockOne: { seen: 0, blocked: 0 },
  // O adversário ameaçava em duas ou mais casas: já não havia defesa.
  lostToDouble: 0,
  // O jogador da vez tinha uma jogada que criava duas casas vencedoras sem defesa.
  doubleThreat: { seen: 0, played: 0, wonAnyway: 0 },
  // O adversário tinha essa jogada disponível: quem joga impediu-a?
  // `stoppable`: existia pelo menos uma jogada que tirava ao adversário a vitória em duas.
  stopDouble: { seen: 0, stopped: 0, stoppable: 0, stopperWon: 0 },
  // Entradas numa ponte necessária (a mesma definição de analyze.ts) em posições calmas: nenhum dos
  // dois tem uma casa vencedora nem uma jogada de dupla ameaça. `trap`: depois de qualquer reparação,
  // o adversário tem uma jogada que lhe dá a vitória virtual, e existe outra jogada que o impede.
  repairTrap: { quiet: 0, repaired: 0, trap: 0, avoided: 0, repairedAnyway: 0, avoidedWon: 0 },
  // Como acabaram as partidas.
  endings: { byDoubleThreat: 0, bySingleMissed: 0 },
};
for (const game of games) {
  const moves = placementsOf(game), board = new Uint8Array(size);
  const winner = game.winnerColor === 'azul' ? 1 : 2;
  let endedByDouble = false;
  for (let ply = 0; ply < moves.length; ply++) {
    const color = ply % 2 === 0 ? 1 : 2, enemy = 3 - color, node = moves[ply]!;
    const last = ply > 0 ? moves[ply - 1]! : -1;
    const others = last < 0 ? [] : bridgesAt[last]!
      .filter(b => board[b.a] === color && board[b.b] === color && !connected(board, b.a, b.b, color))
      .map(b => b.carriers[0] === last ? b.carriers[1] : b.carriers[0]).filter(other => !board[other]);
    if (others.length && !winningCells(board, 1).length && !winningCells(board, 2).length && !forcedInTwo(board, 1).length && !forcedInTwo(board, 2).length) {
      const r = t.repairTrap;
      r.quiet++; r.repaired += Number(others.includes(node));
      const afterMove = (move: number) => { board[move] = color; const bad = virtualNext(board, enemy); board[move] = 0; return bad; };
      if (simpleVirtual(board, enemy) === undefined && others.every(afterMove)) {
        const safe = [...board.keys()].filter(move => !board[move] && !afterMove(move));
        if (safe.length) {
          r.trap++; r.avoided += Number(safe.includes(node)); r.repairedAnyway += Number(others.includes(node));
          r.avoidedWon += Number(safe.includes(node) && color === winner);
        }
      }
    }
    if (ply >= 12) {
      const mine = winningCells(board, color);
      if (mine.length) { t.winInOne.seen++; t.winInOne.played += Number(mine.includes(node)); }
      else {
        const theirs = winningCells(board, enemy);
        if (theirs.length === 1) { t.blockOne.seen++; t.blockOne.blocked += Number(theirs[0] === node); if (theirs[0] !== node) t.endings.bySingleMissed++; }
        else if (theirs.length > 1) { t.lostToDouble++; endedByDouble = true; }
        else {
          const forcing = forcedInTwo(board, color);
          if (forcing.length) { t.doubleThreat.seen++; t.doubleThreat.played += Number(forcing.includes(node)); t.doubleThreat.wonAnyway += Number(!forcing.includes(node) && color === winner); }
          else if (forcedInTwo(board, enemy).length) {
            t.stopDouble.seen++;
            board[node] = color;
            const stopped = winningCells(board, enemy).length === 0 && forcedInTwo(board, enemy).length === 0;
            board[node] = 0;
            let stoppable = stopped;
            for (let other = 0; other < size && !stoppable; other++) {
              if (board[other]) continue;
              board[other] = color;
              stoppable = winningCells(board, enemy).length === 0 && forcedInTwo(board, enemy).length === 0;
              board[other] = 0;
            }
            t.stopDouble.stopped += Number(stopped); t.stopDouble.stoppable += Number(stoppable);
            t.stopDouble.stopperWon += Number(stopped && color === winner);
          }
        }
      }
    }
    board[node] = color;
  }
  t.endings.byDoubleThreat += Number(endedByDouble);
}
writeFileSync('artifacts/y-arena/n5-selfplay/tactics.json', JSON.stringify(t, null, 1) + '\n');
console.log(JSON.stringify(t));
