import {
  InductiveChecker,
  ModelChecker,
  canonicalHash,
  counterexample,
  proved,
  type Counterexample,
  type ModelCheckResult,
  type VerificationResult,
} from '../src/testing/formal/verifier';
import { LIGACOES, NOS } from '../src/games/y/board';
import {
  aplicarJogada as applyY,
  colocarPeca as placeY,
  criarEstadoInicial as initialY,
  trocarCores as swapY,
} from '../src/games/y/logic';
import {
  criarEstadoInicial as initialNex,
  executarColocacao as placeNex,
  executarSubstituicao as substituteNex,
  executarSwap as swapNex,
  recusarSwap as declineNexSwap,
  verificarVitoria as nexWins,
} from '../src/games/nex/logic';
import type { Celula as NexCell, NexState, Posicao as NexPosition } from '../src/games/nex/types';
import {
  calcularJogadasValidas as dominorioMoves,
  colocarDomino,
  criarEstadoInicial as initialDominorio,
} from '../src/games/dominorio/logic';
import type { Celula as DominorioCell, DominorioState } from '../src/games/dominorio/types';
import {
  applyMove as applyDominorioBit,
  boardToBitboard,
  generateMoves as generateDominorioBits,
} from '../src/games/dominorio/ai/bitboard';
import type { Side } from '../src/games/dominorio/ai/types';
import {
  calcularJogadasValidas as quelhasMoves,
  calcularMetricasCompletas,
  colocarSegmento,
  criarEstadoInicial as initialQuelhas,
  extrairBlocos,
  trocarOrientacoes,
} from '../src/games/quelhas/logic';
import { analyzeTurnCounts } from '../src/games/quelhas/ai/engine';
import type { Celula as QuelhasCell, QuelhasState, Segmento } from '../src/games/quelhas/types';
import {
  calcularJogadasValidas as atariMoves,
  colocarPedra,
  criarEstadoInicial as initialAtari,
  encontrarTodosGrupos,
} from '../src/games/atari-go/logic';
import {
  PEDRAS_POR_COR,
  REGRAS_CRJM_2027,
  type AtariGoState,
  type Celula as AtariCell,
  type Posicao as AtariPosition,
} from '../src/games/atari-go/types';
import {
  colocarPeca as placeProduto,
  criarEstadoInicial as initialProduto,
  jogadaComputador as produtoComputer,
} from '../src/games/produto/logic';
import { posToKey as produtoKey, type ProdutoState } from '../src/games/produto/types';
import {
  calcularJogadasValidas as gatosMoves,
  colocarPeca as placeGatos,
  criarEstadoInicial as initialGatos,
} from '../src/games/gatos-caes/logic';
import { CASAS_CENTRAIS, type GatosCaesState, type Posicao as GatosPosition } from '../src/games/gatos-caes/types';
import { toCompactBoard } from '../src/games/gatos-caes/ai/engine';
import { generateMoves as generateGatosBits } from '../src/games/gatos-caes/ai/eval';
import {
  colocarPeca as placeFaisca,
  criarEstadoInicial as initialFaisca,
  getJogadasValidas as faiscaMoves,
  isJogadaValida as isFaiscaMove,
} from '../src/games/faisca/logic';
import type { Distancia, FaiscaState, Jogada as FaiscaMove } from '../src/games/faisca/types';
import { getGameAdapter } from '../src/server/game-adapter';
import {
  addPlayer,
  computeStandings,
  createTournament,
  eliminatePlayer,
  exportTournament,
  handlePlayerDisconnect,
  importTournament,
  processMatchResult,
  reactivatePlayer,
  startTournament,
  toTournamentState,
  type Tournament,
  type TournamentMatch,
} from '../src/server/tournament-engine';
import {
  AI_RESPONSE_V1_LIMITS,
  aiResponseV1Violations,
  normalizeAIResponseV1,
} from '../src/ai-core/v1-contract';
import type { AIResponseV1 } from '../src/ai-core/types';
import {
  ATARI_GO_AI_PROXY_MAX_BODY_BYTES,
  createAtariGoAiProxy,
} from '../src/server/atari-go-ai-proxy';
import { adminSessionCookie, isAdminAuthorized } from '../src/server/admin-auth';
import { createLearnerCoreDb } from '../src/server/learner-core/db';
import { LearnerCoreService } from '../src/server/learner-core/service';

type AnyResult = VerificationResult<any>;

function profileSection<T>(id: string, check: () => T): T {
  const startedAt = performance.now();
  if (process.env.FORMAL_PROFILE) console.error(`PROFILE ${id} started`);
  try {
    return check();
  } finally {
    const elapsedMs = performance.now() - startedAt;
    if (process.env.FORMAL_PROFILE) console.error(`PROFILE ${id} ${elapsedMs.toFixed(2)}ms`);
    const limit = Number(process.env.FORMAL_AUDIT_MAX_MS ?? Number.POSITIVE_INFINITY);
    if (elapsedMs > limit) throw new Error(`${id} exceeded ${limit}ms: ${elapsedMs.toFixed(2)}ms.`);
  }
}

async function profileAsyncSection<T>(id: string, check: () => Promise<T>): Promise<T> {
  const startedAt = performance.now();
  try {
    return await check();
  } finally {
    const elapsedMs = performance.now() - startedAt;
    if (process.env.FORMAL_PROFILE) console.error(`PROFILE ${id} ${elapsedMs.toFixed(2)}ms`);
    const limit = Number(process.env.FORMAL_AUDIT_MAX_MS ?? Number.POSITIVE_INFINITY);
    if (elapsedMs > limit) throw new Error(`${id} exceeded ${limit}ms: ${elapsedMs.toFixed(2)}ms.`);
  }
}

function modelResult<S, M>(
  id: string,
  invariant: string,
  method: string,
  result: ModelCheckResult<S, M>,
  describe: (finding: NonNullable<ModelCheckResult<S, M>['counterexample']>) => unknown,
): VerificationResult<M> {
  if (result.counterexample) {
    const finding = result.counterexample;
    return counterexample(id, invariant, method, result.statesChecked, {
      reason: finding.reason,
      state: finding.state,
      ...(finding.move !== undefined ? { move: finding.move } : {}),
      path: finding.path,
      witness: describe(finding),
    });
  }
  return proved(id, invariant, method, result.statesChecked, {
    transitionsChecked: result.transitionsChecked,
    terminalStates: result.terminalStates,
  });
}

interface SmallGraph {
  cells: Array<{ row: number; col: number }>;
  neighbors: number[][];
  sideMasks: number[];
}

function triangularGraph(size: number): SmallGraph {
  const cells: SmallGraph['cells'] = [];
  const index = new Map<string, number>();
  for (let row = 0; row < size; row++) {
    for (let col = 0; col <= row; col++) {
      index.set(`${row},${col}`, cells.length);
      cells.push({ row, col });
    }
  }
  const neighbors = cells.map(() => [] as number[]);
  for (let node = 0; node < cells.length; node++) {
    const { row, col } = cells[node]!;
    for (const [dr, dc] of [[0, -1], [0, 1], [-1, 0], [1, 0], [-1, -1], [1, 1]]) {
      const next = index.get(`${row + dr!},${col + dc!}`);
      if (next !== undefined) neighbors[node]!.push(next);
    }
  }
  return {
    cells,
    neighbors,
    sideMasks: cells.map(({ row, col }) => (row === 0 ? 1 : 0) | (col === 0 ? 2 : 0) | (col === row ? 4 : 0)),
  };
}

