/**
 * Tipos de GameMove e GameState de rede conforme CLIENT-INTEGRATION_NEW.md
 * e funções de conversão entre formatos de rede e locais (UI).
 */
import type { GameId } from './protocol';
import type { YState, YMove } from '../games/y/types';
import { NOS } from '../games/y/board';
import type { FaiscaState, Jogada as FaiscaMove, Direcao } from '../games/faisca/types';
import type { GatosCaesState, Posicao as GatosCaesPosicao, Celula as GatosCaesCelula } from '../games/gatos-caes/types';
import type { DominorioState, Domino } from '../games/dominorio/types';
import type { QuelhasState, Segmento } from '../games/quelhas/types';
import type { ProdutoState, Posicao as ProdutoPosicao, JogadaDupla, Celula as ProdutoCelula } from '../games/produto/types';
import type { AtariGoState, Posicao as AtariGoPosicao, Celula as AtariGoCelula } from '../games/atari-go/types';
import type { NexState, Posicao as NexPosicao, Acao as NexAcao, AcaoColocacao, AcaoSubstituicao, Celula as NexCelula } from '../games/nex/types';
import type { GameStatus } from '../types';
import { calcularJogadasValidas as calcularJogadasValidasQuelhas } from '../games/quelhas/logic';
import { calcularPontuacao as calcularPontuacaoProduto } from '../games/produto/logic';

type Modo = 'vs-computador' | 'dois-jogadores';
type Seat = 'player1' | 'player2';
type Jogador = 'jogador1' | 'jogador2';
type RowCol = { row: number; col: number };

const toSeat = (jogador: Jogador): Seat => (jogador === 'jogador1' ? 'player1' : 'player2');
const toJogador = (seat: Seat): Jogador => (seat === 'player1' ? 'jogador1' : 'jogador2');

/** vitoria-jogadorN → playerN; empate → 'draw' (quando o jogo admite empate). */
function toWinner(estado: GameStatus): Seat | 'draw' | null {
  if (estado === 'vitoria-jogador1') return 'player1';
  if (estado === 'vitoria-jogador2') return 'player2';
  return estado === 'empate' ? 'draw' : null;
}
function toEstado(winner: Seat | 'draw' | null): GameStatus {
  if (winner === 'player1') return 'vitoria-jogador1';
  if (winner === 'player2') return 'vitoria-jogador2';
  return winner === 'draw' ? 'empate' : 'a-jogar';
}
/** Para jogos sem empate. */
const toWinnerNoDraw = (estado: GameStatus) => toWinner(estado) as Seat | null;

const invert = <K extends string, V extends string>(map: Record<K, V>) =>
  Object.fromEntries(Object.entries(map).map(([k, v]) => [v, k])) as Record<V, K>;
const mapGrid = <A extends string, B>(grid: A[][], map: Record<A, B>): B[][] => grid.map(row => row.map(c => map[c]));

/** Casas vazias por ordem de linha (aproximação local às jogadas válidas). */
function emptyCells<C>(grid: C[][], empty: C): Array<{ linha: number; coluna: number }> {
  const cells: Array<{ linha: number; coluna: number }> = [];
  grid.forEach((row, linha) => row.forEach((c, coluna) => { if (c === empty) cells.push({ linha, coluna }); }));
  return cells;
}

const STONES = { vazia: 'empty', preta: 'black', branca: 'white' } as const;
const COLORS = { preta: 'black', branca: 'white' } as const;

// ============================================================================
// GATOS & CÃES
// ============================================================================

export type NetworkGatosCaesCelula = 'empty' | 'cat' | 'dog';
export interface NetworkGatosCaesMove { row: number; col: number }
export interface NetworkGatosCaesState {
  board: NetworkGatosCaesCelula[][];
  currentPlayer: Seat;
  catCount: number;
  dogCount: number;
  lastMove: RowCol | null;
  winner: Seat | null;
  isFirstCatPlaced: boolean;
  isFirstDogPlaced: boolean;
}

