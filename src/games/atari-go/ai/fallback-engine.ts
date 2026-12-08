import type { DifficultyLevel } from '../../../ai-core/types';
import {
  calcularJogadasValidas,
  criarTabuleiroInicial,
  colocarPedra,
  encontrarGrupo,
  encontrarGruposEmAtari,
  reservaEsgotada,
  verificarCapturas,
} from '../logic';
import {
  REGRAS_CRJM_2027,
  type AtariGoRulesVersion,
  type AtariGoState,
  type Celula,
  TAMANHO_TABULEIRO,
  type Posicao,
} from '../types';
import type { AtariGoPackedState } from './types';

/**
 * Cobertura de segurança (aplicada a TODAS as jogadas legais, não só às mais
 * centrais — a ordenação por centro só serve para escolher entre candidatos):
 *  - `capture`  (N1): captura imediata sempre que existir.
 *  - `defend`   (N2): além disso, se há grupo próprio em atari e existe uma
 *                     resposta que elimina todas as capturas, escolhe-a.
 *  - `avoid`    (N3+): além disso, nunca oferece captura se houver alternativa segura.
 */
type SafetyCoverage = 'capture' | 'defend' | 'avoid';

interface FallbackPolicy {
  evalCap: number;
  blunderRate: number;
  candidateFrontier: number;
  safety: SafetyCoverage;
}

const POLICIES: Record<DifficultyLevel, FallbackPolicy> = {
  1: { evalCap: 6, blunderRate: 0.7, candidateFrontier: 3, safety: 'capture' },
  2: { evalCap: 12, blunderRate: 0.4, candidateFrontier: 4, safety: 'defend' },
  3: { evalCap: 20, blunderRate: 0.15, candidateFrontier: 6, safety: 'avoid' },
  4: { evalCap: 32, blunderRate: 0.04, candidateFrontier: 8, safety: 'avoid' },
  5: { evalCap: 48, blunderRate: 0, candidateFrontier: 12, safety: 'avoid' },
};

export interface FallbackOptions {
  level?: DifficultyLevel;
  seed?: number;
  timeBudgetMs?: number;
}

export function idxToPos(index: number): Posicao {
  return { linha: Math.floor(index / TAMANHO_TABULEIRO), coluna: index % TAMANHO_TABULEIRO };
}

export function posToIdx(pos: Posicao): number {
  return pos.linha * TAMANHO_TABULEIRO + pos.coluna;
}

function makeRng(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6D2B79F5) >>> 0;
    let mixed = Math.imul(value ^ (value >>> 15), 1 | value);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 0x1_0000_0000;
  };
}

function distanceToCenter(move: Posicao): number {
  return Math.abs(move.linha - 4) + Math.abs(move.coluna - 4);
}

function getColor(player: AtariGoState['jogadorAtual']): 'preta' | 'branca' {
  return player === 'jogador1' ? 'preta' : 'branca';
}

function opponent(player: AtariGoState['jogadorAtual']): AtariGoState['jogadorAtual'] {
  return player === 'jogador1' ? 'jogador2' : 'jogador1';
}

/** Interseções onde `cor` captura já (liberdade única de um grupo adversário em atari). */
function capturePoints(tabuleiro: Celula[][], cor: 'preta' | 'branca'): Set<number> {
  const adversaria = cor === 'preta' ? 'branca' : 'preta';
  const points = new Set<number>();
  for (const group of encontrarGruposEmAtari(tabuleiro, adversaria)) {
    const liberty = group.liberdades[0];
    if (liberty) points.add(posToIdx(liberty));
  }
  return points;
}

function scoreMove(
  state: AtariGoState, board: Celula[][], move: Posicao, ownColor: 'preta' | 'branca', exhausted: boolean,
): number {
  const opponentColor = ownColor === 'preta' ? 'branca' : 'preta';
  if (exhausted || state.tabuleiro[move.linha]?.[move.coluna] !== 'vazia') {
    // Older callers may have cached a move list for a different position.
    const next = colocarPedra(state, move);
    const winningStatus = state.jogadorAtual === 'jogador1' ? 'vitoria-jogador1' : 'vitoria-jogador2';
    return next.estado === winningStatus ? 100_000 : scorePlacement(next.tabuleiro, move, opponentColor);
  }
  if (verificarCapturas(board, move, ownColor).length) return 100_000;

  const row = board[move.linha]!;
  row[move.coluna] = ownColor;
  const value = scorePlacement(board, move, opponentColor);
  row[move.coluna] = 'vazia';
  return value;
}

function scorePlacement(board: Celula[][], move: Posicao, opponent: 'preta' | 'branca'): number {
  return (encontrarGrupo(board, move)?.liberdades.length ?? 0) * 8
    + encontrarGruposEmAtari(board, opponent).length * 45 - distanceToCenter(move) * 1.5;
}