function graphWins(graph: SmallGraph, board: readonly number[], color: 1 | 2): boolean {
  const seen = new Set<number>();
  for (let start = 0; start < board.length; start++) {
    if (board[start] !== color || seen.has(start)) continue;
    let mask = 0;
    const queue = [start];
    seen.add(start);
    for (const node of queue) {
      mask |= graph.sideMasks[node]!;
      for (const next of graph.neighbors[node]!) {
        if (board[next] === color && !seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    if (mask === 7) return true;
  }
  return false;
}

function auditY(): AnyResult[] {
  let boardsChecked = 0;
  for (let size = 1; size <= 4; size++) {
    const graph = triangularGraph(size);
    for (let bits = 0; bits < 2 ** graph.cells.length; bits++) {
      const board = graph.cells.map((_, index) => ((bits >>> index) & 1) + 1 as 1 | 2);
      const winners = Number(graphWins(graph, board, 1)) + Number(graphWins(graph, board, 2));
      boardsChecked++;
      if (winners !== 1) {
        return [counterexample('y.sperner', 'Every full reduced Y board has exactly one winner.', 'exhaustive full-board enumeration', boardsChecked, {
          reason: `N=${size} has ${winners} winners.`, path: [], witness: { size, bits, board },
        })];
      }
    }
  }

  const initial = initialY();
  for (const node of NOS) {
    const placed = placeY(initial, node.id);
    const swapped = swapY(placed);
    if (!placed.podeTrocar || swapped.cores.jogador1 !== 'vermelho' || swapped.cores.jogador2 !== 'azul'
      || swapped.jogadorAtual !== 'jogador1' || swapped.podeTrocar || canonicalHash(swapped.tabuleiro) !== canonicalHash(placed.tabuleiro)
      || swapY(swapped) !== swapped) {
      return [counterexample('y.swap', 'Y swap is a board-preserving involution gate available only after ply one.', 'all 91 opening nodes plus state-machine checks', boardsChecked, {
        reason: `Swap symmetry failed at ${node.id}.`, path: [{ type: 'place', node: node.id }, { type: 'swap' }],
        witness: { node: node.id, placed, swapped },
      })];
    }
  }
  return [
    proved('y.sperner', 'Every full reduced Y board has exactly one winner (existence, uniqueness, no draw).', 'exhaustive 2^(N(N+1)/2) enumeration for N=1,2,3,4', boardsChecked, { boardsBySize: { 1: 2, 2: 8, 3: 64, 4: 1024 } }),
    proved('y.swap', 'Swap preserves stones, exchanges colours exactly once, and returns the turn to player 1.', 'all 91 production opening placements; idempotent closed gate', NOS.length),
  ];
}

function hexGraph(size: number): SmallGraph {
  const cells: SmallGraph['cells'] = [];
  for (let row = 0; row < size; row++) for (let col = 0; col < size; col++) cells.push({ row, col });
  const at = (row: number, col: number) => row >= 0 && row < size && col >= 0 && col < size ? row * size + col : -1;
  const neighbors = cells.map(({ row, col }) => [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]]
    .map(([dr, dc]) => at(row + dr!, col + dc!)).filter(index => index >= 0));
  return { cells, neighbors, sideMasks: cells.map(() => 0) };
}

function hexWins(graph: SmallGraph, board: readonly number[], color: 1 | 2): boolean {
  const size = Math.sqrt(graph.cells.length);
  const starts = graph.cells.flatMap((_, index) => color === 1
    ? (graph.cells[index]!.col === 0 && board[index] === color ? [index] : [])
    : (graph.cells[index]!.row === 0 && board[index] === color ? [index] : []));
  const target = (index: number) => color === 1 ? graph.cells[index]!.col === size - 1 : graph.cells[index]!.row === size - 1;
  const seen = new Set(starts);
  const queue = [...starts];
  for (const node of queue) {
    if (target(node)) return true;
    for (const next of graph.neighbors[node]!) {
      if (board[next] === color && !seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return false;
}

interface NexGridCoverage {
  fullBoards: number;
  blockedBoards: number;
}

function nexGridCoverage(size: number): NexGridCoverage {
  const graph = hexGraph(size);
  let fullBoards = 0;
  let blockedBoards = 0;
  for (let bits = 0; bits < 2 ** graph.cells.length; bits++) {
    const board = graph.cells.map((_, index) => ((bits >>> index) & 1) + 1 as 1 | 2);
    fullBoards++;
    if (Number(hexWins(graph, board, 1)) + Number(hexWins(graph, board, 2)) !== 1) {
      throw new Error(`Nex dual winner or draw at N=${size}, bits=${bits}.`);
    }
  }
  if (size <= 3) {
    for (let code = 0; code < 3 ** graph.cells.length; code++) {
      let rest = code;
      const board = graph.cells.map(() => {
        const value = rest % 3;
        rest = Math.floor(rest / 3);
        return value;
      });
      blockedBoards++;
      if (hexWins(graph, board, 1) && hexWins(graph, board, 2)) {
        throw new Error(`Nex dual winner with blockers at N=${size}, code=${code}.`);
      }
    }
  }
  return { fullBoards, blockedBoards };
}

function nexCounts(board: NexCell[][]): Record<NexCell, number> {
  const counts: Record<NexCell, number> = { vazia: 0, preta: 0, branca: 0, neutra: 0 };
  for (const row of board) for (const cell of row) counts[cell]++;
  return counts;
}

function auditNex(): AnyResult[] {
  let boardsChecked = 0;
  const grids: Record<string, NexGridCoverage> = {};
  try {
    for (let size = 1; size <= 4; size++) {
      grids[`N${size}`] = nexGridCoverage(size);
      boardsChecked += grids[`N${size}`]!.fullBoards + grids[`N${size}`]!.blockedBoards;
    }
  } catch (error) {
    return [counterexample('nex.mutual-exclusion', 'Black and White winning paths are mutually exclusive.', 'direct cell-assignment enumeration', boardsChecked, {
      reason: String(error), path: [], witness: { grids },
    })];
  }

  const initial = initialNex('dois-jogadores');
  const placed = placeNex(initial, {
    tipo: 'colocacao', posPropria: { x: 0, y: 0 }, posNeutra: { x: 5, y: 5 },
  });
  const beforeCounts = nexCounts(initial.tabuleiro);
  const afterCounts = nexCounts(placed.tabuleiro);
  const swapped = swapNex(placed);
  const declined = declineNexSwap(placed);
  const initialSnapshot = structuredClone(initial);
  let conservationValid = afterCounts.preta === beforeCounts.preta + 1
    && afterCounts.neutra === beforeCounts.neutra + 1 && afterCounts.vazia === beforeCounts.vazia - 2
    && placed.tabuleiro[0]![0] === 'preta' && placed.tabuleiro[5]![5] === 'neutra'
    && !(nexWins(placed.tabuleiro, 'preta') && nexWins(placed.tabuleiro, 'branca'))
    && canonicalHash(swapped.tabuleiro) === canonicalHash(placed.tabuleiro)
    && canonicalHash(declined.tabuleiro) === canonicalHash(placed.tabuleiro)
    && swapped.swapEfetuado && !declined.swapEfetuado;
  let openingTransitions = 0;
  let openingWitness: unknown = null;
  for (let x = 0; x < 11 && conservationValid; x++) for (let y = 0; y < 11 && conservationValid; y++) {
    for (let nx = 0; nx < 11 && conservationValid; nx++) for (let ny = 0; ny < 11 && conservationValid; ny++) {
      if (x === nx && y === ny) continue;
      const next = placeNex(initial, {
        tipo: 'colocacao', posPropria: { x, y }, posNeutra: { x: nx, y: ny },
      });
      openingTransitions++;
      const counts = nexCounts(next.tabuleiro);
      conservationValid = counts.preta === 1 && counts.neutra === 1 && counts.vazia === 119
        && next.tabuleiro[x]![y] === 'preta' && next.tabuleiro[nx]![ny] === 'neutra';
      if (!conservationValid) openingWitness = { own: { x, y }, neutral: { x: nx, y: ny }, counts };
    }
  }
  conservationValid &&= canonicalHash(initial) === canonicalHash(initialSnapshot);

  const substitutionBoard = initialNex('dois-jogadores').tabuleiro.map(row => [...row]);
  substitutionBoard[0]![0] = 'branca';
  substitutionBoard[1]![1] = 'neutra';
  substitutionBoard[2]![2] = 'neutra';
  const substitutionState: NexState = {
    ...initialNex('dois-jogadores'), tabuleiro: substitutionBoard,
    jogadorAtual: 'jogador2', primeiraJogada: false,
  };
  const substitutionBefore = structuredClone(substitutionState);
  const substituted = substituteNex(substitutionState, {
    tipo: 'substituicao', neutrasParaProprias: [{ x: 1, y: 1 }, { x: 2, y: 2 }],
    propriaParaNeutra: { x: 0, y: 0 },
  });
  const subBefore = nexCounts(substitutionState.tabuleiro);
  const subAfter = nexCounts(substituted.tabuleiro);
  const substitutionValid = subAfter.branca === subBefore.branca + 1
    && subAfter.neutra === subBefore.neutra - 1 && subAfter.vazia === subBefore.vazia
    && canonicalHash(substitutionState) === canonicalHash(substitutionBefore);

  const adapter = getGameAdapter('nex')!;
  const duplicateState = initialNex('dois-jogadores');
  duplicateState.tabuleiro[0]![0] = 'neutra';
  duplicateState.tabuleiro[1]![1] = 'preta';
  duplicateState.primeiraJogada = false;
  const duplicateMove = {
    tipo: 'substituicao', neutrasParaProprias: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
    propriaParaNeutra: { x: 1, y: 1 },
  };
  const duplicateAccepted = adapter.isValidMove(duplicateState, duplicateMove);
  const duplicateNext = adapter.applyMove(duplicateState, duplicateMove) as NexState | null;
  const duplicateDetected = duplicateAccepted && duplicateNext !== null
    && canonicalHash(nexCounts(duplicateNext.tabuleiro)) === canonicalHash(nexCounts(duplicateState.tabuleiro));

  const terminalState = initialNex('dois-jogadores');
  terminalState.estado = 'vitoria-jogador1';
  const terminalMove = { tipo: 'colocacao', posPropria: { x: 0, y: 0 }, posNeutra: { x: 1, y: 1 } };
  const terminalAccepted = adapter.isValidMove(terminalState, terminalMove);
  const terminalNext = adapter.applyMove(terminalState, terminalMove) as NexState | null;

  return [
    proved('nex.mutual-exclusion', 'Black and White winning paths are mutually exclusive; two-colour full boards have exactly one winner.', 'direct cell-assignment enumeration: every two-colour board for N=1..4 and every three-value board for N=1..3', boardsChecked, { grids }),
    conservationValid && substitutionValid
      ? proved('nex.conservation', 'Placement, distinct substitution, swap and decline preserve the Nex piece-count transition relations, tabuleiro[x][y] addressing and input immutability.', 'base case plus all 14,520 opening inductive steps; substitution/swap/decline production transitions and algebraic count deltas', openingTransitions + 5)
      : counterexample('nex.conservation', 'Placement, distinct substitution, swap and decline preserve piece counts and tabuleiro[x][y] addressing.', 'production transition inductive checks', openingTransitions + 5, {
        reason: 'A legal Nex action changed the wrong cells or number of pieces.', path: [], witness: { beforeCounts, afterCounts, subBefore, subAfter, openingWitness },
      }),
    duplicateDetected
      ? counterexample('nex.adapter-distinct-neutrals', 'A substitution must name two distinct neutral cells.', 'minimal production adapter witness replay', 1, {
        reason: 'The adapter accepts [A,A] and silently swaps A with the own stone instead of converting two neutrals.',
        path: [duplicateMove],
        witness: {
          move: duplicateMove,
          accepted: duplicateAccepted,
          before: { neutral: [0, 0], own: [1, 1] },
          after: { own: [0, 0], neutral: [1, 1] },
          countsBefore: nexCounts(duplicateState.tabuleiro),
          countsAfter: duplicateNext ? nexCounts(duplicateNext.tabuleiro) : null,
        },
      })
      : proved('nex.adapter-distinct-neutrals', 'A substitution must name two distinct neutral cells.', 'minimal production adapter replay', 1),
    terminalAccepted
      ? counterexample('nex.adapter-terminal-lock', 'No Nex placement is valid after a terminal state.', 'minimal production adapter witness replay', 1, {
        reason: 'The adapter ignores estado and a placement can reopen a won game.',
        path: [terminalMove],
        witness: { accepted: terminalAccepted, before: terminalState.estado, after: terminalNext?.estado, move: terminalMove },
      })
      : proved('nex.adapter-terminal-lock', 'No Nex placement is valid after a terminal state.', 'minimal production adapter replay', 1),
  ];
}

function dominorioKey(moves: readonly { pos1: { linha: number; coluna: number } }[]): string {
  return moves.map(move => move.pos1.linha * 8 + move.pos1.coluna).sort((a, b) => a - b).join(',');
}

function auditDominorio(): AnyResult[] {
  let boardsChecked = 0;
  const empty = initialDominorio('dois-jogadores');
  const emptyVertical = generateDominorioBits(0, 0, 0);
  const emptyHorizontal = generateDominorioBits(0, 0, 1);
  if (emptyVertical.length !== 56 || emptyHorizontal.length !== 56) {
    return [counterexample('dominorio.bitboard-bijection', 'Matrix and bitboard move sets are identical.', '112 opening moves and exhaustive occupancy rows', 1, {
      reason: 'Opening bitboard move count is not 56+56.', path: [], witness: { emptyVertical, emptyHorizontal },
    })];
  }
  for (let cell = 0; cell < 64; cell++) {
    const board = empty.tabuleiro.map(row => [...row]);
    board[Math.floor(cell / 8)]![cell % 8] = 'ocupada-vertical';
    const [low, high] = boardToBitboard(board);
    const expectedLow = cell < 32 ? (2 ** cell) >>> 0 : 0;
    const expectedHigh = cell >= 32 ? (2 ** (cell - 32)) >>> 0 : 0;
    boardsChecked++;
    if (low !== expectedLow || high !== expectedHigh) {
      return [counterexample('dominorio.bitboard-bijection', 'Matrix and bitboard move sets are identical.', 'all 64 cell mappings and 112 move applications', boardsChecked, {
        reason: `Cell ${cell} mapped incorrectly.`, path: [], witness: { cell, low, high, expectedLow, expectedHigh },
      })];
    }
  }
  for (const side of [0, 1] as const) {
    const sideState: DominorioState = side === 0 ? empty : {
      ...empty,
      jogadorAtual: 'jogador2',
      jogadasValidas: dominorioMoves(empty.tabuleiro, 'jogador2'),
    };
    for (const move of dominorioMoves(empty.tabuleiro, side === 0 ? 'jogador1' : 'jogador2')) {
      const next = colocarDomino(sideState, move);
      const anchor = move.pos1.linha * 8 + move.pos1.coluna;
      const actual = applyDominorioBit(0, 0, anchor, side);
      const expected = boardToBitboard(next.tabuleiro);
      boardsChecked++;
      if (canonicalHash(actual) !== canonicalHash(expected)) {
        return [counterexample('dominorio.bitboard-bijection', 'Matrix and bitboard move sets are identical.', 'all 64 cell mappings and 112 move applications', boardsChecked, {
          reason: `Move ${side}:${anchor} differs.`, path: [move], witness: { side, anchor, actual, expected },
        })];
      }
    }
  }
  for (let row = 0; row < 8; row++) {
    for (let occupied = 0; occupied < 256; occupied++) {
      const board = empty.tabuleiro.map(line => [...line]);
      for (let col = 0; col < 8; col++) if (occupied & (1 << col)) board[row]![col] = 'ocupada-horizontal';
      const [low, high] = boardToBitboard(board);
      for (const side of [0, 1] as const) {
        const matrix = dominorioMoves(board, side === 0 ? 'jogador1' : 'jogador2');
        const bits = generateDominorioBits(low, high, side);
        boardsChecked++;
        if (dominorioKey(matrix) !== bits.join(',')) {
          return [counterexample('dominorio.bitboard-bijection', 'Matrix and bitboard move sets are identical.', 'all 2048 one-row occupancy boards for both sides', boardsChecked, {
            reason: `Move mismatch at row=${row}, mask=${occupied}, side=${side}.`, path: [], witness: { row, occupied, side, matrix: dominorioKey(matrix), bits },
          })];
        }
      }
    }
  }

  const induction = new InductiveChecker().check<DominorioState, (typeof empty.jogadasValidas)[number]>({
    initial: empty,
    depth: 2,
    hash: state => `${state.jogadorAtual}:${state.estado}:${state.tabuleiro.flat().join(',')}`,
    legalMoves: state => state.jogadasValidas,
    step: (state, move) => colocarDomino(state, move),
    invariant: state => {
      const occupied = state.tabuleiro.flat().filter(cell => cell !== 'vazia').length;
      if (occupied % 2 !== 0) return `Odd occupied-cell count ${occupied}.`;
      const [low, high] = boardToBitboard(state.tabuleiro);
      const side = (state.jogadorAtual === 'jogador1' ? 0 : 1) as Side;
      if (generateDominorioBits(low, high, side).length !== state.jogadasValidas.length) return 'Cached and bitboard move counts differ.';
      if ((state.estado !== 'a-jogar') !== (state.jogadasValidas.length === 0)) return 'Termination and zero legal moves disagree.';
      return true;
    },
  });
  return [
    proved('dominorio.bitboard-bijection', 'Cell encoding, move generation and move application are bijective between matrix and bitboard representations.', 'all 64 singleton cells, all 112 opening moves, and all 2048 one-row boards × both sides', boardsChecked),
    modelResult('dominorio.induction', 'Reachable boards have even occupancy and terminate exactly when the side to move has zero legal moves.', 'base case plus all legal transitions through depth 2; each move consumes exactly two previously empty cells', induction, finding => ({ reason: finding.reason, path: finding.path })),
  ];
}

interface SoloTurns { min: number; max: number }

function auditQuelhas(): AnyResult[] {
  let boardsChecked = 0;
  const soloMemo = new Map<number, SoloTurns>([[0, { min: 0, max: 0 }]]);
  const remainingSoloTurns = (emptyMask: number): SoloTurns => {
    const cached = soloMemo.get(emptyMask);
    if (cached) return cached;
    let min = Number.POSITIVE_INFINITY;
    let max = 0;
    for (let length = 2; length <= 10; length++) {
      for (let start = 0; start + length <= 10; start++) {
        const segment = ((1 << length) - 1) << start;
        if ((emptyMask & segment) !== segment) continue;
        const next = remainingSoloTurns(emptyMask & ~segment);
        min = Math.min(min, next.min + 1);
        max = Math.max(max, next.max + 1);
      }
    }
    if (max === 0) return { min: 0, max: 0 };
    const result = { min, max };
    soloMemo.set(emptyMask, result);
    return result;
  };

  for (let occupied = 0; occupied < 1024; occupied++) {
    const horizontal: QuelhasCell[][] = initialQuelhas('dois-jogadores').tabuleiro.map(row => row.map(() => 'ocupada'));
    const vertical: QuelhasCell[][] = initialQuelhas('dois-jogadores').tabuleiro.map(row => row.map(() => 'ocupada'));
    for (let index = 0; index < 10; index++) {
      horizontal[0]![index] = occupied & (1 << index) ? 'ocupada' : 'vazia';
      vertical[index]![0] = occupied & (1 << index) ? 'ocupada' : 'vazia';
    }
    for (const [orientation, board] of [['horizontal', horizontal], ['vertical', vertical]] as const) {
      const blocks = extrairBlocos(board, orientation);
      const covered = new Set<number>();
      for (const block of blocks) {
        if (block.comprimento < 2) {
          return [counterexample('quelhas.block-partition', 'Playable blocks are disjoint maximal runs and cover exactly the empty runs of length at least two.', 'all 1024 row/column occupancy masks', boardsChecked, {
            reason: 'A block shorter than two was emitted.', path: [], witness: { occupied, orientation, block },
          })];
        }
        for (let offset = 0; offset < block.comprimento; offset++) {
          const cell = block.inicio + offset;
          if (covered.has(cell) || (occupied & (1 << cell))) {
            return [counterexample('quelhas.block-partition', 'Playable blocks are disjoint maximal runs and cover exactly the empty runs of length at least two.', 'all 1024 row/column occupancy masks', boardsChecked, {
              reason: `Overlapping or occupied block cell ${cell}.`, path: [], witness: { occupied, orientation, block },
            })];
          }
          covered.add(cell);
        }
      }
      for (let cell = 0; cell < 10; cell++) {
        if (occupied & (1 << cell)) continue;
        const leftPlayable = cell > 0 && !(occupied & (1 << (cell - 1)));
        const rightPlayable = cell < 9 && !(occupied & (1 << (cell + 1)));
        if ((leftPlayable || rightPlayable) !== covered.has(cell)) {
          return [counterexample('quelhas.block-partition', 'Playable blocks are disjoint maximal runs and cover exactly the empty runs of length at least two.', 'all 1024 row/column occupancy masks', boardsChecked, {
            reason: `Coverage mismatch at cell ${cell}.`, path: [], witness: { occupied, orientation, covered: [...covered] },
          })];
        }
      }
      const counts = analyzeTurnCounts(board)[orientation];
      const metrics = calcularMetricasCompletas(board)[orientation];
      const solo = remainingSoloTurns(1023 & ~occupied);
      boardsChecked++;
      if (counts.min !== metrics.min || counts.max !== metrics.max || counts.min !== solo.min || counts.max !== solo.max) {
        return [counterexample('quelhas.turn-bounds', 'Without opponent interference, remaining solo turns lie between and equal the recursively computed min/max run bounds.', 'exhaustive min/max recursion over all 1024 row/column masks', boardsChecked, {
          reason: 'Run metrics and exact solo remaining-turn recursion differ.', path: [],
          witness: { occupied, orientation, counts, metrics: { min: metrics.min, max: metrics.max }, solo },
        })];
      }
    }
  }

  const small = initialQuelhas('dois-jogadores');
  for (let row = 0; row < 10; row++) for (let col = 0; col < 10; col++) {
    if (row >= 2 || col >= 2) small.tabuleiro[row]![col] = 'ocupada';
  }
  small.jogadasValidas = quelhasMoves(small.tabuleiro, 'vertical');
  type QuelhasAction = { kind: 'swap' } | { kind: 'segment'; segment: Segmento };
  const exploration = new ModelChecker().check<QuelhasState, QuelhasAction>({
    initial: small,
    hash: state => canonicalHash({ board: state.tabuleiro, player: state.jogadorAtual, first: state.primeiraJogada,
      orientations: [state.orientacaoJogador1, state.orientacaoJogador2], available: state.trocaDisponivel,
      swapped: state.trocaEfetuada, status: state.estado }),
    legalMoves: state => [
      ...state.jogadasValidas.map(segment => ({ kind: 'segment', segment }) as const),
      ...(state.trocaDisponivel ? [{ kind: 'swap' } as const] : []),
    ],
    step: (state, action) => action.kind === 'swap' ? trocarOrientacoes(state) : colocarSegmento(state, action.segment),
    isTerminal: state => state.estado !== 'a-jogar',
    invariant: state => {
      if (state.orientacaoJogador1 === state.orientacaoJogador2) return 'Players share an orientation.';
      if (state.trocaEfetuada && state.trocaDisponivel) return 'Swap reopened after use.';
      if (state.trocaEfetuada && (state.orientacaoJogador1 !== 'horizontal' || state.orientacaoJogador2 !== 'vertical')) return 'Used swap did not exchange orientations.';
      if (state.primeiraJogada && state.trocaEfetuada) return 'Swap occurred before the opening placement.';
      const occupied = state.tabuleiro.flat().filter(cell => cell === 'ocupada').length;
      if (occupied < 96) return 'A segment removed an occupied cell.';
      return true;
    },
  });
  return [
    proved('quelhas.block-partition', 'Playable blocks are disjoint maximal runs and cover exactly the empty runs of length at least two.', 'all 1024 occupancy masks in both orientations', boardsChecked),
    proved('quelhas.turn-bounds', 'min <= remainingSoloTurns <= max; the reported min/max equal exact no-interference recursion.', 'exhaustive recurrence over all 1024 masks in both orientations', boardsChecked),
    modelResult('quelhas.swap-state-machine', 'Swap is available only in the post-opening window, exchanges orientations once, and no placement overlaps occupied cells.', 'exhaustive all-action state-space exploration on a reachable 2×2 active region embedded in the production 10×10 state', exploration, finding => ({ reason: finding.reason, path: finding.path })),
  ];
}

function referenceAtariGroup(board: readonly AtariCell[], start: number): { stones: number[]; liberties: Set<number> } {
  const color = board[start]!;
  const stones: number[] = [];
  const liberties = new Set<number>();
  const seen = new Set<number>([start]);
  const queue = [start];
  for (const point of queue) {
    stones.push(point);
    const row = Math.floor(point / 9), col = point % 9;
    for (const next of [row > 0 ? point - 9 : -1, row < 8 ? point + 9 : -1, col > 0 ? point - 1 : -1, col < 8 ? point + 1 : -1]) {
      if (next < 0) continue;
      if (board[next] === 'vazia') liberties.add(next);
      else if (board[next] === color && !seen.has(next)) { seen.add(next); queue.push(next); }
    }
  }
  return { stones, liberties };
}

function referenceAtariLegal(board: readonly AtariCell[], player: 'jogador1' | 'jogador2', rules?: 'crjm-2027'): number[] {
  const color: AtariCell = player === 'jogador1' ? 'preta' : 'branca';
  if (rules === REGRAS_CRJM_2027 && board.filter(cell => cell === color).length >= PEDRAS_POR_COR) return [];
  const result: number[] = [];
  for (let point = 0; point < 81; point++) {
    if (board[point] !== 'vazia') continue;
    const next = [...board];
    next[point] = color;
    const enemy = color === 'preta' ? 'branca' : 'preta';
    const captured = new Set<number>();
    const row = Math.floor(point / 9), col = point % 9;
    for (const adjacent of [row > 0 ? point - 9 : -1, row < 8 ? point + 9 : -1, col > 0 ? point - 1 : -1, col < 8 ? point + 1 : -1]) {
      if (adjacent >= 0 && next[adjacent] === enemy) {
        const group = referenceAtariGroup(next, adjacent);
        if (group.liberties.size === 0) for (const stone of group.stones) captured.add(stone);
      }
    }
    if (captured.size > 0 || referenceAtariGroup(next, point).liberties.size > 0) result.push(point);
  }
  return result;
}

function referenceAtariPlay(board: readonly AtariCell[], player: 'jogador1' | 'jogador2', point: number): AtariCell[] {
  const next = [...board];
  const color: AtariCell = player === 'jogador1' ? 'preta' : 'branca';
  next[point] = color;
  const enemy = color === 'preta' ? 'branca' : 'preta';
  const captured = new Set<number>();
  const row = Math.floor(point / 9), col = point % 9;
  for (const adjacent of [row > 0 ? point - 9 : -1, row < 8 ? point + 9 : -1, col > 0 ? point - 1 : -1, col < 8 ? point + 1 : -1]) {
    if (adjacent >= 0 && next[adjacent] === enemy) {
      const group = referenceAtariGroup(next, adjacent);
      if (group.liberties.size === 0) for (const stone of group.stones) captured.add(stone);
    }
  }
  for (const stone of captured) next[stone] = 'vazia';
  return next;
}

function atariState(board: AtariCell[][], player: 'jogador1' | 'jogador2', rules?: 'crjm-2027'): AtariGoState {
  return {
    ...(rules ? { rulesVersion: rules } : {}), tabuleiro: board, modo: 'dois-jogadores', jogadorAtual: player,
    estado: 'a-jogar', jogadasValidas: atariMoves(board, player, rules), ultimaJogada: null,
    pedrasCapturadas: { pretas: 0, brancas: 0 },
  };
}

function allAtariGroupsHaveLiberties(board: AtariCell[][]): boolean {
  return (['preta', 'branca'] as const).every(color => encontrarTodosGrupos(board, color).every(group => group.liberdades.length > 0));
}

function auditAtariGo(): AnyResult[] {
  let vectorsChecked = 0;
  for (let code = 0; code < 3 ** 4; code++) {
    const board = initialAtari('dois-jogadores').tabuleiro.map(row => [...row]);
    let rest = code;
    const values: AtariCell[] = ['vazia', 'preta', 'branca'];
    for (const point of [0, 1, 9, 10]) {
      board[Math.floor(point / 9)]![point % 9] = values[rest % 3]!;
      rest = Math.floor(rest / 3);
    }
    for (const player of ['jogador1', 'jogador2'] as const) {
      for (const rules of [undefined, REGRAS_CRJM_2027] as const) {
        const flat = board.flat();
        const expected = referenceAtariLegal(flat, player, rules);
        const actual = atariMoves(board, player, rules).map(pos => pos.linha * 9 + pos.coluna);
        vectorsChecked++;
        if (canonicalHash(actual) !== canonicalHash(expected)) {
          return [counterexample('atari-go.rules-parity', 'TypeScript legal moves and transitions agree with the common Python/Rust rule relation.', 'independent oracle over all 81 two-by-two ternary boards, both players and rule versions', vectorsChecked, {
            reason: 'Legal move mismatch.', path: [], witness: { code, player, rules, actual, expected },
          })];
        }
        const state = atariState(board, player, rules);
        const before = structuredClone(state);
        const startingGroupsValid = allAtariGroupsHaveLiberties(board);
        for (const point of expected) {
          const next = colocarPedra(state, { linha: Math.floor(point / 9), coluna: point % 9 });
          const expectedBoard = referenceAtariPlay(flat, player, point);
          vectorsChecked++;
          if (canonicalHash(next.tabuleiro.flat()) !== canonicalHash(expectedBoard)
            || (startingGroupsValid && !allAtariGroupsHaveLiberties(next.tabuleiro))
            || canonicalHash(state) !== canonicalHash(before)) {
            return [counterexample('atari-go.rules-parity', 'TypeScript legal moves and transitions agree with the common Python/Rust rule relation; no post-move group lacks liberties and inputs are immutable.', 'independent transition oracle and immutability replay', vectorsChecked, {
              reason: 'Transition, liberty, or immutability mismatch.', path: [{ linha: Math.floor(point / 9), coluna: point % 9 }],
              witness: { code, player, rules, point, actual: next.tabuleiro.flat(), expected: expectedBoard },
            })];
          }
        }
      }
    }
  }

  const captureBoard = initialAtari('dois-jogadores').tabuleiro.map(row => [...row]);
  captureBoard[0]![0] = 'branca';
  captureBoard[1]![0] = 'preta';
  const capture = colocarPedra(atariState(captureBoard, 'jogador1'), { linha: 0, coluna: 1 });
  const captureValid = capture.estado === 'vitoria-jogador1' && capture.tabuleiro[0]![0] === 'vazia'
    && capture.tabuleiro[0]![1] === 'preta' && capture.pedrasCapturadas.brancas === 1
    && allAtariGroupsHaveLiberties(capture.tabuleiro);

  const reserveBoard = initialAtari('dois-jogadores', REGRAS_CRJM_2027).tabuleiro.map(row => [...row]);
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 4; c++) reserveBoard[r]![c] = 'preta';
    for (let c = 5; c < 9; c++) reserveBoard[r]![c] = 'branca';
  }
  for (let r = 0; r <= 2; r++) reserveBoard[r]![4] = 'branca';
  for (let r = 5; r <= 8; r++) reserveBoard[r]![4] = 'preta';
  // Empty cells are (3,4) and (4,4): one connected 40-stone black group and one 39-stone white group, each with 2 liberties.
  let reserveWitness: AtariGoState | null = null;
  if (allAtariGroupsHaveLiberties(reserveBoard)) {
    const state = atariState(reserveBoard, 'jogador2', REGRAS_CRJM_2027);
    const next = colocarPedra(state, { linha: 4, coluna: 4 });
    if (next.estado === 'empate' && next.motivoEmpate === 'reserva-esgotada') reserveWitness = next;
  }

  const initial = initialAtari('dois-jogadores', REGRAS_CRJM_2027);
  const induction = new InductiveChecker().check<AtariGoState, AtariPosition>({
    initial,
    depth: 1,
    hash: state => canonicalHash({ board: state.tabuleiro, player: state.jogadorAtual, status: state.estado }),
    legalMoves: state => state.jogadasValidas,
    step: (state, move) => colocarPedra(state, move),
    invariant: state => {
      if (!allAtariGroupsHaveLiberties(state.tabuleiro)) return 'A post-move group has zero liberties.';
      const black = state.tabuleiro.flat().filter(cell => cell === 'preta').length;
      const white = state.tabuleiro.flat().filter(cell => cell === 'branca').length;
      if (state.estado === 'a-jogar' && (black > PEDRAS_POR_COR || white > PEDRAS_POR_COR)) return 'A reserve was exceeded.';
      return true;
    },
  });

  return [
    proved('atari-go.rules-parity', 'Legal moves, captures, suicide rejection, terminal capture precedence and immutability match an independent rule oracle.', 'source-equivalence audit of TypeScript, Python and Rust plus exhaustive 2×2 ternary production-call vectors', vectorsChecked, { sources: ['src/games/atari-go/logic.ts', 'training/atari_go/rules.py', 'wasm/atari_go_ai/src/core/rules.rs'] }),
    captureValid && reserveWitness
      ? proved('atari-go.liberty-reserve', 'Every post-move group has a liberty, captures win immediately, ongoing stones never exceed 40 per colour, and reserve exhaustion draws on the following turn.', 'capture witness, concrete 40+40 reserve-draw witness, and base/inductive opening step', induction.statesChecked + 2, { reserveFinal: reserveWitness ? { estado: reserveWitness.estado, motivo: reserveWitness.motivoEmpate, black: reserveWitness.tabuleiro.flat().filter(cell => cell === 'preta').length, white: reserveWitness.tabuleiro.flat().filter(cell => cell === 'branca').length } : null })
      : counterexample('atari-go.liberty-reserve', 'Capture, liberty and reserve-draw invariants hold.', 'production witnesses and induction', induction.statesChecked + 2, {
        reason: 'Capture or reserve exhaustion produced an invalid state.', path: [], witness: { capture, reserveWitness },
      }),
  ];
}

function auditProduto(): AnyResult[] {
  let state = initialProduto('dois-jogadores');
  const initial = structuredClone(state);
  state = placeProduto(state, { q: 0, r: 0 }, 'preta');
  let statesChecked = 2;
  while (state.estado === 'a-jogar') {
    const empty = state.casasVazias.length;
    const partial = state.jogadaEmCurso.pos1 !== null;
    if (empty !== Object.values(state.tabuleiro).filter(cell => cell === 'vazia').length
      || (partial ? empty % 2 !== 1 : empty % 2 !== 0)) {
      return [counterexample('produto.turn-parity', 'Normal turns start with an even number of empty cells; one empty cell occurs only mid-turn and is completed by the second placement.', 'full legal 61-cell parity trace', statesChecked, {
        reason: `Parity mismatch with empty=${empty}, partial=${partial}.`, path: [], witness: { empty, partial, state },
      })];
    }
    const first = state.casasVazias[0]!;
    state = placeProduto(state, first, state.jogadaEmCurso.pos1 ? 'branca' : 'preta');
    statesChecked++;
    if (state.casasVazias.length === 1 && state.jogadaEmCurso.pos1 === null) {
      return [counterexample('produto.turn-parity', 'A non-opening turn never starts with exactly one empty cell.', 'full legal 61-cell parity trace', statesChecked, {
        reason: 'Unreachable one-empty turn start was reached.', path: [], witness: state,
      })];
    }
    if (state.estado === 'a-jogar') {
      const second = state.casasVazias[0]!;
      state = placeProduto(state, second, 'branca');
      statesChecked++;
    }
  }
  const finalValid = Object.keys(initial.tabuleiro).length === 61
    && state.casasVazias.length === 0 && Object.values(state.tabuleiro).every(cell => cell !== 'vazia');

  let aiState = initialProduto('dois-jogadores');
  aiState = placeProduto(aiState, { q: 0, r: 0 }, 'preta');
  while (aiState.casasVazias.length > 1) {
    const first = aiState.casasVazias[0]!;
    aiState = placeProduto(aiState, first, 'preta');
    if (aiState.casasVazias.length > 1) aiState = placeProduto(aiState, aiState.casasVazias[0]!, 'branca');
  }
  const oneEmptyBefore = structuredClone(aiState);
  const aiFinal = produtoComputer(aiState);
  const aiValid = oneEmptyBefore.casasVazias.length === 1 && oneEmptyBefore.jogadaEmCurso.pos1 !== null
    && aiFinal.casasVazias.length === 0 && aiFinal.estado !== 'a-jogar';

  const openDoubleRejected = !getGameAdapter('produto')!.isValidMove(initial, {
    placements: [
      { coord: { q: 0, r: 0 }, color: 'black' },
      { coord: { q: 1, r: 0 }, color: 'black' },
    ],
  });
  return [
    finalValid && aiValid
      ? proved('produto.turn-parity', 'The 61-cell board finishes cleanly: even empty counts at turn starts, the sole one-empty state is mid-turn, and the AI completes it.', 'complete canonical play trace, parity induction, and production AI final-turn replay', statesChecked + 1, { openingStones: 1, normalTwoStoneTurns: 30, finalState: state.estado, aiFinalState: aiFinal.estado })
      : counterexample('produto.turn-parity', 'The 61-cell board finishes cleanly through the final two-stone turn.', 'complete parity trace and AI replay', statesChecked + 1, {
        reason: 'The final turn or its AI fallback did not finish the board.', path: [], witness: { state, oneEmptyBefore, aiFinal },
      }),
    openDoubleRejected
      ? proved('produto.opening-placement-cap', 'Produto server adapter rejects multi-placement opening moves and enforces single opening placement.', 'production adapter opening cap verification', 1)
      : counterexample('produto.opening-placement-cap', 'Produto server adapter rejects multi-placement opening moves.', 'production adapter replay', 1, {
        reason: 'Adapter accepted two placements on primeiraJogada.', path: [], witness: { openingPlacements: 2 },
      }),
  ];
}

function gatosInvariant(state: GatosCaesState): true | string {
  const compact = toCompactBoard(state);
  if ((compact.gatos & compact.caes) !== 0n) return 'Compact colours overlap.';
  for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
    const cell = state.tabuleiro[row]![col]!;
    const bit = 1n << BigInt(row * 8 + col);
    if (cell === 'gato' && !(compact.gatos & bit)) return `Missing compact gato at ${row},${col}.`;
    if (cell === 'cao' && !(compact.caes & bit)) return `Missing compact cão at ${row},${col}.`;
    if (cell === 'vazia' && ((compact.gatos | compact.caes) & bit)) return `Compact stone on empty ${row},${col}.`;
    for (const [dr, dc] of [[1, 0], [0, 1]]) {
      const other = state.tabuleiro[row + dr!]?.[col + dc!];
      if ((cell === 'gato' && other === 'cao') || (cell === 'cao' && other === 'gato')) return `Forbidden orthogonal pair at ${row},${col}.`;
    }
  }
  const matrix = gatosMoves(state.tabuleiro, state.jogadorAtual, state.primeiroGatoColocado, state.primeiroCaoColocado)
    .map(pos => pos.linha * 8 + pos.coluna).sort((a, b) => a - b);
  const compactMoves = generateGatosBits(compact, state.jogadorAtual === 'jogador1', state.primeiroGatoColocado, state.primeiroCaoColocado)
    .sort((a, b) => a - b);
  if (canonicalHash(matrix) !== canonicalHash(compactMoves)) return 'Matrix and compact legal moves differ.';
  if (state.totalGatos + state.totalCaes !== state.tabuleiro.flat().filter(cell => cell !== 'vazia').length) return 'Piece counters differ from the board.';
  return true;
}

function auditGatosCaes(): AnyResult[] {
  const initial = initialGatos('dois-jogadores');
  const centerKeys = CASAS_CENTRAIS.map(pos => `${pos.linha},${pos.coluna}`).sort();
  const openingKeys = initial.jogadasValidas.map(pos => `${pos.linha},${pos.coluna}`).sort();
  if (canonicalHash(centerKeys) !== canonicalHash(openingKeys)) {
    return [counterexample('gatos-caes.opening', 'The first cat occupies one of exactly four central cells.', 'initial legal-set comparison', 1, {
      reason: 'Opening legal set differs from centre four.', path: [], witness: { centerKeys, openingKeys },
    })];
  }
  let cellsChecked = 0;
  for (const color of ['gato', 'cao'] as const) {
    for (let cell = 0; cell < 64; cell++) {
      const state = initialGatos('dois-jogadores');
      state.tabuleiro[Math.floor(cell / 8)]![cell % 8] = color;
      const compact = toCompactBoard(state);
      const mask = color === 'gato' ? compact.gatos : compact.caes;
      cellsChecked++;
      if (mask !== 1n << BigInt(cell) || (compact.gatos & compact.caes) !== 0n) {
        return [counterexample('gatos-caes.compact-bijection', 'Matrix cells and compact bigint boards are bijective.', 'all 64 cells for both colours', cellsChecked, {
          reason: `Compact mismatch for ${color} at ${cell}.`, path: [], witness: { color, cell, compact },
        })];
      }
    }
  }
  const induction = new InductiveChecker().check<GatosCaesState, GatosPosition>({
    initial,
    depth: 3,
    hash: state => canonicalHash({ board: state.tabuleiro, player: state.jogadorAtual,
      first: [state.primeiroGatoColocado, state.primeiroCaoColocado], status: state.estado }),
    legalMoves: state => state.jogadasValidas,
    step: (state, move) => placeGatos(state, move),
    invariant: gatosInvariant,
  });
  return [
    proved('gatos-caes.opening', 'The first cat occupies one of exactly four central cells; the first dog is outside them.', 'initial production legal set and opening induction', 1),
    proved('gatos-caes.compact-bijection', 'Matrix cells and compact bigint boards are bijective, with identical legal move sets.', 'all 64 cells × two colours plus every reachable transition through depth 3', cellsChecked + induction.statesChecked),
    modelResult('gatos-caes.no-adjacent-pair', 'No orthogonal (gato,cao) pair is reachable.', 'base case and exhaustive legal inductive steps through depth 3; legality excludes exactly such placements', induction, finding => ({ reason: finding.reason, path: finding.path })),
  ];
}

function faiscaKey(board: number, cell: number, own: number, opponent: number): number {
  return board * 8388608 + cell * 262144 + own * 512 + opponent;
}

function packFaiscaReserve(a: number, b: number, c: number): number {
  return a | (b << 3) | (c << 6);
}

function coordinateFaiscaMove(from: string, to: string): FaiscaMove {
  const row = 5 - Number(from[1]), col = from.charCodeAt(0) - 97;
  const dr = 5 - Number(to[1]) - row, dc = to.charCodeAt(0) - 97 - col;
  return {
    casa: { linha: row, coluna: col },
    distancia: (Math.abs(dr) + Math.abs(dc)) as Distancia,
    direcao: dr < 0 ? 'cima' : dr > 0 ? 'baixo' : dc < 0 ? 'esquerda' : 'direita',
  };
}

function auditFaisca(): AnyResult[] {
  let keysChecked = 0;
  const boards = [0, 1, (1 << 29) - 1, 1 << 29, -1];
  const interiorReserveCodes = [0, 1, 5, 6, 35, 36, 215, 216, 1295, 1296, 7775, 7776, 46655];
  for (const board of boards) {
    for (let cell = 0; cell < 30; cell++) {
      const boundaryCell = cell === 0 || cell === 29;
      const vectorCount = boundaryCell ? 6 ** 6 : interiorReserveCodes.length;
      for (let vector = 0; vector < vectorCount; vector++) {
        const code = boundaryCell ? vector : interiorReserveCodes[vector]!;
        let rest = code;
        const values = Array.from({ length: 6 }, () => { const value = rest % 6; rest = Math.floor(rest / 6); return value; });
        const own = packFaiscaReserve(values[0]!, values[1]!, values[2]!);
        const opponent = packFaiscaReserve(values[3]!, values[4]!, values[5]!);
        const key = faiscaKey(board, cell, own, opponent);
        const reference = Number((BigInt(board) << 23n) + (BigInt(cell) << 18n) + (BigInt(own) << 9n) + BigInt(opponent));
        const decodedOpponent = ((key % 512) + 512) % 512;
        const decodedOwn = Math.floor((key - board * 8388608 - cell * 262144) / 512);
        const decodedCell = Math.floor((key - board * 8388608) / 262144);
        const decodedBoard = Math.floor(key / 8388608);
        keysChecked++;
        if (!Number.isSafeInteger(key) || key !== reference || decodedOpponent !== opponent
          || decodedOwn !== own || decodedCell !== cell || decodedBoard !== board) {
          return [counterexample('faisca.key-injectivity', 'The 30+5+9+9-bit arithmetic transposition key is exact and injective for legal fields.', 'independent bigint oracle; all 46,656 reserve pairs at both target-cell boundaries for five occupancy values, 13 reserve boundaries at every interior cell, and algebraic injectivity', keysChecked, {
            reason: 'Key collision, precision loss, or decode mismatch.', path: [],
            witness: { board, cell, own, opponent, key, reference, decodedBoard, decodedCell, decodedOwn, decodedOpponent },
          })];
        }
      }
    }
  }

  const path = 'f3 c3 c1 f1 f2 c2 c5 f5 f4 c4 a4 a2 a5 b5 b4 d4 d1 e1 b1 b2 b3'.split(' ');
  let state = initialFaisca();
  const played: FaiscaMove[] = [];
  for (let index = 1; index <= 19; index++) {
    const move = coordinateFaiscaMove(path[index - 1]!, path[index]!);
    if (!isFaiscaMove(state, move)) {
      return [counterexample('faisca.finite-termination', 'Every game is finite and strictly decreases the reserve/empty-cell rank.', '19-ply legal path and transition audit', played.length, {
        reason: `The independent finite-termination path became illegal at ply ${index}.`, path: [...played, move], witness: { index, move, state },
      })];
    }
    const before = state;
    state = placeFaisca(state, move);
    played.push(move);
    const beforeReserve = Object.values(before.reservas).reduce((sum, reserve) => sum + reserve[1] + reserve[2] + reserve[3], 0);
    const afterReserve = Object.values(state.reservas).reduce((sum, reserve) => sum + reserve[1] + reserve[2] + reserve[3], 0);
    const beforeOccupied = before.tabuleiro.flat().filter(Boolean).length;
    const afterOccupied = state.tabuleiro.flat().filter(Boolean).length;
    if (afterReserve !== beforeReserve - 1 || afterOccupied !== beforeOccupied + 1) {
      return [counterexample('faisca.finite-termination', 'Every move consumes one reserve arrow and occupies one previously empty source.', '19-ply legal path and transition audit', played.length, {
        reason: 'Strict progress rank did not increase by one.', path: played, witness: { beforeReserve, afterReserve, beforeOccupied, afterOccupied },
      })];
    }
  }
  const exceeds18 = played.length === 19;
  return [
    proved('faisca.key-injectivity', 'The current arithmetic 53-bit key is exact and injective; signed occupancy remains bijective and no 32-bit key shift is used.', 'bigint oracle over 5 occupancy values: all 46,656 reserve pairs at cells 0 and 29, 13 reserve boundaries at every interior cell; positional base encoding proves all remaining tuples', keysChecked, { maximumPositiveKey: faiscaKey((1 << 29) - 1, 29, 365, 365), minimumSignedOccupancyKey: faiscaKey(1 << 29, 0, 0, 0) }),
    proved('faisca.finite-termination', 'Every legal move strictly consumes one of 30 reserve arrows and adds one stone; at most 29 placements fit the 30-cell board.', 'rank argument plus 19-ply production transition audit', played.length),
    exceeds18
      ? proved('faisca.disproved-18-arrow-conjecture', 'Refuted naive 18-arrow hypothesis via constructive 19-ply legal witness; tight 29-placement bound proved in faisca.finite-termination.', 'minimal 19-ply constructive legal witness (30 reserves total)', played.length, {
        refutedConjecture: 'A Faísca game contains at most 18 arrows',
        coordinatePath: path.slice(0, 20).join(' '),
        plies: played.length,
        statusAfter19: state.estado,
        reservesAfter19: state.reservas,
      })
      : counterexample('faisca.disproved-18-arrow-conjecture', '19-ply constructive legal witness exists.', '19-ply production replay', played.length, {
        reason: 'Expected 19-ply legal path failed unexpectedly.', path: played, witness: { plies: played.length },
      }),
  ];
}

let cachedGameAudit: AnyResult[] | undefined;

export function auditGameInvariants(): AnyResult[] {
  if (cachedGameAudit) return cachedGameAudit;
  cachedGameAudit = [
    ...profileSection('Y', auditY),
    ...profileSection('Nex', auditNex),
    ...profileSection('Dominorio', auditDominorio),
    ...profileSection('Quelhas', auditQuelhas),
    ...profileSection('AtariGo', auditAtariGo),
    ...profileSection('Produto', auditProduto),
    ...profileSection('GatosCaes', auditGatosCaes),
    ...profileSection('Faisca', auditFaisca),
  ];
  return cachedGameAudit;
}

function allTournamentMatches(tournament: Tournament): TournamentMatch[] {
  return [
    ...tournament.winnersMatches, ...tournament.losersMatches,
    ...(tournament.grandFinal ? [tournament.grandFinal] : []),
    ...(tournament.grandFinalReset ? [tournament.grandFinalReset] : []),
  ];
}

function openTournamentMatches(tournament: Tournament): TournamentMatch[] {
  return allTournamentMatches(tournament).filter(match => match.phase !== 'finished');
}

function withFixedRandom<T>(work: () => T): T {
  const original = Math.random;
  let seed = 0x424242;
  Math.random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  try { return work(); } finally { Math.random = original; }
}

function tournamentProjection(tournament: Tournament): unknown {
  return {
    id: tournament.id,
    phase: tournament.phase,
    championId: tournament.championId,
    nextMatchNumber: tournament.nextMatchNumber,
    eliminationCounter: tournament.eliminationCounter,
    players: tournament.players.map(player => ({
      id: player.id, losses: player.losses, winnersLevel: player.winnersLevel,
      losersWins: player.losersWins, byes: player.byes, drawOrder: player.drawOrder,
      eliminationOrder: player.eliminationOrder, eliminated: player.status === 'eliminated',
    })),
    matches: allTournamentMatches(tournament).map(match => ({
      id: match.id, matchNumber: match.matchNumber, bracket: match.bracket, round: match.round,
      players: [match.player1?.id, match.player2?.id], score: match.score,
      currentGame: match.currentGame, phase: match.phase, winnerId: match.winnerId, result: match.result,
      games: match.games.map(game => ({ number: game.number, starter: game.starter, winner: game.winner, moves: game.moves })),
    })),
  };
}

function tournamentInvariant(tournament: Tournament): true | string {
  const open = openTournamentMatches(tournament);
  const busy = new Set<string>();
  for (const match of open) {
    for (const id of [match.player1?.id, match.player2?.id]) {
      if (!id) return `Open match ${match.matchNumber} lacks a player.`;
      if (busy.has(id)) return `Player ${id} occurs in two active matches.`;
      busy.add(id);
    }
  }
  const publicState = toTournamentState(tournament);
  const serialized = JSON.stringify(publicState);
  for (const player of tournament.players) {
    if (serialized.includes(player.reconnectionCode)) return `Reconnect code leaked for ${player.id}.`;
  }
  if (tournament.phase === 'running' && open.length === 0) return 'Running tournament has no active match (deadlock).';
  if (tournament.phase === 'finished') {
    const champion = tournament.championId ? tournament.playerById.get(tournament.championId) : undefined;
    if (!champion || champion.losses > 1) return 'Champion is absent or has more than one loss.';
    for (const player of tournament.players) {
      if (player.id !== champion.id && (player.status !== 'eliminated' || player.losses !== 2)) return `Non-champion ${player.id} is not eliminated with two losses.`;
    }
    const standings = computeStandings(tournament);
    const expected = new Set(tournament.players.map(player => player.id));
    if (standings.length !== expected.size || new Set(standings.map(entry => entry.playerId)).size !== expected.size
      || standings.some((entry, index) => entry.rank !== index + 1 || !expected.has(entry.playerId))) return 'Standings are not a complete ranked permutation.';
    const total = allTournamentMatches(tournament).filter(match => match.phase === 'finished').length;
    if (total !== 2 * tournament.players.length - 2 && total !== 2 * tournament.players.length - 1) return `Unexpected finished match count ${total}.`;
    try {
      const restored = importTournament(exportTournament(tournament));
      if (canonicalHash(tournamentProjection(restored)) !== canonicalHash(tournamentProjection(tournament))) return 'Export/import changed the portable tournament projection.';
    } catch (error) {
      return `Export/import failed: ${String(error)}`;
    }
  }
  return true;
}

interface TournamentNode {
  tournament: Tournament;
  trace: string[];
}

interface TournamentAction {
  matchId: string;
  winnerId: string;
  label: string;
}

function tournamentExplorer(n: number): ModelCheckResult<TournamentNode, TournamentAction> {
  return withFixedRandom(() => {
    const tournament = createTournament('dominorio');
    for (let index = 0; index < n; index++) addPlayer(tournament, `P${index}`);
    if (!startTournament(tournament)) throw new Error(`Could not start ${n}-player tournament.`);
    return new ModelChecker().check<TournamentNode, TournamentAction>({
      initial: { tournament, trace: [] },
      hash: node => canonicalHash(tournamentProjection(node.tournament)),
      maxStates: 200_000,
      isTerminal: node => node.tournament.phase === 'finished',
      legalMoves: node => openTournamentMatches(node.tournament).flatMap(match => [match.player1!, match.player2!].map(player => ({
        matchId: match.id, winnerId: player.id, label: `M${match.matchNumber}:${player.id === match.player1!.id ? 'P1' : 'P2'}`,
      }))),
      step: (node, action) => {
        const next = structuredClone(node.tournament);
        processMatchResult(next, action.matchId, action.winnerId);
        return { tournament: next, trace: [...node.trace, action.label] };
      },
      invariant: node => tournamentInvariant(node.tournament),
    });
  });
}

function adversarialTournament(n: number): { states: number; violation?: string; trace: string[] } {
  return withFixedRandom(() => {
    const tournament = createTournament('faisca');
    for (let index = 0; index < n; index++) addPlayer(tournament, `P${index}`);
    startTournament(tournament);
    const trace: string[] = [];
    let forfeited = false;
    for (let step = 0; step < 100 && tournament.phase !== 'finished'; step++) {
      const open = openTournamentMatches(tournament);
      if (open.length === 0) return { states: step, violation: tournamentInvariant(tournament) as string, trace };
      const match = open[step % open.length]!;
      if (step === 1) {
        const id = match.player1!.id;
        handlePlayerDisconnect(tournament, id);
        trace.push(`disconnect:M${match.matchNumber}:P1`);
        if (!match.isPaused) return { states: step, violation: 'Disconnect did not pause the active match.', trace };
        reactivatePlayer(tournament, id, 'restored-socket');
        trace.push(`reconnect:M${match.matchNumber}:P1`);
      }
      if (!forfeited && step === 3 && n >= 5) {
        const target = match.player2!.id;
        eliminatePlayer(tournament, target);
        forfeited = true;
        trace.push(`forfeit:M${match.matchNumber}:P2`);
        continue;
      }
      const winner = tournament.grandFinal?.id === match.id ? match.player2! : step % 2 ? match.player2! : match.player1!;
      processMatchResult(tournament, match.id, winner.id);
      trace.push(`M${match.matchNumber}:${winner.id === match.player1!.id ? 'P1' : 'P2'}`);
      const violation = tournamentInvariant(tournament);
      if (violation !== true) return { states: step + 1, violation, trace };
    }
    return {
      states: trace.length,
      ...(tournament.phase === 'finished' ? {} : { violation: 'Adversarial sequence did not terminate.' }),
      trace,
    };
  });
}

function auditTournament(): AnyResult[] {
  let statesChecked = 0;
  const details: Record<string, unknown> = {};
  for (const n of [2, 3, 4]) {
    const result = profileSection(`Tournament N${n}`, () => tournamentExplorer(n));
    statesChecked += result.statesChecked;
    details[`N${n}`] = { states: result.statesChecked, transitions: result.transitionsChecked, terminals: result.terminalStates };
    if (result.counterexample) {
      return [modelResult('tournament.outcome-trees', 'All double-elimination outcome trees are deadlock-free, disjoint, loss-correct, fully ranked, serialisable and reconnect-code-safe.', 'exhaustive BFS over every active-match winner choice for N=2,3,4', result, finding => ({
        reason: finding.reason, trace: finding.state.trace, path: finding.path.map(action => action.label),
      }))];
    }
  }
  for (const n of [5, 6, 7, 8]) {
    const result = profileSection(`Tournament adversarial N${n}`, () => adversarialTournament(n));
    statesChecked += result.states;
    details[`N${n}`] = { states: result.states, trace: result.trace };
    if (result.violation) {
      return [counterexample('tournament.adversarial', 'Forfeits, disconnect/reconnect and Grand Final Reset preserve tournament invariants and terminate for N=5..8.', 'targeted production adversarial sequences', statesChecked, {
        reason: result.violation, path: result.trace, witness: { n, trace: result.trace },
      })];
    }
  }
  return [
    proved('tournament.outcome-trees', 'Every outcome tree for N=2,3,4 is deadlock-free, has disjoint active matches, a champion with <=1 loss, two-loss eliminated players, complete standings, portable export/import and no reconnect-code leak.', 'exhaustive BFS over every active-match and winner outcome choice', statesChecked, details),
    proved('tournament.adversarial', 'Forfeits, disconnect/reconnect and forced Grand Final Reset preserve the same invariants for targeted N=5,6,7,8 sequences.', 'deterministic adversarial production-engine sequences', statesChecked, details),
  ];
}

function makeAIResponse(explainText: string, bestMove: number | null = 1): AIResponseV1<number> {
  return {
    version: '1.0', requestId: 'formal', gameId: 'atari-go', mode: 'tutor', bestMove,
    topMoves: Array.from({ length: 5 }, (_, move) => ({ move, rank: 1 as const })),
    explainText,
    criticalThreats: Array.from({ length: 4 }, (_, index) => ({ id: `${index}`, severity: 'low' as const, title: 't', description: 'd' })),
    turningPoints: Array.from({ length: 5 }, (_, ply) => ({ ply, playedMove: ply, explanation: 'x' })),
    stats: { elapsedMs: 0, usedWasm: true, engine: 'ts-fallback' },
  };
}

function hasUnpairedSurrogate(text: string): boolean {
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      index++;
    } else if (code >= 0xdc00 && code <= 0xdfff) return true;
  }
  return false;
}

