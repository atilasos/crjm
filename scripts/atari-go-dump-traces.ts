/**
 * atari-go-dump-traces.ts
 *
 * Joga N partidas aleatórias de Atari Go 9x9 usando as regras TypeScript
 * (src/games/atari-go/logic.ts — fonte de verdade) e escreve um trace JSONL
 * em training/traces/atari-go-traces.jsonl, um objeto por ply:
 *
 *   { game, ply, board, toPlay, legalMoves, movePlayed, captured, status }
 *
 * - board: array de 81 (0=vazia, 1=preta, 2=branca), estado ANTES da jogada
 * - toPlay: 1 (pretas) | 2 (brancas)
 * - legalMoves: índices linha*9+coluna das jogadas legais nesse estado
 * - movePlayed: índice da jogada efetuada
 * - captured: true se a jogada capturou (=> vitória do jogador que jogou)
 * - status: estado APÓS a jogada: 'ongoing' | 'win' | 'draw'
 *
 * Uso: bun scripts/atari-go-dump-traces.ts [--games N] [--seed S] [--out caminho]
 *      [--rules crjm-2027]
 *
 * A versão explícita acrescenta o tabuleiro pós-jogada, as pedras removidas,
 * o vencedor e o motivo do empate. Inclui os diagramas da ficha e os limites
 * da reserva. Sem a opção, preserva o formato e as regras de torneio.
 */

import assert from 'node:assert/strict';
import { boardRow } from '../src/games/board-row';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  calcularJogadasValidas,
  criarEstadoInicial,
  colocarPedra,
  encontrarGrupo,
} from '../src/games/atari-go/logic';
import {
  type AtariGoRulesVersion, type AtariGoState, type Celula, type Posicao,
  REGRAS_CRJM_2027, TAMANHO_TABULEIRO,
} from '../src/games/atari-go/types';

// RNG determinístico (mulberry32)
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function parseArgs() {
  const argv = process.argv.slice(2);
  let games = 500;
  let seed = 20260717;
  let rulesVersion: AtariGoRulesVersion | undefined;
  let out = join(import.meta.dir, '..', 'training', 'traces', 'atari-go-traces.jsonl');
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag !== '--games' && flag !== '--seed' && flag !== '--out' && flag !== '--rules') continue;
    const value = argv[++i];
    if (value === undefined) throw new Error(`Missing value for ${flag}`);
    if (flag === '--games') games = parseInt(value, 10);
    else if (flag === '--seed') seed = parseInt(value, 10);
    else if (flag === '--rules') {
      if (value !== REGRAS_CRJM_2027) throw new Error(`--rules inválido: ${value}`);
      rulesVersion = value;
    }
    else out = value;
  }
  if (!Number.isFinite(games) || games <= 0) throw new Error(`--games inválido: ${games}`);
  return { games, seed, out, rulesVersion };
}

function boardToArray(tabuleiro: Celula[][]): number[] {
  const arr: number[] = new Array(81);
  for (let l = 0; l < TAMANHO_TABULEIRO; l++) {
    for (let c = 0; c < TAMANHO_TABULEIRO; c++) {
      const cel = boardRow(tabuleiro, l)[c];
      arr[l * 9 + c] = cel === 'vazia' ? 0 : cel === 'preta' ? 1 : 2;
    }
  }
  return arr;
}

function posToIndex(p: Posicao): number {
  return p.linha * 9 + p.coluna;
}

function indexToPos(point: number): Posicao {
  return { linha: Math.floor(point / 9), coluna: point % 9 };
}