export function legalMovesOf(state: AtariGoState): Posicao[] {
  if (state.estado !== 'a-jogar') return [];
  return state.jogadasValidas.length > 0
    ? state.jogadasValidas
    : calcularJogadasValidas(state.tabuleiro, state.jogadorAtual, state.rulesVersion);
}

/**
 * Devolve o índice 0..80 da jogada escolhida ou `null` quando não há lance
 * (estado terminal, reserva esgotada ou sem colocação legal).
 */
export function chooseFallbackMoveIndex(
  input: AtariGoState,
  options: FallbackOptions = {},
): number | null {
  // Um estado terminal nunca produz coordenadas de lance.
  if (input.estado !== 'a-jogar') return null;
  const level = options.level ?? 3;
  const policy = POLICIES[level];
  const legalMoves = legalMovesOf(input);
  if (legalMoves.length === 0) return null;
  const state: AtariGoState =
    input.jogadasValidas.length > 0 ? input : { ...input, jogadasValidas: legalMoves };

  const ownColor = getColor(state.jogadorAtual);
  const captures = capturePoints(state.tabuleiro, ownColor);
  let winning = Infinity;
  for (const move of legalMoves) {
    const index = posToIdx(move);
    if (captures.has(index) && index < winning) winning = index;
  }
  if (winning < Infinity) return winning;

  const legalSorted = [...legalMoves].sort(
    (a, b) => distanceToCenter(a) - distanceToCenter(b) || posToIdx(a) - posToIdx(b),
  );
  // 2/3. Defesa e não oferecer capturas — também sobre TODAS as jogadas legais.
  const board = state.tabuleiro.map(row => [...row]);
  let candidates = legalSorted;
  if (policy.safety !== 'capture') {
    const ownInAtari = encontrarGruposEmAtari(state.tabuleiro, ownColor).length > 0;
    if (policy.safety === 'avoid' || ownInAtari) {
      const enemyExhausted = reservaEsgotada(board, opponent(state.jogadorAtual), state.rulesVersion);
      const safe = enemyExhausted ? legalSorted : legalSorted.filter(move => {
        const row = board[move.linha]!;
        const previous = row[move.coluna]!;
        row[move.coluna] = ownColor;
        const answer = encontrarGruposEmAtari(board, ownColor).length === 0;
        row[move.coluna] = previous;
        return answer;
      });
      if (safe.length > 0) candidates = safe;
    }
  }

  const budgetMs = Math.max(1, Math.trunc(options.timeBudgetMs ?? 500));
  const deadline = Date.now() + budgetMs;
  const evaluated: Array<{ move: Posicao; score: number }> = [];
  const ownExhausted = reservaEsgotada(board, state.jogadorAtual, state.rulesVersion);

  for (const move of candidates) {
    if (evaluated.length >= policy.evalCap || (evaluated.length > 0 && Date.now() >= deadline)) break;
    evaluated.push({ move, score: scoreMove(state, board, move, ownColor, ownExhausted) });
  }

  if (evaluated.length === 0) return posToIdx(candidates[0]!);
  evaluated.sort((a, b) => b.score - a.score);
  const rng = makeRng(options.seed ?? 0xA7A71);
  let rank = 0;
  if (rng() < policy.blunderRate && evaluated.length > 1) {
    rank = 1 + Math.floor(rng() * Math.min(policy.candidateFrontier - 1, evaluated.length - 1));
  }
  return posToIdx(evaluated[rank]?.move ?? evaluated[0]!.move);
}

export function unpackPackedState(packed: AtariGoPackedState): AtariGoState {
  const tabuleiro = criarTabuleiroInicial();
  for (let index = 0; index < packed.board.length; index++) {
    const pos = idxToPos(index);
    const value = packed.board[index];
    tabuleiro[pos.linha]![pos.coluna] = value === 1 ? 'preta' : value === 2 ? 'branca' : 'vazia';
  }
  const jogadorAtual = packed.toPlay === 0 ? 'jogador1' : 'jogador2';
  const rulesVersion: AtariGoRulesVersion | undefined =
    packed.rulesVersion === REGRAS_CRJM_2027 ? REGRAS_CRJM_2027 : undefined;
  const jogadasValidas = calcularJogadasValidas(tabuleiro, jogadorAtual, rulesVersion);
  return {
    tabuleiro,
    modo: 'vs-computador',
    jogadorAtual,
    // Sem colocação possível (ou reserva esgotada) o estado é terminal.
    estado: jogadasValidas.length === 0 ? 'empate' : 'a-jogar',
    jogadasValidas,
    ultimaJogada: null,
    pedrasCapturadas: { pretas: 0, brancas: 0 },
    ...(rulesVersion === undefined ? {} : { rulesVersion }),
  };
}

export function chooseFallbackMoveIndexFromPacked(
  packed: AtariGoPackedState,
  options: FallbackOptions = {},
): number | null {
  return chooseFallbackMoveIndex(unpackPackedState(packed), options);
}

export const __internal = { policies: POLICIES };