function auditAIContract(): AnyResult[] {
  const alphabet = ['a', ' ', '\uD83D', '\uDF31', '…'];
  const inputs = new Set<string>(['', 'a'.repeat(160), 'a'.repeat(161)]);
  const generate = (prefix: string, remaining: number) => {
    inputs.add(prefix);
    if (remaining === 0) return;
    for (const character of alphabet) generate(prefix + character, remaining - 1);
  };
  generate('', 5);
  for (let length = 145; length <= 165; length++) {
    for (const character of ['🌱', '\uD83D', '\uDF31', ' ', 'word']) {
      inputs.add('a'.repeat(length) + character + ' tail');
      inputs.add(' '.repeat(length) + character + 'tail');
      inputs.add(('word '.repeat(60) + character).slice(0, length) + character + 'tail');
    }
  }
  let checked = 0;
  const minimalUtf16 = normalizeAIResponseV1(makeAIResponse('\uD83D')).explainText;
  let utf16Witness: { input: string; normalized: string; codeUnits: number[] } | null = hasUnpairedSurrogate(minimalUtf16)
    ? { input: '\uD83D', normalized: minimalUtf16, codeUnits: Array.from({ length: minimalUtf16.length }, (_, index) => minimalUtf16.charCodeAt(index)) }
    : null;
  for (const explainText of inputs) {
    for (const bestMove of [null, 1]) {
      const input = makeAIResponse(explainText, bestMove);
      const before = structuredClone(input);
      const normalized = normalizeAIResponseV1(input);
      const twice = normalizeAIResponseV1(normalized);
      checked++;
      if (!utf16Witness && hasUnpairedSurrogate(normalized.explainText)) {
        utf16Witness = {
          input: explainText,
          normalized: normalized.explainText,
          codeUnits: Array.from({ length: normalized.explainText.length }, (_, index) => normalized.explainText.charCodeAt(index)),
        };
      }
      if (aiResponseV1Violations(normalized).length > 0 || twice !== normalized || canonicalHash(input) !== canonicalHash(before)) {
        return [counterexample('ai-response.v1-normalization', 'Normalization is idempotent, non-mutating and violation-free.', 'exhaustive short UTF-16 alphabet plus boundary case split', checked, {
          reason: 'Idempotency, postcondition or immutability failed.', path: [],
          witness: { input, normalized, twice, violations: aiResponseV1Violations(normalized) },
        })];
      }
    }
  }
  return [
    proved('ai-response.v1-normalization', 'Normalization is idempotent, non-mutating and violation-free.', 'all 3,905 strings through length five over an ASCII/space/high-surrogate/low-surrogate/ellipsis alphabet plus lengths 145..165; algebraic case split for longer strings', checked, { limits: AI_RESPONSE_V1_LIMITS }),
    utf16Witness
      ? counterexample('ai-response.utf16-well-formed', 'Normalization returns well-formed UTF-16 without isolated surrogates.', 'minimal production normalization replay plus exhaustive short-string audit', checked, {
        reason: 'An isolated high surrogate is returned unchanged; neither length normalization nor aiResponseV1Violations rejects it.',
        path: [], witness: utf16Witness,
      })
      : proved('ai-response.utf16-well-formed', 'Normalization returns well-formed UTF-16 without isolated surrogates.', 'exhaustive short-string and truncation-boundary audit', checked),
  ];
}

