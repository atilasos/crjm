import { boardRow } from '../board-row';
import {
  type AtariGoRulesVersion,
  type AtariGoState,
  type Celula,
  type MotivoEmpate,
  type Posicao,
  type Grupo,
  PEDRAS_POR_COR,
  REGRAS_CRJM_2027,
  TAMANHO_TABULEIRO,
} from './types';
import type { GameMode, GameStatus, Player } from '../../types';

// Criar tabuleiro inicial vazio
export function criarTabuleiroInicial(): Celula[][] {
  return Array(TAMANHO_TABULEIRO)
    .fill(null)
    .map(() => Array(TAMANHO_TABULEIRO).fill('vazia'));
}

// Verificar se posição está dentro do tabuleiro
function dentroDoTabuleiro(pos: Posicao): boolean {
  return pos.linha >= 0 && pos.linha < TAMANHO_TABULEIRO && 
         pos.coluna >= 0 && pos.coluna < TAMANHO_TABULEIRO;
}

// Obter vizinhos ortogonais de uma posição
function getVizinhos(pos: Posicao): Posicao[] {
  const vizinhos: Posicao[] = [
    { linha: pos.linha - 1, coluna: pos.coluna },
    { linha: pos.linha + 1, coluna: pos.coluna },
    { linha: pos.linha, coluna: pos.coluna - 1 },
    { linha: pos.linha, coluna: pos.coluna + 1 },
  ];
  return vizinhos.filter(dentroDoTabuleiro);
}

// Obter a cor do jogador atual
function getCorJogador(jogador: Player): 'preta' | 'branca' {
  return jogador === 'jogador1' ? 'preta' : 'branca';
}

// Obter a cor do adversário
function getCorAdversario(jogador: Player): 'preta' | 'branca' {
  return jogador === 'jogador1' ? 'branca' : 'preta';
}

const SIZE = TAMANHO_TABULEIRO;
const CELLS = SIZE * SIZE;
const rows = Uint8Array.from({ length: CELLS }, (_, i) => Math.floor(i / SIZE));
const cols = Uint8Array.from({ length: CELLS }, (_, i) => i % SIZE);
const neighbors = Array.from({ length: CELLS }, (_, i) => {
  const row = rows[i]!, col = cols[i]!;
  const adjacent: number[] = [];
  if (row > 0) adjacent.push(i - SIZE);
  if (row + 1 < SIZE) adjacent.push(i + SIZE);
  if (col > 0) adjacent.push(i - 1);
  if (col + 1 < SIZE) adjacent.push(i + 1);
  return adjacent;
});
const stones = new Uint8Array(CELLS);
const liberties = new Uint8Array(CELLS);
const visited = new Uint32Array(CELLS);
const groupsSeen = new Uint32Array(CELLS);
let stamp = 0;
let libertyCount = 0;

function nextStamp(): number {
  stamp = (stamp + 1) >>> 0;
  if (stamp === 0) {
    visited.fill(0);
    groupsSeen.fill(0);
    stamp = 1;
  }
  return stamp;
}

function position(index: number): Posicao {
  return { linha: rows[index]!, coluna: cols[index]! };
}

function readCell(board: Celula[][], index: number): Celula | undefined {
  return boardRow(board, rows[index]!)[cols[index]!];
}

// The queue also serves as the ordered list of stones in the group.
function scanGroup(
  board: Celula[][], start: number, color: Celula | undefined, blocked = -1,
): number {
  const mark = nextStamp();
  visited[start] = mark;
  stones[0] = start;
  let length = 1;
  libertyCount = 0;
  for (let i = 0; i < length; i++) {
    for (const next of neighbors[stones[i]!]!) {
      if (next === blocked || visited[next] === mark) continue;
      const cell = readCell(board, next);
      if (cell === color) {
        visited[next] = mark;
        stones[length++] = next;
      } else if (cell === 'vazia') {
        visited[next] = mark;
        liberties[libertyCount++] = next;
      }
    }
  }
  return length;
}

function groupResult(color: 'preta' | 'branca', length: number, first?: Posicao): Grupo {
  const pedras: Posicao[] = new Array(length);
  for (let i = 0; i < length; i++) pedras[i] = i === 0 && first ? first : position(stones[i]!);
  const liberdades: Posicao[] = new Array(libertyCount);
  for (let i = 0; i < libertyCount; i++) liberdades[i] = position(liberties[i]!);
  return { cor: color, pedras, liberdades };
}

