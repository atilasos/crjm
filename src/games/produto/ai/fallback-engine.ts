import { calcularPontuacao, getVizinhos } from '../logic';
import type { Celula, JogadaDupla, Pontuacao, Posicao, ProdutoState } from '../types';
import { gerarPosicoesValidas, posToKey } from '../types';
import { DIFFICULTY_PRESETS, type AIDifficulty, type ProdutoPackedMove, type ProdutoPackedState } from './types';

const POSITIONS = gerarPosicoesValidas();
const KEYS = POSITIONS.map(posToKey);
const KEY_TO_INDEX = new Map<string, number>(KEYS.map((key, index) => [key, index]));
const NEIGHBOR_KEYS = POSITIONS.map(pos => getVizinhos(pos).map(posToKey));
const POSITION_INDEX = Int8Array.from({ length: 81 }, (_, index) =>
  KEY_TO_INDEX.get(posToKey({ q: Math.floor(index / 9) - 4, r: index % 9 - 4 })) ?? -1);
const indexOf = (pos: Posicao) => POSITION_INDEX[(pos.q + 4) * 9 + pos.r + 4]!;


interface DifficultyTuning {
  topCells: number;
  maxCandidates: number;
  responseCandidates: number;
  lookahead: boolean;
  pickFromTop: number;
}

const TUNING: Record<AIDifficulty, DifficultyTuning> = {
  easy: { topCells: 6, maxCandidates: 20, responseCandidates: 8, lookahead: false, pickFromTop: 3 },
  medium: { topCells: 8, maxCandidates: 36, responseCandidates: 10, lookahead: false, pickFromTop: 2 },
  hard: { topCells: 10, maxCandidates: 60, responseCandidates: 12, lookahead: true, pickFromTop: 1 },
  'very-hard': { topCells: 12, maxCandidates: 90, responseCandidates: 14, lookahead: true, pickFromTop: 1 },
  max: { topCells: 14, maxCandidates: 120, responseCandidates: 18, lookahead: true, pickFromTop: 1 },
};

function getColorsForPlayer(state: ProdutoState): { own: 'preta' | 'branca'; opponent: 'preta' | 'branca' } {
  const own: 'preta' | 'branca' = state.jogadorAtual === 'jogador1' ? 'preta' : 'branca';
  return { own, opponent: own === 'preta' ? 'branca' : 'preta' };
}

function countAdjacentOccupied(board: Record<string, Celula>, index: number): number {
  let count = 0;
  for (const key of NEIGHBOR_KEYS[index]!) {
    const cell = board[key];
    if (cell && cell !== 'vazia') count++;
  }
  return count;
}

function distanceToCenter(pos: Posicao): number {
  return Math.abs(pos.q) + Math.abs(pos.r) + Math.abs(pos.q + pos.r);
}

function rankEmptyCells(board: Record<string, Celula>): Posicao[] {
  const candidates: Array<{ pos: Posicao; priority: number }> = [];
  for (let index = 0; index < KEYS.length; index++) {
    if (board[KEYS[index]!] !== 'vazia') continue;
    const pos = POSITIONS[index]!;
    candidates.push({ pos, priority: countAdjacentOccupied(board, index) * 32 - distanceToCenter(pos) });
  }
  candidates.sort((a, b) => b.priority - a.priority);
  return candidates.map(candidate => candidate.pos);
}

function buildCandidateMoves(state: ProdutoState, difficulty: AIDifficulty): JogadaDupla[] {
  const tuning = TUNING[difficulty];
  const empties = rankEmptyCells(state.tabuleiro).slice(0, tuning.topCells);
  const { own, opponent } = getColorsForPlayer(state);
  const colorPairs: Array<readonly ['preta' | 'branca', 'preta' | 'branca']> = [
    [own, own],
    [own, opponent],
    [opponent, own],
    [opponent, opponent],
  ];

  if (state.primeiraJogada) {
    return empties.slice(0, tuning.topCells).flatMap((pos) => [
      { pos1: pos, cor1: own, pos2: null, cor2: null },
      { pos1: pos, cor1: opponent, pos2: null, cor2: null },
    ]);
  }

  const candidates: JogadaDupla[] = [];
  for (let i = 0; i < empties.length; i++) {
    const pos1 = empties[i];
    if (!pos1) continue;
    for (let j = i + 1; j < empties.length; j++) {
      const pos2 = empties[j];
      if (!pos2) continue;
      for (const [cor1, cor2] of colorPairs) {
        candidates.push({ pos1, cor1, pos2, cor2 });
        if (candidates.length >= tuning.maxCandidates) {
          return candidates;
        }
      }
    }
  }
  return candidates;
}

