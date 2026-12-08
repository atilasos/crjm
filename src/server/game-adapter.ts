/**
 * Adaptador de jogos para o servidor de torneios.
 *
 * Reutiliza a lógica existente de cada jogo para:
 * - Criar estados iniciais
 * - Validar e aplicar jogadas (formato local ou de rede)
 * - Detetar fim de jogo e vencedor
 */
import type { GameId } from '../tournament/protocol';
import { getGame } from '../games/catalog';
import { fromNetworkFaiscaMove, fromNetworkYMove } from '../tournament/game-protocol';
import { criarEstadoInicial as criarY, aplicarJogada as aplicarY } from '../games/y/logic';
import type { YState, YMove } from '../games/y/types';
import { criarEstadoInicial as criarFaisca, colocarPeca as colocarFaisca, isJogadaValida as isFaiscaValida } from '../games/faisca/logic';
import type { FaiscaState, Jogada as FaiscaMove } from '../games/faisca/types';
import { criarEstadoInicial as criarGatosCaes, colocarPeca as colocarGatosCaes, isJogadaValida as isJogadaValidaGatosCaes } from '../games/gatos-caes/logic';
import type { GatosCaesState, Posicao as GatosCaesPosicao } from '../games/gatos-caes/types';
import { criarEstadoInicial as criarDominorio, colocarDomino as colocarDominorio, isJogadaValida as isJogadaValidaDominorio } from '../games/dominorio/logic';
import type { DominorioState, Domino } from '../games/dominorio/types';
import {
  criarEstadoInicial as criarQuelhas,
  colocarSegmento as colocarQuelhasSegmento,
  isSegmentoValido as isSegmentoValidoQuelhas,
  trocarOrientacoes as trocarOrientacoesQuelhas,
} from '../games/quelhas/logic';
import type { QuelhasState, Segmento as QuelhasSegmento } from '../games/quelhas/types';
import { criarEstadoInicial as criarProduto, colocarPeca as colocarProdutoPeca } from '../games/produto/logic';
import type { ProdutoState, Posicao as ProdutoPosicao } from '../games/produto/types';
import { criarEstadoInicial as criarAtariGo, colocarPedra as colocarAtariGoPedra, isJogadaValida as isJogadaValidaAtariGo } from '../games/atari-go/logic';
import type { AtariGoState, Posicao as AtariGoPosicao } from '../games/atari-go/types';
import {
  criarEstadoInicial as criarNex,
  executarAcao as executarNexAcao,
  executarSwap as executarNexSwap,
  getCorJogador as getNexCorJogador,
} from '../games/nex/logic';
import type { NexState, Acao as NexAcao, AcaoEmCurso as NexAcaoEmCurso, Posicao as NexPosicao } from '../games/nex/types';

// ============================================================================
// Tipos
// ============================================================================

export type GameState = YState | FaiscaState | GatosCaesState | DominorioState | QuelhasState | ProdutoState | AtariGoState | NexState;

export type GameMove =
  | YMove
  | FaiscaMove
  | GatosCaesPosicao
  | Domino
  | QuelhasSegmento
  | { swap: true }
  | { pos: ProdutoPosicao; cor: 'preta' | 'branca' }
  | AtariGoPosicao
  | NexAcao
  | { type: 'nex_swap' }
  | NexAcaoEmCurso;

export interface GameAdapter {
  createInitialState(): GameState;
  applyMove(state: GameState, move: unknown): GameState | null;
  isValidMove(state: GameState, move: unknown): boolean;
  isGameOver(state: GameState): boolean;
  getWinner(state: GameState): 'jogador1' | 'jogador2' | null;
  getCurrentPlayer(state: GameState): 'jogador1' | 'jogador2';
}

type GameRules = Pick<GameAdapter, 'createInitialState' | 'applyMove' | 'isValidMove'> & ThisType<GameAdapter>;

/** Every game ends, names its winner and its current player the same way. */
function defineAdapter(rules: GameRules): GameAdapter {
  return {
    ...rules,
    isGameOver: state => state.estado !== 'a-jogar',
    getWinner: state => state.estado === 'vitoria-jogador1' ? 'jogador1'
      : state.estado === 'vitoria-jogador2' ? 'jogador2' : null,
    getCurrentPlayer: state => state.jogadorAtual,
  };
}

