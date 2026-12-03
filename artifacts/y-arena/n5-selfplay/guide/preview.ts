// Folha de contacto para escolher posições-exemplo.
// Uso: bun …/guide/preview.ts <saida.html> <partida>:<colocações>[:espinha] …
import { readFileSync, writeFileSync } from 'node:fs';
import { load, placementsOf, spine } from '../analyze';
import { ids } from '../geometry';
import { boardSvg, gridDefs, type Diagram } from './board-svg';

const here = 'artifacts/y-arena/n5-selfplay/guide/';
export function page(body: string) {
  return `<meta charset="utf-8"><style>${readFileSync(here + 'style.css', 'utf8')}</style>${gridDefs()}<div class="wrap" style="max-width:70rem">${body}</div>`;
}
export function position(gameId: string, plies: number, extra: Partial<Diagram> = {}, games = [...load('natural'), ...load('forced')]): Diagram {
  const game = games.find(g => g.id === gameId);
  if (!game) throw new Error('Partida desconhecida: ' + gameId);
  const moves = placementsOf(game).slice(0, plies);
  const stones = Object.fromEntries(moves.map((node, ply) => [ids[node]!, ply % 2 === 0 ? 'a' : 'v'] as const));
  const numbers = Object.fromEntries(moves.map((node, ply) => [ids[node]!, ply + 1]));
  return { title: `${gameId} após ${plies} colocações`, stones, numbers, last: ids[moves.at(-1)!], ...extra };
}

if (import.meta.main) {
  const [output, ...specs] = process.argv.slice(2);
  const games = [...load('natural'), ...load('forced')];
  const figures = specs.map(spec => {
    const [id, plies, flag] = spec.split(':');
    const game = games.find(g => g.id === id)!;
    const count = plies === 'fim' ? placementsOf(game).length : Number(plies);
    const d = position(id!, count, { sides: true }, games);
    if (flag === 'espinha') {
      const board = new Uint8Array(93);
      placementsOf(game).forEach((node, ply) => { board[node] = ply % 2 === 0 ? 1 : 2; });
      d.marks = spine(board, game.winnerColor === 'azul' ? 1 : 2).nodes.map(node => ({ id: ids[node]!, kind: 'key' as const }));
    }
    return `<figure style="width:520px;display:inline-grid"><div class="board-box">${boardSvg(d)}</div><figcaption>${spec} · ${game.actions.slice(0, 2).join(' ')} · vence ${game.winnerColor}</figcaption></figure>`;
  });
  writeFileSync(output!, page(figures.join('')));
}