const GATOS_CAES_CELLS: Record<GatosCaesCelula, NetworkGatosCaesCelula> = { vazia: 'empty', gato: 'cat', cao: 'dog' };

export function toNetworkGatosCaesMove(move: GatosCaesPosicao): NetworkGatosCaesMove {
  return { row: move.linha, col: move.coluna };
}

export function fromNetworkGatosCaesMove(move: NetworkGatosCaesMove): GatosCaesPosicao {
  return { linha: move.row, coluna: move.col };
}

export function toNetworkGatosCaesState(state: GatosCaesState): NetworkGatosCaesState {
  return {
    board: mapGrid(state.tabuleiro, GATOS_CAES_CELLS),
    currentPlayer: toSeat(state.jogadorAtual),
    catCount: state.totalGatos,
    dogCount: state.totalCaes,
    lastMove: null, // Not tracked in local state
    winner: toWinnerNoDraw(state.estado),
    isFirstCatPlaced: state.primeiroGatoColocado,
    isFirstDogPlaced: state.primeiroCaoColocado,
  };
}

export function fromNetworkGatosCaesState(net: NetworkGatosCaesState, modo: Modo = 'dois-jogadores'): GatosCaesState {
  const tabuleiro = mapGrid(net.board, invert(GATOS_CAES_CELLS));
  return {
    tabuleiro,
    modo,
    jogadorAtual: toJogador(net.currentPlayer),
    estado: toEstado(net.winner),
    jogadasValidas: emptyCells(tabuleiro, 'vazia'), // simplificado: a validação real é do servidor
    primeiroGatoColocado: net.isFirstCatPlaced,
    primeiroCaoColocado: net.isFirstDogPlaced,
    totalGatos: net.catCount,
    totalCaes: net.dogCount,
  };
}

// ============================================================================
// DOMINÓRIO
// ============================================================================

export type NetworkDominorioCelula = null | Seat;
export interface NetworkDominorioMove { row1: number; col1: number; row2: number; col2: number }
export interface NetworkDominorioState {
  board: NetworkDominorioCelula[][];
  currentPlayer: Seat;
  lastMove: NetworkDominorioMove | null;
  winner: Seat | null;
  movesCount: number;
}

export function toNetworkDominorioMove(move: Domino): NetworkDominorioMove {
  return { row1: move.pos1.linha, col1: move.pos1.coluna, row2: move.pos2.linha, col2: move.pos2.coluna };
}

export function fromNetworkDominorioMove(move: NetworkDominorioMove): Domino {
  return {
    pos1: { linha: move.row1, coluna: move.col1 },
    pos2: { linha: move.row2, coluna: move.col2 },
    orientacao: move.col1 === move.col2 ? 'vertical' : 'horizontal',
  };
}

export function toNetworkDominorioState(state: DominorioState): NetworkDominorioState {
  const lastDomino = state.dominosColocados.at(-1);
  if (state.dominosColocados.length > 0 && lastDomino === undefined) {
    throw new TypeError('Domino history is missing its last move');
  }
  return {
    board: state.tabuleiro.map(row => row.map(c => (c === 'vazia' ? null : c === 'ocupada-vertical' ? 'player1' : 'player2'))),
    currentPlayer: toSeat(state.jogadorAtual),
    lastMove: lastDomino === undefined ? null : toNetworkDominorioMove(lastDomino),
    winner: toWinnerNoDraw(state.estado),
    movesCount: state.dominosColocados.length,
  };
}