/** Regras «interpretar → validar → aplicar»; uma jogada só se aplica se for válida. */
function parsedAdapter<S extends GameState, M>(rules: {
  create: () => S;
  parse: (move: unknown, state: S) => M | null;
  valid: (state: S, move: M) => boolean;
  apply: (state: S, move: M) => GameState | null;
}): GameAdapter {
  return defineAdapter({
    createInitialState: rules.create,
    isValidMove(state, raw) {
      const move = rules.parse(raw, state as S);
      return move !== null && rules.valid(state as S, move);
    },
    applyMove(state, raw) {
      const move = rules.parse(raw, state as S);
      return move !== null && rules.valid(state as S, move) ? rules.apply(state as S, move) : null;
    },
  });
}

const isObject = (value: unknown): value is Record<string, any> => Boolean(value) && typeof value === 'object';
const isCell = (pos: any, a: string, b: string) => pos && typeof pos[a] === 'number' && typeof pos[b] === 'number';
/** null quando a lógica devolve o mesmo estado (jogada recusada). */
const changed = <S>(state: S, next: S): S | null => (next === state ? null : next);

// ============================================================================
// Gatos & Cães, Dominório, Atari Go
// ============================================================================

const gatosCaesAdapter = parsedAdapter<GatosCaesState, GatosCaesPosicao>({
  create: () => criarGatosCaes('dois-jogadores'),
  parse: move => (isCell(move, 'linha', 'coluna') ? move as GatosCaesPosicao : null),
  valid: isJogadaValidaGatosCaes,
  apply: colocarGatosCaes,
});

const dominorioAdapter = parsedAdapter<DominorioState, Domino>({
  create: () => criarDominorio('dois-jogadores'),
  parse: (move: any) => (move && isCell(move.pos1, 'linha', 'coluna') && isCell(move.pos2, 'linha', 'coluna') ? move as Domino : null),
  valid: isJogadaValidaDominorio,
  apply: colocarDominorio,
});

/** Formato local { linha, coluna } ou de rede { row, col, pass? } (pass não é suportado). */
function parseAtariGoMove(move: unknown): AtariGoPosicao | null {
  if (!isObject(move)) return null;
  if (isCell(move, 'linha', 'coluna')) return { linha: move.linha, coluna: move.coluna };
  if (isCell(move, 'row', 'col')) return { linha: move.row, coluna: move.col };
  return null;
}

const atariGoAdapter = parsedAdapter<AtariGoState, AtariGoPosicao>({
  create: () => criarAtariGo('dois-jogadores'),
  parse: parseAtariGoMove,
  valid: isJogadaValidaAtariGo,
  apply: colocarAtariGoPedra,
});

// ============================================================================
// Quelhas
// ============================================================================

type QuelhasParsed = { kind: 'swap' } | { kind: 'segmento'; segmento: QuelhasSegmento };

function parseQuelhasMove(move: unknown): QuelhasParsed | null {
  if (!isObject(move)) return null;

  // Regra de troca
  if (move.swap === true) {
    return move.cells == null || (Array.isArray(move.cells) && move.cells.length === 0) ? { kind: 'swap' } : null;
  }

  // Segmento no formato local
  if (isCell(move.inicio, 'linha', 'coluna') && typeof move.comprimento === 'number'
    && (move.orientacao === 'vertical' || move.orientacao === 'horizontal')) {
    return {
      kind: 'segmento',
      segmento: { inicio: { linha: move.inicio.linha, coluna: move.inicio.coluna }, comprimento: move.comprimento, orientacao: move.orientacao },
    };
  }

  // Segmento no formato de rede: { cells: [{row,col}, ...] } contíguo numa linha ou coluna
  if (!Array.isArray(move.cells) || move.cells.length < 2) return null;
  const cells = (move.cells as Array<{ row: unknown; col: unknown }>)
    .map(c => ({ row: Number(c?.row), col: Number(c?.col) }))
    .filter(c => Number.isFinite(c.row) && Number.isFinite(c.col));
  if (cells.length !== move.cells.length) return null;

  const rows = new Set(cells.map(c => c.row));
  const cols = new Set(cells.map(c => c.col));
  const orientacao = cols.size === 1 && rows.size >= 2 ? 'vertical' : rows.size === 1 && cols.size >= 2 ? 'horizontal' : null;
  if (!orientacao) return null;

  const positions = [...(orientacao === 'vertical' ? rows : cols)];
  const min = Math.min(...positions);
  const comprimento = Math.max(...positions) - min + 1;
  // Posições únicas e em número igual ao comprimento ⇒ contíguas e sem repetições.
  if (comprimento !== cells.length || positions.length !== cells.length) return null;
  const lane = orientacao === 'vertical' ? cells[0]!.col : cells[0]!.row;
  const inicio = orientacao === 'vertical' ? { linha: min, coluna: lane } : { linha: lane, coluna: min };
  return { kind: 'segmento', segmento: { inicio, comprimento, orientacao } };
}