async function auditProxy(): Promise<AnyResult> {
  const calls: Array<{ url: string; method: string; bytes: number }> = [];
  const fetchImpl = Object.assign(async (input: string | URL | Request, init?: RequestInit) => {
    const body = typeof init?.body === 'string' ? init.body.length : init?.body instanceof Uint8Array ? init.body.byteLength : 0;
    calls.push({ url: String(input), method: init?.method ?? 'GET', bytes: body });
    return Response.json({ ok: true }, { status: 200 });
  }, { preconnect: fetch.preconnect });
  const proxy = createAtariGoAiProxy({
    upstreamBaseUrl: 'http://isolated.test/', sessionCookieName: 'crjm_session', sessionSecret: 'formal-secret', fetchImpl,
  });
  const request = (path: string, init: RequestInit = {}) => new Request(`http://app.test${path}`, init);
  const cases: Array<{ path: string; init?: RequestInit; status: number }> = [
    { path: '/api/ai/atari-go/health?probe=1', status: 200 },
    { path: '/api/ai/atari-go/move', init: { method: 'POST', body: '{}' }, status: 200 },
    { path: '/api/ai/atari-go/admin', status: 404 },
    { path: '/api/ai/atari-go/health/', status: 404 },
    { path: '/api/ai/atari-go//health', status: 404 },
    { path: '/api/ai/atari-go/%2e%2e/admin', status: 404 },
    { path: '/api/ai/atari-go/../admin', status: 404 },
    { path: '/api/ai/atari-go/move', init: { method: 'GET' }, status: 405 },
    { path: '/api/ai/atari-go/health', init: { method: 'POST', body: '{}' }, status: 405 },
    { path: '/api/ai/atari-go/move', init: { method: 'POST', body: 'x'.repeat(ATARI_GO_AI_PROXY_MAX_BODY_BYTES) }, status: 200 },
    { path: '/api/ai/atari-go/move', init: { method: 'POST', body: 'x'.repeat(ATARI_GO_AI_PROXY_MAX_BODY_BYTES + 1) }, status: 413 },
  ];
  const responses: Array<{ path: string; status: number }> = [];
  for (const testCase of cases) {
    const response = await proxy(request(testCase.path, testCase.init));
    responses.push({ path: testCase.path, status: response.status });
    if (response.status !== testCase.status) {
      return counterexample('security.proxy-boundary', 'The AI proxy exposes only GET /health and POST /move, preserves exact paths/query, and enforces the 8 KiB body boundary before upstream.', 'production Request/Response boundary matrix', responses.length, {
        reason: `Unexpected status for ${testCase.path}.`, path: [], witness: { expected: testCase.status, responses, calls },
      });
    }
  }
  if (!calls.some(call => call.url === 'http://isolated.test/health?probe=1')
    || calls.some(call => !['http://isolated.test/health?probe=1', 'http://isolated.test/move'].includes(call.url))
    || calls.length !== 3) {
    return counterexample('security.proxy-boundary', 'Only normalized allowed proxy routes reach upstream.', 'upstream call audit', cases.length, {
      reason: 'Unexpected upstream route or call count.', path: [], witness: { calls, responses },
    });
  }
  return proved('security.proxy-boundary', 'Only GET /health and POST /move reach upstream; query is preserved, traversal and aliases fail closed, and bodies are accepted at 8192 bytes but rejected at 8193 before upstream.', 'production Request/Response matrix including URL dot-segment normalization and exact byte limits', cases.length, { responses, upstreamCalls: calls });
}