export function fromNetworkDominorioState(net: NetworkDominorioState, modo: Modo = 'dois-jogadores'): DominorioState {
  const tabuleiro = net.board.map(row =>
    row.map(c => (c === null ? 'vazia' : c === 'player1' ? 'ocupada-vertical' : 'ocupada-horizontal') as DominorioState['tabuleiro'][number][number]));
  const vertical = net.currentPlayer === 'player1';
  // Jogadas válidas simplificadas: duas casas vazias adjacentes na orientação de quem joga.
  const jogadasValidas: Domino[] = emptyCells(tabuleiro, 'vazia').flatMap(({ linha, coluna }): Domino[] => {
    const pos2 = vertical ? { linha: linha + 1, coluna } : { linha, coluna: coluna + 1 };
    return tabuleiro[pos2.linha]?.[pos2.coluna] === 'vazia'
      ? [{ pos1: { linha, coluna }, pos2, orientacao: vertical ? 'vertical' : 'horizontal' }]
      : [];
  });

  return {
    tabuleiro,
    modo,
    jogadorAtual: toJogador(net.currentPlayer),
    estado: toEstado(net.winner),
    dominoPreview: null,
    jogadasValidas,
    dominosColocados: [], // Not tracked in network state
  };
}

// ============================================================================
// QUELHAS
// ============================================================================

export type NetworkQuelhasCelula = 'empty' | 'filled';
export interface NetworkQuelhasMove { cells: RowCol[]; swap?: boolean }
export interface NetworkQuelhasState {
  board: NetworkQuelhasCelula[][];
  currentPlayer: Seat;
  lastMove: NetworkQuelhasMove | null;
  winner: Seat | null;
  moveCount: number;
  canSwap: boolean;
  swapped: boolean;
}

export function toNetworkQuelhasMove(move: Segmento, isSwap: boolean = false): NetworkQuelhasMove {
  const cells = Array.from({ length: move.comprimento }, (_, i) => move.orientacao === 'vertical'
    ? { row: move.inicio.linha + i, col: move.inicio.coluna }
    : { row: move.inicio.linha, col: move.inicio.coluna + i });
  return { cells, swap: isSwap || undefined };
}

export function fromNetworkQuelhasMove(move: NetworkQuelhasMove): { segmento: Segmento; swap: boolean } {
  if (move.cells.length === 0) throw new Error('Invalid Quelhas move: no cells');
  const first = move.cells[0];
  const last = move.cells[move.cells.length - 1];
  if (first === undefined || last === undefined) throw new TypeError('Invalid Quelhas move: missing endpoint');
  return {
    segmento: {
      inicio: { linha: first.row, coluna: first.col },
      comprimento: move.cells.length,
      orientacao: first.col === last.col ? 'vertical' : 'horizontal',
    },
    swap: move.swap ?? false,
  };
}

export function toNetworkQuelhasState(state: QuelhasState): NetworkQuelhasState {
  return {
    board: state.tabuleiro.map(row => row.map(c => (c === 'vazia' ? 'empty' : 'filled'))),
    currentPlayer: toSeat(state.jogadorAtual),
    lastMove: null, // Not tracked in local state
    winner: toWinnerNoDraw(state.estado),
    moveCount: state.primeiraJogada ? 0 : 1, // Approximation
    canSwap: state.trocaDisponivel,
    swapped: state.trocaEfetuada,
  };
}

export function fromNetworkQuelhasState(net: NetworkQuelhasState, modo: Modo = 'dois-jogadores'): QuelhasState {
  const tabuleiro = net.board.map(row => row.map(c => (c === 'empty' ? 'vazia' : 'ocupada') as 'vazia' | 'ocupada'));
  const orientacaoJogador1 = net.swapped ? 'horizontal' : 'vertical';
  const orientacaoJogador2 = net.swapped ? 'vertical' : 'horizontal';
  const jogadorAtual = toJogador(net.currentPlayer);
  const estado = toEstado(net.winner);
  return {
    tabuleiro,
    modo,
    jogadorAtual,
    estado,
    segmentoPreview: null,
    jogadasValidas: estado === 'a-jogar'
      ? calcularJogadasValidasQuelhas(tabuleiro, jogadorAtual === 'jogador1' ? orientacaoJogador1 : orientacaoJogador2)
      : [],
    primeiraJogada: net.moveCount === 0,
    orientacaoJogador1,
    orientacaoJogador2,
    trocaDisponivel: net.canSwap,
    trocaEfetuada: net.swapped,
  };
}