function scanIrregularGroup(board: Celula[][], pos: Posicao, cor: Grupo['cor']): Grupo {
  const pedras = [pos];
  const liberdades: Posicao[] = [];
  const seen = new Set<number>();
  for (let i = 0; i < pedras.length; i++) {
    for (const next of getVizinhos(pedras[i]!)) {
      const index = next.linha * SIZE + next.coluna;
      if (seen.has(index)) continue;
      const cell = boardRow(board, next.linha)[next.coluna];
      if (cell === cor) pedras.push(next);
      else if (cell === 'vazia') liberdades.push(next);
      seen.add(index);
    }
  }
  return { cor, pedras, liberdades };
}

export function encontrarGrupo(tabuleiro: Celula[][], pos: Posicao): Grupo | null {
  const cor = boardRow(tabuleiro, pos.linha)[pos.coluna];
  if (cor === 'vazia') return null;
  if (!dentroDoTabuleiro(pos) || !Number.isInteger(pos.coluna)) {
    return scanIrregularGroup(tabuleiro, pos, cor as Grupo['cor']);
  }
  return groupResult(cor as Grupo['cor'], scanGroup(tabuleiro, pos.linha * SIZE + pos.coluna, cor), pos);
}

function collectGroups(tabuleiro: Celula[][], cor: Grupo['cor'], atariOnly: boolean): Grupo[] {
  const groups: Grupo[] = [];
  const mark = nextStamp();
  for (let row = 0; row < SIZE; row++) {
    const cells = boardRow(tabuleiro, row);
    for (let col = 0; col < SIZE; col++) {
      const index = row * SIZE + col;
      if (cells[col] !== cor || groupsSeen[index] === mark) continue;
      const length = scanGroup(tabuleiro, index, cor);
      for (let i = 0; i < length; i++) groupsSeen[stones[i]!] = mark;
      if (!atariOnly || libertyCount === 1) groups.push(groupResult(cor, length));
    }
  }
  return groups;
}

export function encontrarTodosGrupos(tabuleiro: Celula[][], cor: Grupo['cor']): Grupo[] {
  return collectGroups(tabuleiro, cor, false);
}

/** Número de pedras de uma cor no tabuleiro. Antes da primeira captura é igual ao gasto. */
export function contarPedras(tabuleiro: Celula[][], cor: 'preta' | 'branca'): number {
  let total = 0;
  for (const linha of tabuleiro) {
    for (const celula of linha) if (celula === cor) total += 1;
  }
  return total;
}

/** `crjm-2027`: o jogador já gastou as 40 pedras e não pode colocar mais nenhuma. */
export function reservaEsgotada(
  tabuleiro: Celula[][],
  jogador: Player,
  rulesVersion?: AtariGoRulesVersion,
): boolean {
  return rulesVersion === REGRAS_CRJM_2027 &&
    contarPedras(tabuleiro, getCorJogador(jogador)) >= PEDRAS_POR_COR;
}

// A placed stone removes one liberty from each adjacent enemy group.
export function verificarCapturas(tabuleiro: Celula[][], pos: Posicao, corJogador: Grupo['cor']): Posicao[] {
  const enemy = corJogador === 'preta' ? 'branca' : 'preta';
  const captured: Posicao[] = [];
  const index = pos.linha * SIZE + pos.coluna;
  boardRow(tabuleiro, pos.linha);
  if (!dentroDoTabuleiro(pos) || !Number.isInteger(pos.coluna)) {
    const copy = tabuleiro.map(row => [...row]);
    boardRow(copy, pos.linha)[pos.coluna] = corJogador;
    for (const next of getVizinhos(pos)) {
      if (boardRow(copy, next.linha)[next.coluna] !== enemy) continue;
      const group = encontrarGrupo(copy, next);
      if (group?.liberdades.length === 0) {
        for (const stone of group.pedras) {
          if (!captured.some(item => item.linha === stone.linha && item.coluna === stone.coluna)) captured.push(stone);
        }
      }
    }
    return captured;
  }
  const mark = nextStamp();
  for (const next of neighbors[index]!) {
    if (groupsSeen[next] === mark || readCell(tabuleiro, next) !== enemy) continue;
    const length = scanGroup(tabuleiro, next, enemy, index);
    for (let i = 0; i < length; i++) {
      const stone = stones[i]!;
      groupsSeen[stone] = mark;
      if (libertyCount === 0) captured.push(position(stone));
    }
  }
  return captured;
}