function scoreBoard(board: Record<string, Celula>, state: ProdutoState): number {
  const { own, opponent } = getColorsForPlayer(state);
  const ownScore = calcularPontuacao(board, own);
  const opponentScore = calcularPontuacao(board, opponent);
  if (!Object.keys(board).some(key => board[key] === 'vazia')) {
    return scoreTerminalResult(ownScore, opponentScore);
  }

  let score = ownScore.produto * 1.2 - opponentScore.produto * 1.45;

  if (ownScore.segundoMaiorGrupo === 0) score -= 220;
  if (opponentScore.segundoMaiorGrupo === 0 && opponentScore.totalPecas > 0) score += 240;

  if (ownScore.maiorGrupo > 0 && ownScore.segundoMaiorGrupo > 0) {
    const balance =
      Math.min(ownScore.maiorGrupo, ownScore.segundoMaiorGrupo) /
      Math.max(ownScore.maiorGrupo, ownScore.segundoMaiorGrupo);
    score += balance * 80;
  }

  if (opponentScore.segundoMaiorGrupo > 0) {
    score -= Math.abs(opponentScore.maiorGrupo - opponentScore.segundoMaiorGrupo) * 4;
  }

  score -= ownScore.totalPecas * 0.12;
  score += opponentScore.totalPecas * 0.08;

  return score;
}

function scoreTerminalResult(own: Pontuacao, opponent: Pontuacao): number {
  if (own.produto !== opponent.produto) {
    return own.produto > opponent.produto ? 100_000 : -100_000;
  }
  if (own.totalPecas !== opponent.totalPecas) {
    return own.totalPecas < opponent.totalPecas ? 100_000 : -100_000;
  }
  return 0;
}

function combineLookaheadScore(immediateScore: number, replyScoresForUs: number[]): number {
  if (replyScoresForUs.length === 0) return immediateScore + 400;
  return immediateScore + Math.min(...replyScoresForUs) * 0.8;
}

function rankOpponentScores(scores: number[], limit: number): number[] {
  return [...scores].sort((a, b) => b - a).slice(0, Math.max(0, limit));
}

function scoreMove(
  move: JogadaDupla,
  state: ProdutoState,
  difficulty: AIDifficulty,
  deadline: number,
): number {
  const board = state.tabuleiro;
  const first = indexOf(move.pos1);
  const second = move.pos2 ? indexOf(move.pos2) : -1;
  const firstKey = KEYS[first]!;
  const secondKey = KEYS[second];
  let placementBonus = 0;
  if (state.primeiraJogada) {
    placementBonus = Math.max(0, 20 - distanceToCenter(move.pos1) * 4);
  } else {
    placementBonus = countAdjacentOccupied(board, first) * 4;
    if (secondKey) placementBonus += countAdjacentOccupied(board, second) * 4;
  }
  board[firstKey] = move.cor1;
  if (secondKey && move.cor2) board[secondKey] = move.cor2;
  const score = scoreBoard(board, state) + placementBonus;
  const tuning = TUNING[difficulty];
  let result = score;

  if (tuning.lookahead) {
    const replyState: ProdutoState = {
      ...state,
      jogadorAtual: state.jogadorAtual === 'jogador1' ? 'jogador2' : 'jogador1',
      primeiraJogada: false,
    };
    const replies = buildCandidateMoves(replyState, difficulty).slice(0, tuning.responseCandidates * 3);
    if (replies.length === 0) {
      result += 400;
    } else {
      let bestReply = -Infinity;
      for (const [i, reply] of replies.entries()) {
        if (i > 0 && Date.now() >= deadline) break;
        const a = KEYS[indexOf(reply.pos1)]!;
        const b = reply.pos2 ? KEYS[indexOf(reply.pos2)] : undefined;
        board[a] = reply.cor1;
        if (b && reply.cor2) board[b] = reply.cor2;
        bestReply = Math.max(bestReply, scoreBoard(board, replyState));
        board[a] = 'vazia';
        if (b) board[b] = 'vazia';
      }
      result -= bestReply * 0.8;
    }
  }
  board[firstKey] = 'vazia';
  if (secondKey) board[secondKey] = 'vazia';
  return result;
}