// ============================================================================
// PRODUTO
// ============================================================================

export type NetworkProdutoCelula = 'empty' | 'black' | 'white';
export interface NetworkProdutoMove {
  placements: Array<{ coord: { q: number; r: number }; color: 'black' | 'white' }>;
}
export interface NetworkProdutoState {
  board: Record<string, NetworkProdutoCelula>; // key: "q,r"
  currentPlayer: Seat;
  lastMove: NetworkProdutoMove | null;
  winner: Seat | 'draw' | null;
  moveCount: number;
  blackPiecesPlaced: number;
  whitePiecesPlaced: number;
}

export function toNetworkProdutoMove(move: JogadaDupla): NetworkProdutoMove {
  const placements: NetworkProdutoMove['placements'] = [{ coord: { q: move.pos1.q, r: move.pos1.r }, color: COLORS[move.cor1] }];
  if (move.pos2 && move.cor2) placements.push({ coord: { q: move.pos2.q, r: move.pos2.r }, color: COLORS[move.cor2] });
  return { placements };
}

export function fromNetworkProdutoMove(move: NetworkProdutoMove): JogadaDupla {
  const [first, second] = move.placements;
  if (first === undefined) throw new TypeError('Invalid Produto move: no first placement');
  const cor = invert(COLORS);
  return {
    pos1: { q: first.coord.q, r: first.coord.r },
    cor1: cor[first.color],
    pos2: second ? { q: second.coord.q, r: second.coord.r } : null,
    cor2: second ? cor[second.color] : null,
  };
}

export function toNetworkProdutoState(state: ProdutoState): NetworkProdutoState {
  const cells = Object.entries(state.tabuleiro) as Array<[string, ProdutoCelula]>;
  return {
    board: Object.fromEntries(cells.map(([key, c]) => [key, STONES[c]])),
    currentPlayer: toSeat(state.jogadorAtual),
    lastMove: null, // Not tracked
    winner: toWinner(state.estado),
    moveCount: state.primeiraJogada ? 0 : 1, // Approximation
    blackPiecesPlaced: cells.filter(([, c]) => c === 'preta').length,
    whitePiecesPlaced: cells.filter(([, c]) => c === 'branca').length,
  };
}

export function fromNetworkProdutoState(net: NetworkProdutoState, modo: Modo = 'dois-jogadores'): ProdutoState {
  const cell = invert(STONES);
  const tabuleiro: Record<string, ProdutoCelula> = {};
  const casasVazias: ProdutoPosicao[] = [];
  for (const [key, value] of Object.entries(net.board)) {
    tabuleiro[key] = cell[value];
    if (value !== 'empty') continue;
    const [q, r] = key.split(',').map(Number);
    if (q === undefined || r === undefined) throw new TypeError('Invalid Produto board coordinate');
    casasVazias.push({ q, r });
  }
  return {
    tabuleiro,
    modo,
    jogadorAtual: toJogador(net.currentPlayer),
    estado: toEstado(net.winner),
    primeiraJogada: net.moveCount === 0,
    pontuacaoPretas: calcularPontuacaoProduto(tabuleiro, 'preta'),
    pontuacaoBrancas: calcularPontuacaoProduto(tabuleiro, 'branca'),
    jogadaEmCurso: { pos1: null, cor1: null },
    casasVazias,
  };
}

// ============================================================================
// ATARI GO
// ============================================================================

export type NetworkAtariGoCelula = 'empty' | 'black' | 'white';
export interface NetworkAtariGoMove { row: number; col: number; pass?: boolean }
export interface NetworkAtariGoState {
  board: NetworkAtariGoCelula[][];
  currentPlayer: Seat;
  blackCaptures: number;
  whiteCaptures: number;
  lastMove: NetworkAtariGoMove | null;
  winner: Seat | 'draw' | null;
  passCount: number;
}