// Calcular jogadas válidas (sem `rulesVersion`: regras legadas de torneio)
export function calcularJogadasValidas(
  tabuleiro: Celula[][],
  jogador: Player,
  rulesVersion?: AtariGoRulesVersion,
): Posicao[] {
  const moves: Posicao[] = [];
  if (reservaEsgotada(tabuleiro, jogador, rulesVersion)) return moves;
  const own = getCorJogador(jogador);
  for (let row = 0; row < SIZE; row++) {
    const cells = boardRow(tabuleiro, row);
    for (let col = 0; col < SIZE; col++) {
      if (cells[col] !== 'vazia') continue;
      const up = row > 0 ? boardRow(tabuleiro, row - 1)[col] : undefined;
      const down = row + 1 < SIZE ? boardRow(tabuleiro, row + 1)[col] : undefined;
      const left = col > 0 ? cells[col - 1] : undefined;
      const right = col + 1 < SIZE ? cells[col + 1] : undefined;
      if (up === 'vazia' || down === 'vazia' || left === 'vazia' || right === 'vazia') {
        moves.push({ linha: row, coluna: col });
        continue;
      }

      const index = row * SIZE + col;
      for (const next of neighbors[index]!) {
        const color = readCell(tabuleiro, next);
        if (color === undefined) continue;
        scanGroup(tabuleiro, next, color, index);
        if (color === own ? libertyCount > 0 : libertyCount === 0) {
          moves.push({ linha: row, coluna: col });
          break;
        }
      }
    }
  }
  return moves;
}

// Criar estado inicial do jogo. Por omissão usa as regras legadas de torneio;
// o portal passa explicitamente `REGRAS_CRJM_2027`.
export function criarEstadoInicial(
  modo: GameMode,
  rulesVersion?: AtariGoRulesVersion,
): AtariGoState {
  const tabuleiro = criarTabuleiroInicial();
  const jogadasValidas = calcularJogadasValidas(tabuleiro, 'jogador1', rulesVersion);

  return {
    ...(rulesVersion === undefined ? {} : { rulesVersion }),
    tabuleiro,
    modo,
    jogadorAtual: 'jogador1', // Pretas começam
    estado: 'a-jogar',
    jogadasValidas,
    ultimaJogada: null,
    pedrasCapturadas: { pretas: 0, brancas: 0 },
  };
}

// Verificar se uma jogada é válida
export function isJogadaValida(state: AtariGoState, pos: Posicao): boolean {
  return state.jogadasValidas.some(
    j => j.linha === pos.linha && j.coluna === pos.coluna
  );
}