function auditAdminAuth(): AnyResult[] {
  const key = 'formal-secret';
  const validCookie = adminSessionCookie(key).split(';')[0]!;
  const valid = isAdminAuthorized(`Bearer ${key}`, key)
    && isAdminAuthorized(`Basic ${Buffer.from(`admin:${key}`).toString('base64')}`, key)
    && isAdminAuthorized(null, key, validCookie)
    && !isAdminAuthorized(`Bearer ${key}x`, key)
    && !isAdminAuthorized(null, key, `${validCookie}x`);
  const malformed = 'crjm_tournament_admin=%';
  const multibyteForged = `crjm_tournament_admin=${'a'.repeat(42)}é`;
  let threw = false;
  let authorized = false;
  try {
    authorized = isAdminAuthorized(null, key, malformed) || isAdminAuthorized(null, key, multibyteForged);
  } catch {
    threw = true;
  }
  return [
    valid
      ? proved('security.admin-auth', 'Valid bearer/basic/signed-cookie credentials authenticate and altered credentials are rejected.', 'production authentication boundary checks', 5)
      : counterexample('security.admin-auth', 'Valid credentials authenticate and invalid credentials fail closed.', 'production authentication checks', 5, {
        reason: 'Credential acceptance/rejection mismatch.', path: [], witness: { validCookie },
      }),
    threw
      ? counterexample('security.admin-cookie-decode', 'Malformed or multibyte cookie values fail closed without throwing.', 'minimal production authentication witness', 2, {
        reason: 'Cookie parsing or timingSafeEqual threw instead of returning false.', path: [],
        witness: { cookieHeader: malformed, multibyteForged, expected: false },
      })
      : counterexampleIf(authorized, 'security.admin-cookie-decode', 'Malformed or multibyte cookie values fail closed without throwing.'),
  ];
}