function traceMove(
  state: AtariGoState, choice: Posicao, id: { game: number; ply: number } | { fixture: string },
) {
  const board = boardToArray(state.tabuleiro);
  const toPlay = state.jogadorAtual === 'jogador1' ? 1 : 2;
  const legalMoves = state.jogadasValidas.map(posToIndex).sort((a, b) => a - b);
  const next = colocarPedra(state, choice);
  const movePlayed = posToIndex(choice);
  assert.notEqual(next, state, `${JSON.stringify(id)}: jogada rejeitada ${movePlayed}`);
  const capturedCount = next.pedrasCapturadas.pretas + next.pedrasCapturadas.brancas -
    state.pedrasCapturadas.pretas - state.pedrasCapturadas.brancas;
  const captured = capturedCount > 0;
  const status = next.estado === 'a-jogar' ? 'ongoing' : next.estado === 'empate' ? 'draw' : 'win';
  assert.equal(status === 'win', captured, JSON.stringify(id));
  const trace = { ...id, board, toPlay, legalMoves, movePlayed, captured, status };
  if (!state.rulesVersion) return { next, trace };

  const nextBoard = boardToArray(next.tabuleiro);
  const capturedStones = board.flatMap((cell, point) => cell && !nextBoard[point] ? [point] : []);
  const winner = next.estado === 'vitoria-jogador1' ? 1 : next.estado === 'vitoria-jogador2' ? 2 : 0;
  const drawReason = next.motivoEmpate === 'reserva-esgotada' ? 'reserve' :
    next.motivoEmpate === 'sem-lance-legal' ? 'no-legal-moves' : null;
  assert.equal(capturedStones.length, capturedCount, JSON.stringify(id));
  return {
    next,
    trace: { ...trace, rulesVersion: state.rulesVersion, nextBoard, capturedStones, winner, drawReason },
  };
}

function boardFrom(rows: string[]): Celula[][] {
  return rows.map((row) =>
    [...row].map((cell): Celula => cell === 'X' ? 'preta' : cell === 'O' ? 'branca' : 'vazia'));
}

function makeReserveDraw(game: number): string[] {
  // 40 negras à esquerda, 39 brancas à direita, E5 e E1 vazias.
  const target = boardToArray(boardFrom([
    'XXXXXOOOO', 'XXXXXOOOO', 'XXXXXOOOO', 'XXXXXOOOO', 'XXXX.OOOO',
    'XXXXOOOOO', 'XXXXOOOOO', 'XXXXOOOOO', 'XXXX.OOOO',
  ]));
  const black = target.flatMap((cell, point) => cell === 1 ? [point] : []);
  const white = target.flatMap((cell, point) => cell === 2 ? [point] : []);
  assert.equal(black.length, 40);
  assert.equal(white.length, 39);
  white.push(40);

  let state = criarEstadoInicial('dois-jogadores', REGRAS_CRJM_2027);
  const sequence = black.flatMap((point, index) => [point, white[index]]);
  return sequence.map((point, ply) => {
    assert.ok(point !== undefined);
    const { next, trace } = traceMove(state, indexToPos(point), { game, ply });
    assert.equal(trace.status, ply === 79 ? 'draw' : 'ongoing');
    assert.equal(next.motivoEmpate, ply === 79 ? 'reserva-esgotada' : undefined);
    state = next;
    return JSON.stringify(trace);
  });
}

function fixtureMove(
  fixture: string,
  tabuleiro: Celula[][],
  jogadorAtual: AtariGoState['jogadorAtual'],
  point: number,
) {
  const rulesVersion = REGRAS_CRJM_2027;
  const state: AtariGoState = {
    rulesVersion, tabuleiro, jogadorAtual, modo: 'dois-jogadores', estado: 'a-jogar',
    jogadasValidas: calcularJogadasValidas(tabuleiro, jogadorAtual, rulesVersion),
    pedrasCapturadas: { pretas: 0, brancas: 0 }, ultimaJogada: null,
  };
  return traceMove(state, indexToPos(point), { fixture });
}