// Colocar uma pedra no tabuleiro
export function colocarPedra(state: AtariGoState, pos: Posicao): AtariGoState {
  if (!isJogadaValida(state, pos)) return state;
  if (reservaEsgotada(state.tabuleiro, state.jogadorAtual, state.rulesVersion)) return state;

  const novoTabuleiro = state.tabuleiro.map(linha => [...linha]);
  const corJogador = getCorJogador(state.jogadorAtual);
  
  // Colocar a pedra
  boardRow(novoTabuleiro, pos.linha)[pos.coluna] = corJogador;

  // Verificar e executar capturas
  const pedrasCapturadas = verificarCapturas(state.tabuleiro, pos, corJogador);
  
  // Remover pedras capturadas do tabuleiro
  for (const pedra of pedrasCapturadas) {
    boardRow(novoTabuleiro, pedra.linha)[pedra.coluna] = 'vazia';
  }

  // Atualizar contadores de capturas
  const novasCapturas = { ...state.pedrasCapturadas };
  if (pedrasCapturadas.length > 0) {
    if (corJogador === 'preta') {
      novasCapturas.brancas += pedrasCapturadas.length;
    } else {
      novasCapturas.pretas += pedrasCapturadas.length;
    }
  }

  // Verificar vitória (primeira captura)
  let novoEstado: GameStatus = 'a-jogar';
  if (pedrasCapturadas.length > 0) {
    // O jogador atual fez a primeira captura e VENCE!
    novoEstado = state.jogadorAtual === 'jogador1' ? 'vitoria-jogador1' : 'vitoria-jogador2';
  }

  const proximoJogador: Player = state.jogadorAtual === 'jogador1' ? 'jogador2' : 'jogador1';
  
  // Se o jogo não acabou, calcular jogadas válidas para o próximo jogador
  let jogadasProximoJogador: Posicao[] = [];
  let motivoEmpate: MotivoEmpate | undefined;
  if (novoEstado === 'a-jogar') {
    if (reservaEsgotada(novoTabuleiro, proximoJogador, state.rulesVersion)) {
      // crjm-2027: quem captura com a 40.ª pedra ganha (tratado acima); se o
      // jogador seguinte já gastou as 40 pedras, a partida termina empatada.
      novoEstado = 'empate';
      motivoEmpate = 'reserva-esgotada';
    } else {
      jogadasProximoJogador = calcularJogadasValidas(novoTabuleiro, proximoJogador, state.rulesVersion);

      // Se não houver jogadas válidas, o jogo empata (muito raro em Atari Go)
      if (jogadasProximoJogador.length === 0) {
        novoEstado = 'empate';
        if (state.rulesVersion === REGRAS_CRJM_2027) motivoEmpate = 'sem-lance-legal';
      }
    }
  }

  return {
    ...state,
    ...(motivoEmpate === undefined ? {} : { motivoEmpate }),
    tabuleiro: novoTabuleiro,
    jogadorAtual: proximoJogador,
    estado: novoEstado,
    jogadasValidas: jogadasProximoJogador,
    ultimaJogada: pos,
    pedrasCapturadas: novasCapturas,
  };
}

// Encontrar grupos em atari (com apenas 1 liberdade)
export function encontrarGruposEmAtari(tabuleiro: Celula[][], cor: 'preta' | 'branca'): Grupo[] {
  return collectGroups(tabuleiro, cor, true);
}

// IA do computador para Atari Go
export function jogadaComputador(state: AtariGoState): AtariGoState {
  const jogadas = state.jogadasValidas;
  if (jogadas.length === 0) return state;

  const corJogador = getCorJogador(state.jogadorAtual);
  const corAdversario = getCorAdversario(state.jogadorAtual);

  const gruposNossosEmAtari = encontrarGruposEmAtari(state.tabuleiro, corJogador);

  let bestMove = jogadas[0]!;
  let bestScore = -Infinity;
  for (const move of jogadas) {
    let score = 10_000;
    if (verificarCapturas(state.tabuleiro, move, corJogador).length === 0) {
      const board = state.tabuleiro.map(row => [...row]);
      boardRow(board, move.linha)[move.coluna] = corJogador;
      score = 0;
      for (const group of gruposNossosEmAtari) {
        const first = group.pedras[0];
        if (!first) throw new TypeError('Group stone is missing.');
        if ((encontrarGrupo(board, first)?.liberdades.length ?? 0) > 1) score += 500;
      }
      score += (encontrarGrupo(board, move)?.liberdades.length ?? 0) * 10;
      for (const group of encontrarTodosGrupos(board, corAdversario)) {
        const liberties = group.liberdades.length;
        score += (4 - liberties) * 5 + (liberties === 1 ? 200 : 0);
      }

      let adjacentEmpty = 0, adjacentOwn = 0;
      for (const pos of getVizinhos(move)) {
        const cell = boardRow(state.tabuleiro, pos.linha)[pos.coluna];
        if (cell === 'vazia') adjacentEmpty++;
        if (cell === corJogador) adjacentOwn++;
      }
      const center = TAMANHO_TABULEIRO / 2;
      score -= (Math.abs(move.linha - center) + Math.abs(move.coluna - center)) * 2;
      score += adjacentOwn * 15;
      if (adjacentOwn >= 2 && adjacentEmpty <= 1) score -= 20;
      score += Math.random() * 5;
    }
    if (score > bestScore) {
      bestScore = score;
      bestMove = move;
    }
  }
  return colocarPedra(state, bestMove);
}