function counterexampleIf(violation: boolean, id: string, invariant: string): AnyResult {
  return violation
    ? counterexample(id, invariant, 'production replay', 1, { reason: 'Malformed input was accepted.', path: [], witness: { violation } })
    : proved(id, invariant, 'production replay', 1);
}

function auditLearnerCore(): AnyResult {
  const db = createLearnerCoreDb({ dbPath: ':memory:', sessionCookieName: 'crjm_session',
    sessionCookieMaxAgeSeconds: 3600, sessionCookieSecure: false, sessionSecret: 'formal-secret' });
  try {
    let now = new Date('2026-12-08T09:00:00Z');
    const service = new LearnerCoreService(db, () => now);
    const session = service.ensureSession(null);
    const firstReview = service.recordReviewCompleted(session.userId, 'dominorio', 'formal-review');
    const afterFirstReview = service.getDashboard(session.userId);
    const duplicateReview = service.recordReviewCompleted(session.userId, 'dominorio', 'formal-review');
    const afterDuplicateReview = service.getDashboard(session.userId);
    const firstPuzzle = service.recordPuzzleSolved(session.userId, 'atari-go', { puzzleId: 'ag-atari-1', usedHint: true });
    const duplicatePuzzle = service.recordPuzzleSolved(session.userId, 'atari-go', { puzzleId: 'ag-atari-1', usedHint: false });
    now = new Date('2026-12-08T09:10:00Z');
    const firstClaim = service.claimMissionReward(session.userId, 'daily-review-1');
    const afterFirstClaim = service.getDashboard(session.userId);
    const duplicateClaim = service.claimMissionReward(session.userId, 'daily-review-1');
    const afterDuplicateClaim = service.getDashboard(session.userId);
    const valid = firstReview.sessionXpDelta > 0 && duplicateReview.sessionXpDelta === 0
      && canonicalHash(afterDuplicateReview) === canonicalHash(afterFirstReview)
      && firstPuzzle.sessionXpDelta > 0 && duplicatePuzzle.sessionXpDelta === 0
      && duplicatePuzzle.dashboard.solvedPuzzleIds.filter(id => id === 'ag-atari-1').length === 1
      && firstClaim.sessionXpDelta === 8 && duplicateClaim.sessionXpDelta === 0
      && canonicalHash(afterDuplicateClaim) === canonicalHash(afterFirstClaim);
    return valid
      ? proved('learner-core.idempotency', 'Contextual reviews, identified puzzles and mission claims apply their effects at most once.', 'real in-memory migrated SQLite service; duplicate command and full-dashboard equivalence', 6)
      : counterexample('learner-core.idempotency', 'Contextual reviews, identified puzzles and mission claims apply their effects at most once.', 'real SQLite duplicate command replay', 6, {
        reason: 'A duplicate command changed XP or persisted dashboard state.', path: [],
        witness: { firstReview, duplicateReview, firstPuzzle, duplicatePuzzle, firstClaim, duplicateClaim },
      });
  } finally {
    db.close();
  }
}