function makeRng(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 0xffffffff;
  };
}

export function chooseFallbackMoveFromState(
  state: ProdutoState,
  difficulty: AIDifficulty,
  seed = Date.now(),
  timeBudgetMs = DIFFICULTY_PRESETS[difficulty].timeMs,
): JogadaDupla | null {
  const candidates = buildCandidateMoves(state, difficulty);
  if (candidates.length === 0) return null;

  const rng = makeRng(seed);
  const position = { ...state, tabuleiro: { ...state.tabuleiro } };
  const deadline = Date.now() + Math.max(1, Math.trunc(timeBudgetMs));
  const ranked: Array<{ move: JogadaDupla; score: number }> = [];
  for (const move of candidates) {
    if (ranked.length > 0 && Date.now() >= deadline) break;
    ranked.push({ move, score: scoreMove(move, position, difficulty, deadline) });
  }
  ranked.sort((a, b) => b.score - a.score);

  const topPool = ranked.slice(0, TUNING[difficulty].pickFromTop);
  const choice = topPool[Math.floor(rng() * topPool.length)] ?? ranked[0];
  return choice?.move ?? null;
}

function unpackState(packed: ProdutoPackedState): ProdutoState {
  const board: Record<string, Celula> = {};
  for (const pos of POSITIONS) {
    board[posToKey(pos)] = 'vazia';
  }

  for (let idx = 0; idx < POSITIONS.length; idx++) {
    const pos = POSITIONS[idx];
    if (!pos) continue;
    const key = posToKey(pos);
    const bit = idx < 32 ? 1 << idx : 1 << (idx - 32);
    const isBlack = idx < 32 ? (packed.blackLo & bit) !== 0 : (packed.blackHi & bit) !== 0;
    const isWhite = idx < 32 ? (packed.whiteLo & bit) !== 0 : (packed.whiteHi & bit) !== 0;
    if (isBlack) board[key] = 'preta';
    else if (isWhite) board[key] = 'branca';
  }

  return {
    tabuleiro: board,
    modo: 'vs-computador',
    jogadorAtual: packed.playerToMove === 0 ? 'jogador1' : 'jogador2',
    estado: 'a-jogar',
    primeiraJogada: packed.primeiraJogada,
    pontuacaoPretas: calcularPontuacao(board, 'preta'),
    pontuacaoBrancas: calcularPontuacao(board, 'branca'),
    jogadaEmCurso: { pos1: null, cor1: null },
    casasVazias: POSITIONS.filter((pos) => board[posToKey(pos)] === 'vazia'),
  };
}

export function packMove(move: JogadaDupla): ProdutoPackedMove | null {
  const posA = KEY_TO_INDEX.get(posToKey(move.pos1));
  if (posA === undefined) return null;

  const colorA = move.cor1 === 'preta' ? 0 : 1;
  if (!move.pos2 || !move.cor2) {
    return { posA, colorA, posB: -1, colorB: colorA };
  }

  const posB = KEY_TO_INDEX.get(posToKey(move.pos2));
  if (posB === undefined) return null;

  return {
    posA,
    colorA,
    posB,
    colorB: move.cor2 === 'preta' ? 0 : 1,
  };
}

export const __internal = { combineLookaheadScore, rankOpponentScores, scoreTerminalResult };

export function chooseFallbackPackedMove(
  packed: ProdutoPackedState,
  difficulty: AIDifficulty,
  seed = Date.now(),
  timeBudgetMs = DIFFICULTY_PRESETS[difficulty].timeMs,
): ProdutoPackedMove | null {
  const move = chooseFallbackMoveFromState(unpackState(packed), difficulty, seed, timeBudgetMs);
  return move ? packMove(move) : null;
}