export function toNetworkAtariGoMove(move: AtariGoPosicao, pass: boolean = false): NetworkAtariGoMove {
  return { row: move.linha, col: move.coluna, pass: pass || undefined };
}

export function fromNetworkAtariGoMove(move: NetworkAtariGoMove): { posicao: AtariGoPosicao; pass: boolean } {
  return { posicao: { linha: move.row, coluna: move.col }, pass: move.pass ?? false };
}

export function toNetworkAtariGoState(state: AtariGoState): NetworkAtariGoState {
  return {
    board: mapGrid(state.tabuleiro, STONES as Record<AtariGoCelula, NetworkAtariGoCelula>),
    currentPlayer: toSeat(state.jogadorAtual),
    blackCaptures: state.pedrasCapturadas.brancas, // Pretas capturaram brancas
    whiteCaptures: state.pedrasCapturadas.pretas,  // Brancas capturaram pretas
    lastMove: state.ultimaJogada ? { row: state.ultimaJogada.linha, col: state.ultimaJogada.coluna } : null,
    winner: toWinner(state.estado),
    passCount: 0, // Not tracked in local state
  };
}

export function fromNetworkAtariGoState(net: NetworkAtariGoState, modo: Modo = 'dois-jogadores'): AtariGoState {
  const tabuleiro = mapGrid(net.board, invert(STONES));
  return {
    tabuleiro,
    modo,
    jogadorAtual: toJogador(net.currentPlayer),
    estado: toEstado(net.winner),
    jogadasValidas: emptyCells(tabuleiro, 'vazia'), // simplificado: casas vazias
    ultimaJogada: net.lastMove ? { linha: net.lastMove.row, coluna: net.lastMove.col } : null,
    pedrasCapturadas: { pretas: net.whiteCaptures, brancas: net.blackCaptures },
  };
}

// ============================================================================
// NEX
// ============================================================================

export type NetworkNexCelula = 'empty' | 'black' | 'white' | 'neutral';
export interface NetworkNexMove {
  type: 'place' | 'convert' | 'swap';
  // Para 'place':
  ownPiece?: RowCol;
  neutralPiece?: RowCol;
  // Para 'convert':
  neutralsToConvert?: RowCol[];
  ownToNeutral?: RowCol;
}
export interface NetworkNexState {
  board: NetworkNexCelula[][];
  currentPlayer: Seat;
  lastMove: NetworkNexMove | null;
  winner: Seat | null;
  moveCount: number;
  canSwap: boolean;
  swapped: boolean;
}

const NEX_CELLS: Record<NexCelula, NetworkNexCelula> = { ...STONES, neutra: 'neutral' };
const toRowCol = (p: NexPosicao): RowCol => ({ row: p.x, col: p.y });
const toXY = (p: RowCol): NexPosicao => ({ x: p.row, y: p.col });

export function toNetworkNexMove(move: any): NetworkNexMove {
  if (move.tipo === 'swap' || move.type === 'nex_swap' || move.type === 'swap') return { type: 'swap' };
  if (move.tipo === 'colocacao') {
    const colocacao = move as AcaoColocacao;
    return { type: 'place', ownPiece: toRowCol(colocacao.posPropria), neutralPiece: toRowCol(colocacao.posNeutra) };
  }
  if (move.tipo === 'substituicao') {
    const substituicao = move as AcaoSubstituicao;
    return {
      type: 'convert',
      neutralsToConvert: substituicao.neutrasParaProprias.map(toRowCol),
      ownToNeutral: toRowCol(substituicao.propriaParaNeutra),
    };
  }
  throw new Error('Invalid Nex move type');
}