const quelhasAdapter = parsedAdapter<QuelhasState, QuelhasParsed>({
  create: () => criarQuelhas('dois-jogadores'),
  parse: parseQuelhasMove,
  valid: (state, move) => (move.kind === 'swap'
    ? state.estado === 'a-jogar' && state.trocaDisponivel
    : isSegmentoValidoQuelhas(state, move.segmento)),
  apply: (state, move) => changed(state, move.kind === 'swap'
    ? trocarOrientacoesQuelhas(state)
    : colocarQuelhasSegmento(state, move.segmento)),
});

// ============================================================================
// Produto
// ============================================================================

type ProdutoPlacement = { pos: ProdutoPosicao; cor: 'preta' | 'branca' };

function parseProdutoMove(move: unknown, state: ProdutoState): ProdutoPlacement[] | null {
  if (!isObject(move)) return null;

  // 1. Formato local: { pos: { q, r }, cor } ou { q, r, cor }
  const pos = move.pos || (isCell(move, 'q', 'r') ? { q: move.q, r: move.r } : null);
  if (pos && (move.cor === 'preta' || move.cor === 'branca')) return [{ pos, cor: move.cor }];

  // 2. Formato de rede: { placements: [{ coord, color }, ...] }
  if (!Array.isArray(move.placements)) return null;
  const result: ProdutoPlacement[] = [];
  for (const p of move.placements) {
    if (!p || !p.coord || (p.color !== 'black' && p.color !== 'white')) return null;
    result.push({ pos: { q: p.coord.q, r: p.coord.r }, cor: p.color === 'black' ? 'preta' : 'branca' });
  }
  if (result.length === 0) return null;

  // Se o cliente enviar [pos1, pos2] quando pos1 já está em curso, aplica só a segunda peça.
  const s1 = state.jogadaEmCurso.pos1;
  const [first, second] = result;
  if (s1 && result.length === 2 && first && first.pos.q === s1.q && first.pos.r === s1.r && second) return [second];
  return result;
}

function isValidProdutoMove(state: ProdutoState, parsed: ProdutoPlacement[]): boolean {
  if (state.estado !== 'a-jogar' || parsed.length === 0) return false;
  const maxPlacements = state.primeiraJogada || state.jogadaEmCurso.pos1 ? 1 : Math.min(2, state.casasVazias.length);
  if (parsed.length > maxPlacements) return false;

  let tempState = state;
  for (const item of parsed) {
    if (!isCell(item.pos, 'q', 'r')) return false;
    if (item.cor !== 'preta' && item.cor !== 'branca') return false;
    // Na primeira jogada do jogo, a peça tem de ser da cor do jogador
    if (state.primeiraJogada && item.cor !== (state.jogadorAtual === 'jogador1' ? 'preta' : 'branca')) return false;
    if (tempState.tabuleiro[`${item.pos.q},${item.pos.r}`] !== 'vazia') return false;
    const p1 = tempState.jogadaEmCurso.pos1;
    if (p1 && p1.q === item.pos.q && p1.r === item.pos.r) return false;
    tempState = colocarProdutoPeca(tempState, item.pos, item.cor);
  }
  return true;
}

const produtoAdapter = parsedAdapter<ProdutoState, ProdutoPlacement[]>({
  create: () => criarProduto('dois-jogadores'),
  parse: parseProdutoMove,
  valid: isValidProdutoMove,
  apply: (state, parsed) => parsed.reduce((current, item) => colocarProdutoPeca(current, item.pos, item.cor), state),
});

// ============================================================================
// Nex
// ============================================================================

type NexSwap = { type: 'swap' };
const xy = (p: { row: number; col: number }): NexPosicao => ({ x: p.row, y: p.col });

function parseNexMove(move: unknown): NexAcao | NexSwap | null {
  if (!isObject(move)) return null;
  // 1. Formato local: { tipo: 'colocacao' | 'substituicao', ... } ou swap
  if (move.tipo === 'colocacao' || move.tipo === 'substituicao') return move as NexAcao;
  if (move.tipo === 'swap' || move.type === 'nex_swap' || move.type === 'swap') return { type: 'swap' };
  // 2. Formato de rede: { type: 'place' | 'convert', ... }
  if (move.type === 'place') {
    if (!move.ownPiece || !move.neutralPiece) return null;
    return { tipo: 'colocacao', posPropria: xy(move.ownPiece), posNeutra: xy(move.neutralPiece) };
  }
  if (move.type === 'convert') {
    if (!Array.isArray(move.neutralsToConvert) || move.neutralsToConvert.length !== 2 || !move.ownToNeutral) return null;
    return {
      tipo: 'substituicao',
      neutrasParaProprias: [xy(move.neutralsToConvert[0]), xy(move.neutralsToConvert[1])],
      propriaParaNeutra: xy(move.ownToNeutral),
    };
  }
  return null;
}