function makeFixtures(): string[] {
  const firstDiagram = boardFrom([
    '..O......', '..O......', 'OO..X....', '.........', '.........',
    '.........', 'XXX....XO', 'X..X...XO', '.XXX...XO',
  ]);
  const d3 = 57;
  const linked = fixtureMove('diagram-1-d3', firstDiagram, 'jogador1', d3);
  const liberties = encontrarGrupo(linked.next.tabuleiro, indexToPos(d3))?.liberdades
    .map(posToIndex).sort((a, b) => a - b);
  assert.deepEqual(liberties, [45, 46, 47, 48, 58, 64, 65, 67, 72, 76]);
  assert.equal(linked.trace.status, 'ongoing');

  const secondDiagram = boardFrom([
    'OXX....XO', '.OOX.....', 'OXX......', '.........', '.........',
    '.........', 'XXXXX....', 'OOOOX....', '.O.OX....',
  ]);
  const a8 = fixtureMove('diagram-2-a8', secondDiagram, 'jogador1', 9);
  const i8 = fixtureMove('diagram-2-i8', secondDiagram, 'jogador1', 17);
  assert.ok('capturedStones' in a8.trace && 'capturedStones' in i8.trace);
  assert.deepEqual(a8.trace.capturedStones, [0, 10, 11]);
  assert.deepEqual(i8.trace.capturedStones, [8]);
  for (const suicide of [72, 74]) assert.ok(!a8.trace.legalMoves.includes(suicide));

  const fortieth = fixtureMove('capture-on-40th-stone', boardFrom([
    '..XXXOOOO', 'XXXXXOOOO', 'XXXXXOOOO', 'XXXXXOOOO', 'XXXX.OOOO',
    'XXXXOOOOO', 'XXXXOOOOO', 'XXXXOOOOO', 'XXXXXOOOO',
  ]), 'jogador1', 40);
  assert.equal(fortieth.trace.board.filter(cell => cell === 1).length, 39);
  assert.equal(fortieth.trace.status, 'win');

  const noLegal = fixtureMove('draw-no-legal-moves', boardFrom([
    'XXXXXOOO.', 'XXXXXOOOO', 'XXXXXOOOO', 'XXXX.OOOO', 'XXXXOOOOO',
    'XXXXOOOOO', 'XXXXOOOOO', 'XXXXOOOOO', 'XXXXOOOO.',
  ]), 'jogador2', 8);
  assert.equal(noLegal.trace.status, 'draw');
  assert.equal(noLegal.next.motivoEmpate, 'sem-lance-legal');

  return [linked.trace, a8.trace, i8.trace, fortieth.trace, noLegal.trace]
    .map(trace => JSON.stringify(trace));
}

async function main() {
  const { games, seed, out, rulesVersion } = parseArgs();
  const rng = mulberry32(seed);
  mkdirSync(dirname(out), { recursive: true });

  const lines: string[] = [];
  let totalPlies = 0;
  const resultados = { win: 0, draw: 0 };

  for (let game = 0; game < games; game++) {
    let state = criarEstadoInicial('dois-jogadores', rulesVersion);
    let ply = 0;

    while (state.estado === 'a-jogar') {
      if (ply >= 81) {
        throw new Error(`jogo ${game}: excedeu 81 plies sem terminar (impossível)`);
      }
      if (state.jogadasValidas.length === 0) {
        throw new Error(`jogo ${game} ply ${ply}: estado 'a-jogar' sem jogadas legais`);
      }

      const escolha = state.jogadasValidas[Math.floor(rng() * state.jogadasValidas.length)];
      if (escolha === undefined) throw new TypeError('Selected legal move is missing.');
      const { next, trace } = traceMove(state, escolha, { game, ply });
      lines.push(JSON.stringify(trace));
      state = next;
      ply++;
      totalPlies++;
    }

    if (state.estado === 'empate') resultados.draw++;
    else resultados.win++;
  }

  if (rulesVersion) lines.push(...makeReserveDraw(games), ...makeFixtures());
  await Bun.write(out, lines.join('\n') + '\n');
  console.log(
    `OK: ${games} jogos${rulesVersion ? ' aleatórios' : ''}, ${totalPlies} plies, ${resultados.win} vitórias, ${resultados.draw} empates` +
    (rulesVersion ? ', 1 jogo de 80 plies e 5 posições de referência' : '') + ` -> ${out}`
  );
}

await main();