export function fromNetworkNexMove(move: NetworkNexMove): NexAcao | { tipo: 'swap' } {
  if (move.type === 'swap') return { tipo: 'swap' };
  if (move.type === 'place' && move.ownPiece && move.neutralPiece) {
    return { tipo: 'colocacao', posPropria: toXY(move.ownPiece), posNeutra: toXY(move.neutralPiece) };
  }
  if (move.type === 'convert' && move.neutralsToConvert && move.ownToNeutral) {
    return {
      tipo: 'substituicao',
      neutrasParaProprias: move.neutralsToConvert.map(toXY) as [NexPosicao, NexPosicao],
      propriaParaNeutra: toXY(move.ownToNeutral),
    };
  }
  throw new Error('Invalid network Nex move');
}

export function toNetworkNexState(state: NexState): NetworkNexState {
  return {
    board: mapGrid(state.tabuleiro, NEX_CELLS),
    currentPlayer: toSeat(state.jogadorAtual),
    lastMove: null, // Not tracked
    winner: toWinnerNoDraw(state.estado),
    moveCount: state.primeiraJogada ? 0 : 1, // Approximation
    canSwap: state.swapDisponivel,
    swapped: state.swapEfetuado,
  };
}

export function fromNetworkNexState(net: NetworkNexState, modo: Modo = 'dois-jogadores'): NexState {
  return {
    tabuleiro: mapGrid(net.board, invert(NEX_CELLS)),
    modo,
    jogadorAtual: toJogador(net.currentPlayer),
    estado: toEstado(net.winner),
    primeiraJogada: net.moveCount === 0,
    swapDisponivel: net.canSwap,
    swapEfetuado: net.swapped,
    acaoEmCurso: { tipo: null, posPropria: null, posNeutra: null, neutrasParaProprias: [], propriaParaNeutra: null },
  };
}

// ============================================================================
// FAÍSCA e Y
// ============================================================================

// Faísca uses the same complete state on the server and client. No derived
// turn, inventory or result is accepted as part of a submitted move.
export type NetworkFaiscaState = FaiscaState;
export interface NetworkFaiscaMove {
  row: number;
  col: number;
  distance: 1 | 2 | 3;
  direction: 'up' | 'right' | 'down' | 'left';
}
const FAISCA_NETWORK_DIRECTIONS: Record<Direcao, NetworkFaiscaMove['direction']> = {
  cima: 'up', direita: 'right', baixo: 'down', esquerda: 'left',
};
const FAISCA_DIRECTIONS = invert(FAISCA_NETWORK_DIRECTIONS);

export function toNetworkFaiscaMove(move: FaiscaMove): NetworkFaiscaMove {
  return { row: move.casa.linha, col: move.casa.coluna, distance: move.distancia, direction: FAISCA_NETWORK_DIRECTIONS[move.direcao] };
}

export function fromNetworkFaiscaMove(value: unknown): FaiscaMove | null {
  if (!value || typeof value !== 'object') return null;
  const move = value as Record<string, unknown>;
  if (typeof move.row !== 'number' || !Number.isInteger(move.row)
    || typeof move.col !== 'number' || !Number.isInteger(move.col)
    || (move.distance !== 1 && move.distance !== 2 && move.distance !== 3)
    || !Object.hasOwn(FAISCA_DIRECTIONS, move.direction as string)) return null;
  return { casa: { linha: move.row, coluna: move.col }, distancia: move.distance, direcao: FAISCA_DIRECTIONS[move.direction as NetworkFaiscaMove['direction']] };
}

// Y keeps participant identities independent from their current colours.
export type NetworkYState = YState;
export type NetworkYMove = YMove;

export function fromNetworkYMove(value: unknown): YMove | null {
  if (!value || typeof value !== 'object' || !('type' in value)) return null;
  if (value.type === 'swap') return { type: 'swap' };
  if (value.type === 'place' && 'node' in value && typeof value.node === 'string') {
    return { type: 'place', node: value.node };
  }
  return null;
}