function isValidNexMove(state: NexState, move: NexAcao | NexSwap): boolean {
  if (state.estado !== 'a-jogar') return false;
  if ('type' in move) return state.swapDisponivel;
  const cell = (p: NexPosicao | null | undefined) => (p ? state.tabuleiro[p.x]?.[p.y] : undefined);

  if (move.tipo === 'colocacao') {
    const { posPropria: p, posNeutra: n } = move;
    if (!p || !n || !state.tabuleiro[p.x] || !state.tabuleiro[n.x]) return false;
    return cell(p) === 'vazia' && cell(n) === 'vazia' && (p.x !== n.x || p.y !== n.y);
  }
  if (move.tipo === 'substituicao') {
    const { neutrasParaProprias: n2p, propriaParaNeutra: p2n } = move;
    if (!n2p || n2p.length !== 2 || !p2n) return false;
    if (n2p[0].x === n2p[1].x && n2p[0].y === n2p[1].y) return false;
    if (!state.tabuleiro[n2p[0].x] || !state.tabuleiro[n2p[1].x] || !state.tabuleiro[p2n.x]) return false;
    return cell(n2p[0]) === 'neutra' && cell(n2p[1]) === 'neutra' && cell(p2n) === getNexCorJogador(state, state.jogadorAtual);
  }
  return false;
}

const nexAdapter = defineAdapter({
  createInitialState: () => criarNex('dois-jogadores'),
  applyMove(state, raw) {
    const nState = state as NexState;
    const move = parseNexMove(raw);
    if (!move) return null;
    if ('type' in move) return nState.swapDisponivel ? executarNexSwap(nState) : null;
    return isValidNexMove(nState, move) ? executarNexAcao({ ...nState, acaoEmCurso: move as any }) : null;
  },
  isValidMove(state, raw) {
    const move = parseNexMove(raw);
    return move !== null && isValidNexMove(state as NexState, move);
  },
});

// ============================================================================
// Faísca e Y (formato de rede validado em game-protocol)
// ============================================================================

const faiscaAdapter = defineAdapter({
  createInitialState: criarFaisca,
  applyMove(state, value) {
    const move = fromNetworkFaiscaMove(value);
    return move ? changed(state, colocarFaisca(state as FaiscaState, move)) : null;
  },
  isValidMove(state, value) {
    const move = fromNetworkFaiscaMove(value);
    return move !== null && isFaiscaValida(state as FaiscaState, move);
  },
});

const yAdapter = defineAdapter({
  createInitialState: criarY,
  applyMove(state, value) {
    const move = fromNetworkYMove(value);
    return move && 'cores' in state ? changed(state, aplicarY(state, move)) : null;
  },
  isValidMove(state, value) { return this.applyMove(state, value) !== null; },
});

const adapters: Partial<Record<GameId, GameAdapter>> = {
  'gatos-caes': gatosCaesAdapter,
  dominorio: dominorioAdapter,
  quelhas: quelhasAdapter,
  produto: produtoAdapter,
  'atari-go': atariGoAdapter,
  nex: nexAdapter,
  faisca: faiscaAdapter,
  y: yAdapter,
};

// ============================================================================
// Funções públicas
// ============================================================================

export function getGameAdapter(gameId: GameId): GameAdapter | null {
  return getGame(gameId)?.capabilities.includes('tournament') ? adapters[gameId] ?? null : null;
}

export function isGameSupported(gameId: GameId): boolean {
  return getGameAdapter(gameId) !== null;
}

export function createGameState(gameId: GameId): GameState | null {
  return getGameAdapter(gameId)?.createInitialState() ?? null;
}

export function applyGameMove(gameId: GameId, state: GameState, move: unknown): GameState | null {
  return getGameAdapter(gameId)?.applyMove(state, move) ?? null;
}

export function isValidGameMove(gameId: GameId, state: GameState, move: unknown): boolean {
  return getGameAdapter(gameId)?.isValidMove(state, move) ?? false;
}

export function isGameFinished(gameId: GameId, state: GameState): boolean {
  return getGameAdapter(gameId)?.isGameOver(state) ?? false;
}

export function getGameWinner(gameId: GameId, state: GameState): 'jogador1' | 'jogador2' | null {
  return getGameAdapter(gameId)?.getWinner(state) ?? null;
}

export function getCurrentGamePlayer(gameId: GameId, state: GameState): 'jogador1' | 'jogador2' {
  return getGameAdapter(gameId)?.getCurrentPlayer(state) ?? 'jogador1';
}