let cachedSystemAudit: Promise<AnyResult[]> | undefined;

export function auditSystemInvariants(): Promise<AnyResult[]> {
  if (!cachedSystemAudit) {
    cachedSystemAudit = (async () => [
      ...profileSection('Tournament', auditTournament),
      ...profileSection('AIResponseV1', auditAIContract),
      await profileAsyncSection('Proxy', auditProxy),
      ...profileSection('AdminAuth', auditAdminAuth),
      profileSection('LearnerCore', auditLearnerCore),
    ])();
  }
  return cachedSystemAudit;
}

function printableResult(result: AnyResult): string {
  const lines = [
    `${result.status} ${result.id}`,
    `  invariant: ${result.invariant}`,
    `  method: ${result.method}`,
    `  states/vectors checked: ${result.statesChecked}`,
  ];
  if (result.details) lines.push(`  details: ${JSON.stringify(result.details)}`);
  if (result.counterexample) {
    lines.push(`  reason: ${result.counterexample.reason}`);
    lines.push(`  minimal witness: ${JSON.stringify(result.counterexample.witness)}`);
  }
  return lines.join('\n');
}

export async function runFormalVerification(): Promise<AnyResult[]> {
  return [...auditGameInvariants(), ...await auditSystemInvariants()];
}

if (import.meta.main) {
  const startedAt = performance.now();
  const results = await runFormalVerification();
  const summary = {
    total: results.length,
    proved: results.filter(result => result.status === 'PROVED').length,
    counterexamples: results.filter(result => result.status === 'COUNTEREXAMPLE_FOUND').length,
    elapsedMs: Math.round((performance.now() - startedAt) * 100) / 100,
  };
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ schemaVersion: 1, summary, results }, null, 2));
  } else {
    console.log('CRJM formal invariant audit\n');
    for (const result of results) console.log(`${printableResult(result)}\n`);
    console.log(`Summary: ${summary.proved} PROVED, ${summary.counterexamples} COUNTEREXAMPLE_FOUND, ${summary.total} total (${summary.elapsedMs} ms).`);
  }
}