export function fromNetworkYState(value: unknown): YState {
  if (!value || typeof value !== 'object'
    || !('tabuleiro' in value) || !value.tabuleiro || typeof value.tabuleiro !== 'object'
    || !('cores' in value) || !value.cores || typeof value.cores !== 'object'
    || !('jogador1' in value.cores) || !('jogador2' in value.cores)
    || (value.cores.jogador1 !== 'azul' && value.cores.jogador1 !== 'vermelho')
    || (value.cores.jogador2 !== 'azul' && value.cores.jogador2 !== 'vermelho')
    || value.cores.jogador1 === value.cores.jogador2
    || !('jogadorAtual' in value) || (value.jogadorAtual !== 'jogador1' && value.jogadorAtual !== 'jogador2')
    || !('podeTrocar' in value) || typeof value.podeTrocar !== 'boolean'
    || !('colocacoes' in value) || typeof value.colocacoes !== 'number' || !Number.isInteger(value.colocacoes)
    || value.colocacoes < 0 || value.colocacoes > NOS.length
    || !('estado' in value) || (value.estado !== 'a-jogar' && value.estado !== 'vitoria-jogador1' && value.estado !== 'vitoria-jogador2')) {
    throw new Error('Invalid Y state');
  }
  const board = new Map(Object.entries(value.tabuleiro));
  const tabuleiro: YState['tabuleiro'] = {};
  for (const { id } of NOS) {
    const colour: unknown = board.get(id);
    if (colour !== null && colour !== 'azul' && colour !== 'vermelho') throw new Error('Invalid Y intersection');
    tabuleiro[id] = colour;
  }
  return {
    tabuleiro, cores: { jogador1: value.cores.jogador1, jogador2: value.cores.jogador2 },
    jogadorAtual: value.jogadorAtual, podeTrocar: value.podeTrocar, colocacoes: value.colocacoes,
    estado: value.estado,
  };
}

// ============================================================================
// Conversores genéricos por GameId
// ============================================================================

export type NetworkGameState =
  | NetworkYState | NetworkFaiscaState | NetworkGatosCaesState | NetworkDominorioState
  | NetworkQuelhasState | NetworkProdutoState | NetworkAtariGoState | NetworkNexState;

export type NetworkGameMove =
  | NetworkYMove | NetworkFaiscaMove | NetworkGatosCaesMove | NetworkDominorioMove
  | NetworkQuelhasMove | NetworkProdutoMove | NetworkAtariGoMove | NetworkNexMove;

export type LocalGameState =
  | YState | FaiscaState | GatosCaesState | DominorioState
  | QuelhasState | ProdutoState | AtariGoState | NexState;

const CONVERTERS: Record<GameId, { from: (state: any) => LocalGameState; to: (state: any) => NetworkGameState }> = {
  y: { from: fromNetworkYState, to: fromNetworkYState },
  faisca: { from: (s: FaiscaState) => structuredClone(s), to: (s: FaiscaState) => structuredClone(s) },
  'gatos-caes': { from: fromNetworkGatosCaesState, to: toNetworkGatosCaesState },
  dominorio: { from: fromNetworkDominorioState, to: toNetworkDominorioState },
  quelhas: { from: fromNetworkQuelhasState, to: toNetworkQuelhasState },
  produto: { from: fromNetworkProdutoState, to: toNetworkProdutoState },
  'atari-go': { from: fromNetworkAtariGoState, to: toNetworkAtariGoState },
  nex: { from: fromNetworkNexState, to: toNetworkNexState },
};

function converter(gameId: GameId) {
  const entry = Object.hasOwn(CONVERTERS, gameId) ? CONVERTERS[gameId] : undefined;
  if (!entry) throw new Error(`Unknown game: ${gameId}`);
  return entry;
}

/** Convert network state to local state based on gameId */
export function fromNetworkGameState(gameId: GameId, state: unknown): LocalGameState {
  return converter(gameId).from(state);
}

/** Convert local state to network state based on gameId */
export function toNetworkGameState(gameId: GameId, state: LocalGameState): NetworkGameState {
  return converter(gameId).to(state);
}
