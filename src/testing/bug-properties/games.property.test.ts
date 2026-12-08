import { describe, expect, test } from 'bun:test';
import {
  arb,
  assertProperty,
  assertPropertyAsync,
  checkProperty,
  domain,
  PropertyFailureError,
  withSeededMathRandom,
} from '../property';

import {
  AI_RESPONSE_V1_LIMITS,
  aiResponseV1Violations,
  normalizeAIResponseV1,
} from '../../ai-core/v1-contract';
import { buildTutorContextItems } from '../../ai-core/tutor-context';
import type { AIResponseV1, DifficultyLevel } from '../../ai-core/types';

// Atari Go
import {
  calcularJogadasValidas as calcularAtariGo,
  colocarPedra as colocarAtariGo,
  contarPedras as contarPedrasAtariGo,
  criarEstadoInicial as criarAtariGo,
  criarTabuleiroInicial as criarTabuleiroAtariGo,
  encontrarGrupo as encontrarGrupoAtariGo,
  encontrarGruposEmAtari,
  verificarCapturas as verificarCapturasAtariGo,
} from '../../games/atari-go/logic';
import { REGRAS_CRJM_2027, type AtariGoState, type Celula as AtariGoCelula, type Posicao as AtariGoPosicao } from '../../games/atari-go/types';
import { chooseFallbackMoveIndex } from '../../games/atari-go/ai/fallback-engine';
import { AtariGoV1Adapter, type AtariGoV1Client } from '../../games/atari-go/ai/v1-adapter';

// Dominório
import {
  calcularJogadasValidas as calcularDominorio,
  colocarDomino,
  criarEstadoInicial as criarDominorio,
  getDominoPreview,
  isJogadaValida as isDominorioValida,
} from '../../games/dominorio/logic';
import {
  anchorToDomino,
  applyMove as bitboardApplyMove,
  boardToBitboard,
  countMoves as bitboardCountMoves,
  generateMoves as bitboardGenerateMoves,
  isGameOver as bitboardIsGameOver,
  playerToSide,
} from '../../games/dominorio/ai/bitboard';

// Gatos & Cães
import {
  CASAS_CENTRAIS,
  colocarPeca as colocarGatosCaes,
  criarEstadoInicial as criarGatosCaes,
  isJogadaValida as isGatosCaesValida,
} from '../../games/gatos-caes/logic';
import { computeBestMove as computeGatosCaes, toCompactBoard } from '../../games/gatos-caes/ai/engine';

// Quelhas
import {
  calcularJogadasValidas as calcularQuelhas,
  calcularMetricasCompletas,
  colocarSegmento,
  criarEstadoInicial as criarQuelhas,
  criarSegmentoEntrePosicoes,
  criarTabuleiroInicial as criarTabuleiroQuelhas,
  getOrientacaoJogador,
  isSegmentoValido,
  recusarTroca,
  trocarOrientacoes,
} from '../../games/quelhas/logic';
import { __internal as quelhasEngineInternal, searchBestMove as searchQuelhasMove } from '../../games/quelhas/ai/engine';
import type { Celula as QuelhasCelula, Segmento } from '../../games/quelhas/types';

// Nex
import {
  criarEstadoInicial as criarNex,
  criarTabuleiroInicial as criarTabuleiroNex,
  executarColocacao as executarNexColocacao,
  executarSwap as executarNexSwap,
  getCorJogador as getNexCor,
  getVizinhos as getNexVizinhos,
  podeSubstituir as podeNexSubstituir,
  recusarSwap as recusarNexSwap,
  resolverFinalRaro,
  verificarVitoria as verificarVitoriaNex,
} from '../../games/nex/logic';
import { LADO_TABULEIRO as NEX_LADO, type Celula as NexCelula, type NexState, type Posicao as NexPosicao } from '../../games/nex/types';

// Produto
import {
  calcularPontuacao as calcularPontuacaoProduto,
  cancelarJogadaEmCurso,
  colocarPeca as colocarProduto,
  criarEstadoInicial as criarProduto,
  encontrarGrupos as encontrarGruposProduto,
  getCasasVazias as getProdutoVazias,
} from '../../games/produto/logic';
import { gerarPosicoesValidas as gerarPosicoesProduto, posToKey as produtoPosToKey } from '../../games/produto/types';
import { chooseFallbackMoveFromState as chooseProdutoFallback, packMove as packProdutoMove } from '../../games/produto/ai/fallback-engine';

// Faísca
import {
  colocarPeca as colocarFaisca,
  criarEstadoInicial as criarFaisca,
  getDestino as getFaiscaDestino,
  getJogadasValidas as getFaiscaMoves,
  isJogadaValida as isFaiscaValida,
} from '../../games/faisca/logic';
import { computeFaisca } from '../../games/faisca/ai/engine';

// Y
import {
  aplicarJogada as aplicarY,
  criarEstadoInicial as criarY,
  getGrupo as getYGrupo,
  getJogadasValidas as getYMoves,
  trocarCores as trocarCoresY,
} from '../../games/y/logic';
import { NOS as Y_NOS } from '../../games/y/board';
import { computeY } from '../../games/y/ai/engine';

// ============================================================================
// Property Engine Self-Verification
// ============================================================================

describe('property engine (src/testing/property.ts)', () => {
  test('is deterministic by seed and shrinks failing arrays to minimal counterexample', () => {
    const arbArr = arb.array(arb.int(0, 50), { minLength: 1, maxLength: 20 });
    const r1 = checkProperty('shrink-demo', arbArr, (arr) => !arr.some((x) => x >= 10), {
      runs: 100,
      seed: 424242,
    });
    const r2 = checkProperty('shrink-demo', arbArr, (arr) => !arr.some((x) => x >= 10), {
      runs: 100,
      seed: 424242,
    });

    expect(r1.ok).toBe(false);
    expect(r2.ok).toBe(false);
    expect(r1.seed).toBe(424242);
    expect(r1.iterations).toBe(r2.iterations);
    expect(r1.shrunkInput).toEqual([10]);
    expect(r2.shrunkInput).toEqual([10]);

    expect(() =>
      assertProperty('always-fail', arb.int(5, 100), () => false, { runs: 10, seed: 7 }),
    ).toThrow(PropertyFailureError);
  });
});

// ============================================================================
// Gatos & Cães (commits 425694ff, cd6834a2, 5f3473d8, 921bc881, 221f4553)
// ============================================================================

describe('Gatos & Cães historical bug properties', () => {
  test('425694ff/221f4553: opening rules, orthogonal separation, counts, and normal-play win hold for all playouts', () => {
    assertProperty(
      'gatos-caes-rules-invariants',
      domain.gamePlayScript('gatos-caes', { minPlies: 2, maxPlies: 64 }),
      ({ moveChoices }) => {
        let state = criarGatosCaes('dois-jogadores');

        // Opening cats MUST be restricted to the 4 central squares
        expect(state.jogadasValidas.length).toBe(CASAS_CENTRAIS.length);
        for (const move of state.jogadasValidas) {
          expect(CASAS_CENTRAIS.some((c) => c.linha === move.linha && c.coluna === move.coluna)).toBe(true);
        }

        for (let ply = 0; ply < moveChoices.length && state.estado === 'a-jogar'; ply++) {
          const legal = state.jogadasValidas;
          expect(legal.length).toBeGreaterThan(0);

          if (ply === 1) {
            // First Dog MUST be outside CASAS_CENTRAIS
            for (const move of legal) {
              expect(CASAS_CENTRAIS.some((c) => c.linha === move.linha && c.coluna === move.coluna)).toBe(false);
            }
          }

          const mover = state.jogadorAtual;
          const move = legal[moveChoices[ply]! % legal.length]!;
          const next = colocarGatosCaes(state, move);

          // Illegal re-placement on occupied cell is rejected without mutation
          expect(colocarGatosCaes(next, move)).toBe(next);

          // Count & orthogonal separation invariants
          let cats = 0;
          let dogs = 0;
          for (let r = 0; r < 8; r++) {
            for (let c = 0; c < 8; c++) {
              const cell = next.tabuleiro[r]![c]!;
              if (cell === 'gato') cats++;
              if (cell === 'cao') dogs++;
              if (cell === 'gato' || cell === 'cao') {
                const opp = cell === 'gato' ? 'cao' : 'gato';
                for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
                  const nr = r + dr;
                  const nc = c + dc;
                  if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
                    expect(next.tabuleiro[nr]![nc]).not.toBe(opp);
                  }
                }
              }
            }
          }
          expect(next.totalGatos).toBe(cats);
          expect(next.totalCaes).toBe(dogs);

          // Normal play: if next player has 0 legal moves, `mover` wins immediately
          if (next.jogadasValidas.length === 0) {
            expect(next.estado).toBe(mover === 'jogador1' ? 'vitoria-jogador1' : 'vitoria-jogador2');
          } else {
            expect(next.estado).toBe('a-jogar');
          }

          state = next;
        }
      },
      { runs: 45 },
    );
  });

  test('5f3473d8/921bc881: Gatos & Cães AI engine returns legal moves across all difficulties and bitboard matches logic', () => {
    assertProperty(
      'gatos-caes-ai-legality',
      arb.record({
        script: domain.gamePlayScript('gatos-caes', { minPlies: 0, maxPlies: 18 }),
        difficulty: arb.int(1, 5),
        seed: arb.int(1, 100_000),
      }),
      ({ script, difficulty, seed }) => {
        let state = criarGatosCaes('vs-computador');
        for (const choice of script.moveChoices) {
          if (state.estado !== 'a-jogar' || state.jogadasValidas.length === 0) break;
          state = colocarGatosCaes(state, state.jogadasValidas[choice % state.jogadasValidas.length]!);
        }

        const compact = toCompactBoard(state);
        expect(compact.primeiroGatoColocado).toBe(state.primeiroGatoColocado);
        expect(compact.primeiroCaoColocado).toBe(state.primeiroCaoColocado);

        const result = withSeededMathRandom(seed, () =>
          computeGatosCaes(state, difficulty, { maxDepth: 2, timeLimit: 12 }),
        );
        if (state.estado !== 'a-jogar' || state.jogadasValidas.length === 0) {
          expect(result.move).toBeNull();
        } else {
          expect(result.move).not.toBeNull();
          expect(isGatosCaesValida(state, result.move!)).toBe(true);
        }
      },
      { runs: 25 },
    );
  });
});

// ============================================================================
// Dominório (commits 425694ff, e7f2a597, 4604e007, 921bc881, bcfdfaed)
// ============================================================================

describe('Dominório historical bug properties', () => {
  test('425694ff/e7f2a597/bcfdfaed: normal-play rules, orientation enforcement, and bitboard parity hold everywhere', () => {
    assertProperty(
      'dominorio-bitboard-and-rules-parity',
      domain.gamePlayScript('dominorio', { minPlies: 1, maxPlies: 32 }),
      ({ moveChoices }) => {
        let state = criarDominorio('dois-jogadores');

        for (let ply = 0; ply < moveChoices.length && state.estado === 'a-jogar'; ply++) {
          const legal = state.jogadasValidas;
          const side = playerToSide(state.jogadorAtual);
          const [low, high] = boardToBitboard(state.tabuleiro);
          const bbMoves = bitboardGenerateMoves(low, high, side);

          // Exact bitboard oracle parity with logic.ts
          expect(bbMoves.length).toBe(legal.length);
          expect(bitboardCountMoves(low, high, side)).toBe(legal.length);
          expect(bitboardIsGameOver(low, high, side)).toBe(legal.length === 0);

          const bbDominoKeys = new Set(
            bbMoves.map((anchor) => {
              const d = anchorToDomino(anchor, side);
              return `${d.pos1.linha},${d.pos1.coluna}-${d.pos2.linha},${d.pos2.coluna}-${d.orientacao}`;
            }),
          );
          for (const d of legal) {
            const key = `${d.pos1.linha},${d.pos1.coluna}-${d.pos2.linha},${d.pos2.coluna}-${d.orientacao}`;
            expect(bbDominoKeys.has(key)).toBe(true);
            // Preview for pos1 must always yield a legal move
            const preview = getDominoPreview(state, d.pos1);
            expect(preview).not.toBeNull();
            expect(isDominorioValida(state, preview!)).toBe(true);
          }

          // Wrong-orientation move must be rejected
          const chosenAnchor = bbMoves[moveChoices[ply]! % bbMoves.length]!;
          const chosenDomino = anchorToDomino(chosenAnchor, side);
          const wrongOrientation = {
            ...chosenDomino,
            orientacao: chosenDomino.orientacao === 'vertical' ? ('horizontal' as const) : ('vertical' as const),
          };
          if (!isDominorioValida(state, wrongOrientation)) {
            expect(colocarDomino(state, wrongOrientation)).toBe(state);
          }

          const mover = state.jogadorAtual;
          const next = colocarDomino(state, chosenDomino);
          const [nextLow, nextHigh] = bitboardApplyMove(low, high, chosenAnchor, side);
          const [actualLow, actualHigh] = boardToBitboard(next.tabuleiro);
          expect(actualLow).toBe(nextLow);
          expect(actualHigh).toBe(nextHigh);

          // Normal play: if opponent has 0 moves, mover wins
          if (next.jogadasValidas.length === 0) {
            expect(next.estado).toBe(mover === 'jogador1' ? 'vitoria-jogador1' : 'vitoria-jogador2');
          } else {
            expect(next.estado).toBe('a-jogar');
            expect(next.jogadasValidas.length).toBe(calcularDominorio(next.tabuleiro, next.jogadorAtual).length);
          }

          state = next;
        }
      },
      { runs: 45 },
    );
  });

  test('4604e007: opening-book tutor context always labels opening-book guidance regardless of engine', () => {
    assertProperty(
      'dominorio-opening-book-context-label',
      arb.record({
        engine: arb.oneOf(['ts-fallback', 'rust-wasm', 'exact-endgame'] as const),
        usedWasm: arb.bool(),
        confidence: arb.float(0, 1),
        extraTag: arb.string({ minLength: 0, maxLength: 12 }),
      }),
      ({ engine, usedWasm, confidence, extraTag }) => {
        const response: AIResponseV1<unknown, unknown> = {
          version: '1.0',
          requestId: 'req-book',
          gameId: 'dominorio',
          mode: 'tutor',
          bestMove: { pos1: { linha: 3, coluna: 3 }, pos2: { linha: 4, coluna: 3 }, orientacao: 'vertical' },
          topMoves: [],
          explainText: 'Abertura recomendada',
          explainTags: extraTag ? [extraTag, 'opening-book'] : ['opening-book'],
          confidence,
          stats: { elapsedMs: 1, usedWasm, engine },
        };
        const items = buildTutorContextItems(response);
        expect(items[0]?.label).toBe('Livro de abertura');
        expect(items.some((i) => i.label === 'Fallback TS')).toBe(false);
      },
      { runs: 40 },
    );
  });
});

// ============================================================================
// Quelhas (commits 425694ff, b1101251, 0a731710, 0b15d810, 49c45cbe, e6d385d2)
// ============================================================================

describe('Quelhas historical bug properties', () => {
  test('425694ff/b1101251/ec51227c: misère win condition, swap turn consumption, and metrics partition hold everywhere', () => {
    assertProperty(
      'quelhas-misere-and-swap-invariants',
      domain.gamePlayScript('quelhas', { minPlies: 2, maxPlies: 26 }),
      ({ moveChoices, acceptSwap }) => {
        let state = criarQuelhas('dois-jogadores');
        expect(state.trocaDisponivel).toBe(false);
        expect(state.orientacaoJogador1).toBe('vertical');
        expect(state.orientacaoJogador2).toBe('horizontal');

        for (let ply = 0; ply < moveChoices.length && state.estado === 'a-jogar'; ply++) {
          // Verify swap availability window
          if (ply === 1 && !state.trocaEfetuada) {
            expect(state.trocaDisponivel).toBe(true);
            if (acceptSwap) {
              const beforeJ1 = state.orientacaoJogador1;
              const beforeJ2 = state.orientacaoJogador2;
              const swapped = trocarOrientacoes(state);
              // Swap MUST swap orientations, consume turn (back to jogador1), and disable trocaDisponivel
              expect(swapped.orientacaoJogador1).toBe(beforeJ2);
              expect(swapped.orientacaoJogador2).toBe(beforeJ1);
              expect(swapped.jogadorAtual).toBe('jogador1');
              expect(swapped.trocaDisponivel).toBe(false);
              expect(swapped.trocaEfetuada).toBe(true);
              expect(swapped.jogadasValidas.length).toBe(
                calcularQuelhas(swapped.tabuleiro, getOrientacaoJogador(swapped, swapped.jogadorAtual)).length,
              );
              // Re-attempting swap is a no-op
              expect(trocarOrientacoes(swapped)).toBe(swapped);
              state = swapped;
              continue;
            } else {
              const declined = recusarTroca(state);
              expect(declined.trocaDisponivel).toBe(false);
              expect(declined.jogadorAtual).toBe('jogador2');
              state = declined;
            }
          }

          const legal = state.jogadasValidas;
          expect(legal.length).toBeGreaterThan(0);
          const mover = state.jogadorAtual;
          const move = legal[moveChoices[ply]! % legal.length]!;
          expect(move.comprimento).toBeGreaterThanOrEqual(2);
          expect(move.orientacao).toBe(getOrientacaoJogador(state, mover));

          // criarSegmentoEntrePosicoes must be order-independent for legal move endpoints
          const end =
            move.orientacao === 'vertical'
              ? { linha: move.inicio.linha + move.comprimento - 1, coluna: move.inicio.coluna }
              : { linha: move.inicio.linha, coluna: move.inicio.coluna + move.comprimento - 1 };
          const forward = criarSegmentoEntrePosicoes(state, move.inicio, end);
          const reverse = criarSegmentoEntrePosicoes(state, end, move.inicio);
          expect(forward).toEqual(move);
          expect(reverse).toEqual(move);
          // Single-cell selection is always rejected
          expect(criarSegmentoEntrePosicoes(state, move.inicio, move.inicio)).toBeNull();

          const next = colocarSegmento(state, move);
          // Metrics partition invariant on every reachable board
          const metrics = calcularMetricasCompletas(next.tabuleiro);
          for (const side of [metrics.vertical, metrics.horizontal]) {
            expect(side.min).toBe(side.minExclusivo + side.minPartilhado);
            expect(side.max).toBe(side.maxExclusivo + side.maxPartilhado);
            expect(side.min).toBeLessThanOrEqual(side.max);
          }

          // MISÈRE: if next player has 0 moves, NEXT player WINS (last mover LOSES!)
          if (next.jogadasValidas.length === 0) {
            expect(next.estado).toBe(
              next.jogadorAtual === 'jogador1' ? 'vitoria-jogador1' : 'vitoria-jogador2',
            );
          } else {
            expect(next.estado).toBe('a-jogar');
          }

          state = next;
        }
      },
      { runs: 40 },
    );
  });

  test('0a731710/49c45cbe: Quelhas AI avoids immediate misère self-loss and respects 0-flexibility endgame parity', () => {
    // 1. Disjoint length-2 exclusive runs (zero flexibility): even total moves = winning (+), odd = losing (-)
    assertProperty(
      'quelhas-misere-parity-zero-flexibility',
      arb.record({
        vertCount: arb.int(1, 4),
        horizCount: arb.int(1, 4),
        side: arb.oneOf([0, 1] as const),
      }),
      ({ vertCount, horizCount, side }) => {
        // Fill entire 10x10 board, then carve isolated 2-cell vertical runs on rows 0..1 and horizontal runs on rows 4,6,8
        const board: QuelhasCelula[][] = Array.from({ length: 10 }, () =>
          Array.from({ length: 10 }, () => 'ocupada' as QuelhasCelula),
        );
        // Vertical 2-cell runs at columns 0, 2, 4, 6 (rows 0-1) — isolated, zero horizontal overlap
        for (let i = 0; i < vertCount; i++) {
          const col = i * 2;
          board[0]![col] = 'vazia';
          board[1]![col] = 'vazia';
        }
        // Horizontal 2-cell runs at rows 4, 6, 8, and row 4 col 4-5 — isolated, zero vertical overlap
        const hCoords: Array<[number, number]> = [
          [4, 0],
          [6, 0],
          [8, 0],
          [4, 4],
        ];
        for (let i = 0; i < horizCount; i++) {
          const [r, c] = hCoords[i]!;
          board[r]![c] = 'vazia';
          board[r]![c + 1] = 'vazia';
        }

        const occ = quelhasEngineInternal.boardToOcc(board);
        const evalScore = quelhasEngineInternal.evaluateMisere(occ, side);
        const myMoves = side === 0 ? vertCount : horizCount;
        const oppMoves = side === 0 ? horizCount : vertCount;

        // With isolated disjoint 2-cell runs:
        // - If myMoves < oppMoves: I run out first -> I WIN (misère) -> positive score
        // - If myMoves > oppMoves: opponent runs out first -> I LOSE -> negative score
        // - If myMoves === oppMoves: I play first, opponent plays last -> I WIN (opponent makes last move!)
        // Wait: trace 1 vs 1: Me plays (0 vs 1), Opp plays (0 vs 0) -> Me has 0 moves -> Me WINS!
        // Let's verify via actual exact move search!
        const res = searchQuelhasMove(board, side === 0 ? 'vertical' : 'horizontal', {
          timeBudgetMs: 25,
          maxDepth: 10,
          topN: 0,
          scoreDelta: 0,
        });
        expect(res.bestMove).not.toBeNull();
        // Verify bestMove is legal
        const legal = calcularQuelhas(board, side === 0 ? 'vertical' : 'horizontal');
        expect(
          legal.some(
            (s) =>
              s.inicio.linha === res.bestMove!.inicio.linha &&
              s.inicio.coluna === res.bestMove!.inicio.coluna &&
              s.comprimento === res.bestMove!.comprimento &&
              s.orientacao === res.bestMove!.orientacao,
          ),
        ).toBe(true);

        // In exact disjoint 2-cell misère game: side to move wins iff myMoves <= oppMoves
        if (myMoves < oppMoves) {
          expect(res.score).toBeGreaterThan(0);
          expect(evalScore).toBeGreaterThan(0);
        } else if (myMoves > oppMoves) {
          expect(res.score).toBeLessThan(0);
          expect(evalScore).toBeLessThan(0);
        } else {
          // Equal disjoint moves: side to move plays first, opponent plays last and loses!
          expect(res.score).toBeGreaterThan(0);
        }
      },
      { runs: 32 },
    );

    // 2. AI never picks an immediate self-loss (leaving opponent with 0 moves) when a non-losing move exists
    assertProperty(
      'quelhas-ai-avoids-immediate-self-loss',
      arb.record({
        extraRow: arb.int(4, 8),
        extraCol: arb.int(0, 7),
      }),
      ({ extraRow, extraCol }) => {
        const board = criarTabuleiroQuelhas();
        for (let r = 0; r < 10; r++) {
          for (let c = 0; c < 10; c++) board[r]![c] = 'ocupada';
        }
        // Create an L-shaped shared pocket where vertical (0,0)-(1,0) destroys horizontal's ONLY move (0,0)-(0,1)
        board[0]![0] = 'vazia';
        board[1]![0] = 'vazia';
        board[0]![1] = 'vazia';
        // Plus a safe vertical move elsewhere that leaves (0,0)-(0,1) open for horizontal
        board[extraRow]![extraCol] = 'vazia';
        board[extraRow + 1]![extraCol] = 'vazia';

        const res = searchQuelhasMove(board, 'vertical', {
          timeBudgetMs: 25,
          maxDepth: 4,
          topN: 0,
          scoreDelta: 0,
        });
        expect(res.bestMove).not.toBeNull();
        // Playing (0,0) vertical leaves horizontal with 0 moves -> immediate misère loss!
        const nextBoard = board.map((row) => [...row]);
        for (let i = 0; i < res.bestMove!.comprimento; i++) {
          nextBoard[res.bestMove!.inicio.linha + i]![res.bestMove!.inicio.coluna] = 'ocupada';
        }
        expect(calcularQuelhas(nextBoard, 'horizontal').length).toBeGreaterThan(0);
      },
      { runs: 25 },
    );
  });
});

// ============================================================================
// Nex (commits cafe1615, 6d65257c, e5ff78ca, 5f3473d8, 44ec5625, 921bc881)
// ============================================================================

describe('Nex historical bug properties', () => {
  test('cafe1615/6d65257c: axial 6-neighbor symmetry, diagonal path wins, and non-inverted Black/White margins', () => {
    assertProperty(
      'nex-axial-neighbors-symmetric',
      arb.record({
        x: arb.int(0, NEX_LADO - 1),
        y: arb.int(0, NEX_LADO - 1),
      }),
      ({ x, y }) => {
        const pos: NexPosicao = { x, y };
        const neighbors = getNexVizinhos(pos);
        // Interior cells always have exactly 6 axial neighbors including (+1,-1) and (-1,+1)
        if (x > 0 && x < NEX_LADO - 1 && y > 0 && y < NEX_LADO - 1) {
          expect(neighbors.length).toBe(6);
          expect(neighbors.some((n) => n.x === x + 1 && n.y === y - 1)).toBe(true);
          expect(neighbors.some((n) => n.x === x - 1 && n.y === y + 1)).toBe(true);
        }
        // Symmetry: every neighbor points back to pos
        for (const n of neighbors) {
          expect(getNexVizinhos(n).some((back) => back.x === x && back.y === y)).toBe(true);
        }
      },
      { runs: 60 },
    );

    assertProperty(
      'nex-win-margins-and-diagonal-paths',
      arb.record({
        col: arb.int(0, NEX_LADO - 1),
        row: arb.int(0, NEX_LADO - 1),
        zigShift: arb.int(0, NEX_LADO - 2),
      }),
      ({ col, row, zigShift }) => {
        // Black connects NW (y=0) to SE (y=10), NOT x=0..10
        const blackWin = criarTabuleiroNex();
        for (let y = 0; y < NEX_LADO; y++) blackWin[col]![y] = 'preta';
        expect(verificarVitoriaNex(blackWin, 'preta')).toBe(true);
        expect(verificarVitoriaNex(blackWin, 'branca')).toBe(false);

        const blackWrongAxis = criarTabuleiroNex();
        for (let x = 0; x < NEX_LADO; x++) blackWrongAxis[x]![row] = 'preta';
        expect(verificarVitoriaNex(blackWrongAxis, 'preta')).toBe(false);

        // White connects SW (x=0) to NE (x=10), NOT y=0..10
        const whiteWin = criarTabuleiroNex();
        for (let x = 0; x < NEX_LADO; x++) whiteWin[x]![row] = 'branca';
        expect(verificarVitoriaNex(whiteWin, 'branca')).toBe(true);
        expect(verificarVitoriaNex(whiteWin, 'preta')).toBe(false);

        const whiteWrongAxis = criarTabuleiroNex();
        for (let y = 0; y < NEX_LADO; y++) whiteWrongAxis[col]![y] = 'branca';
        expect(verificarVitoriaNex(whiteWrongAxis, 'branca')).toBe(false);

        // Diagonal zig-zag path using (+1,-1)/(-1,+1) axial step MUST win for Black
        const diagBlack = criarTabuleiroNex();
        for (let y = 0; y < NEX_LADO; y++) {
          if (y < 5) diagBlack[zigShift + 1]![y] = 'preta';
          else diagBlack[zigShift]![y] = 'preta';
        }
        // (zigShift+1, 4) -> (zigShift, 5) is step (-1, +1) which is a valid axial hex neighbor!
        expect(verificarVitoriaNex(diagBlack, 'preta')).toBe(true);
      },
      { runs: 40 },
    );
  });

  test('e5ff78ca/5f3473d8/921bc881: Nex swap pie rule and rare-endgame resolution invariants', () => {
    assertProperty(
      'nex-swap-and-rare-endgame',
      arb.record({
        p1: arb.record({ x: arb.int(0, NEX_LADO - 1), y: arb.int(0, NEX_LADO - 1) }),
        p2: arb.record({ x: arb.int(0, NEX_LADO - 1), y: arb.int(0, NEX_LADO - 1) }),
        doSwap: arb.bool(),
        rareKind: arb.oneOf(['one-empty', 'one-neutral', 'one-each'] as const),
      }),
      ({ p1, p2, doSwap, rareKind }) => {
        if (p1.x === p2.x && p1.y === p2.y) return;

        const init = criarNex('dois-jogadores');
        const afterFirst = executarNexColocacao(init, { tipo: 'colocacao', posPropria: p1, posNeutra: p2 });
        expect(afterFirst.swapDisponivel).toBe(true);
        expect(afterFirst.jogadorAtual).toBe('jogador2');

        if (doSwap) {
          const swapped = executarNexSwap(afterFirst);
          expect(swapped.swapEfetuado).toBe(true);
          expect(swapped.swapDisponivel).toBe(false);
          // Turn passes to jogador1, who now plays white while jogador2 took black
          expect(swapped.jogadorAtual).toBe('jogador1');
          expect(getNexCor(swapped, 'jogador1')).toBe('branca');
          expect(getNexCor(swapped, 'jogador2')).toBe('preta');
          // Board cells MUST remain unchanged by pie rule
          expect(swapped.tabuleiro[p1.x]![p1.y]).toBe('preta');
          expect(swapped.tabuleiro[p2.x]![p2.y]).toBe('neutra');
          // podeSubstituir respects swapEfetuado (jogador1 has 0 white stones yet)
          expect(podeNexSubstituir(swapped.tabuleiro, 'jogador1', swapped.swapEfetuado)).toBe(false);
        } else {
          const declined = recusarNexSwap(afterFirst);
          expect(declined.swapDisponivel).toBe(false);
          expect(declined.swapEfetuado).toBe(false);
          expect(declined.jogadorAtual).toBe('jogador2');
        }

        // Rare endgame resolution (5f3473d8 / 921bc881) never throws and terminates cleanly
        const board: NexCelula[][] = Array.from({ length: NEX_LADO }, (_, x) =>
          Array.from({ length: NEX_LADO }, (_, y) => ((x + y) % 2 === 0 ? 'preta' : 'branca') as NexCelula),
        );
        if (rareKind === 'one-empty') {
          board[0]![0] = 'vazia';
        } else if (rareKind === 'one-neutral') {
          board[0]![0] = 'neutra';
        } else {
          board[0]![0] = 'vazia';
          board[1]![0] = 'neutra';
        }
        const rareState: NexState = {
          ...afterFirst,
          tabuleiro: board,
          estado: 'a-jogar',
          swapDisponivel: false,
        };
        const resolved = resolverFinalRaro(rareState);
        expect(resolved).not.toBeNull();
        expect(resolved!.estado).not.toBe('a-jogar');
      },
      { runs: 40 },
    );
  });
});

// ============================================================================
// Produto (commits ed7092a2, 13d3462f, f1702627, 4ac0b623, 6a2c796f, 44ec5625)
// ============================================================================

describe('Produto historical bug properties', () => {
  test('ed7092a2/13d3462f/4ac0b623: Record serialization, scoring product, cancel rollback, and panic-free fallback', () => {
    const allPositions = gerarPosicoesProduto();
    expect(allPositions.length).toBe(61);

    assertProperty(
      'produto-rules-scoring-and-fallback',
      arb.record({
        script: domain.gamePlayScript('produto', { minPlies: 1, maxPlies: 20 }),
        colorBits: arb.array(arb.bool(), { minLength: 20, maxLength: 20 }),
        seed: arb.int(1, 100_000),
      }),
      ({ script, colorBits, seed }) => {
        let state = criarProduto('dois-jogadores');
        // Board must be JSON-serializable plain Record (ed7092a2)
        expect(JSON.parse(JSON.stringify(state.tabuleiro))).toEqual(state.tabuleiro);
        expect(state.casasVazias.length).toBe(61);

        for (let i = 0; i < script.moveChoices.length && state.estado === 'a-jogar'; i++) {
          const empties = getProdutoVazias(state.tabuleiro);
          if (empties.length === 0) break;
          const pos = empties[script.moveChoices[i]! % empties.length]!;
          const cor: 'preta' | 'branca' = state.primeiraJogada
            ? 'preta'
            : colorBits[i % colorBits.length]
              ? 'preta'
              : 'branca';

          const before = state;
          const next = colocarProduto(state, pos, cor);

          // If first piece of a 2-piece turn, cancel must restore exact board & scores
          if (!before.primeiraJogada && before.jogadaEmCurso.pos1 === null) {
            expect(next.jogadaEmCurso.pos1).toEqual(pos);
            expect(next.jogadorAtual).toBe(before.jogadorAtual);
            const cancelled = cancelarJogadaEmCurso(next);
            expect(cancelled.tabuleiro).toEqual(before.tabuleiro);
            expect(cancelled.pontuacaoPretas).toEqual(before.pontuacaoPretas);
            expect(cancelled.pontuacaoBrancas).toEqual(before.pontuacaoBrancas);
          }

          // Scoring invariants for both colors
          for (const c of ['preta', 'branca'] as const) {
            const groups = encontrarGruposProduto(next.tabuleiro, c);
            const score = calcularPontuacaoProduto(next.tabuleiro, c);
            const sum = groups.reduce((acc, g) => acc + g.celulas.length, 0);
            expect(score.totalPecas).toBe(sum);
            if (groups.length < 2) {
              expect(score.produto).toBe(0);
              expect(score.segundoMaiorGrupo).toBe(0);
            } else {
              const sorted = groups.map((g) => g.celulas.length).sort((a, b) => b - a);
              expect(score.maiorGrupo).toBe(sorted[0]!);
              expect(score.segundoMaiorGrupo).toBe(sorted[1]!);
              expect(score.produto).toBe(sorted[0]! * sorted[1]!);
            }
          }

          state = next;
        }

        // Fallback engine on reachable mid-turn-free state must return legal move without throwing
        if (state.estado === 'a-jogar' && state.jogadaEmCurso.pos1 === null && state.casasVazias.length >= 2) {
          const fallback = chooseProdutoFallback(state, 'easy', seed, 10);
          expect(fallback).not.toBeNull();
          expect(state.tabuleiro[produtoPosToKey(fallback!.pos1)]).toBe('vazia');
          if (!state.primeiraJogada && fallback!.pos2) {
            expect(state.tabuleiro[produtoPosToKey(fallback!.pos2)]).toBe('vazia');
            expect(produtoPosToKey(fallback!.pos1)).not.toBe(produtoPosToKey(fallback!.pos2));
          }
          const packed = packProdutoMove(fallback!);
          expect(packed).not.toBeNull();
        }
      },
      { runs: 35 },
    );

    // 13d3462f: Full-board state returns null without panic/throwing
    const fullState = criarProduto('vs-computador');
    for (const pos of allPositions) {
      fullState.tabuleiro[produtoPosToKey(pos)] = (pos.q + pos.r) % 2 === 0 ? 'preta' : 'branca';
    }
    fullState.primeiraJogada = false;
    fullState.casasVazias = [];
    expect(chooseProdutoFallback(fullState, 'medium', 123, 10)).toBeNull();
  });
});

// ============================================================================
// Atari Go (commits 425694ff, caaae81b, bd48a882, 271311d7, fb34523b, f775d318)
// ============================================================================

describe('Atari Go historical bug properties', () => {
  test('425694ff/84c240fe: no suicide, immediate capture wins, and crjm-2027 40-stone reserve rule hold', () => {
    assertProperty(
      'atari-go-capture-suicide-and-reserve',
      arb.record({
        script: domain.gamePlayScript('atari-go', { minPlies: 2, maxPlies: 30 }),
        crjm2027: arb.bool(),
      }),
      ({ script, crjm2027 }) => {
        let state = criarAtariGo('dois-jogadores', crjm2027 ? REGRAS_CRJM_2027 : undefined);

        for (let ply = 0; ply < script.moveChoices.length && state.estado === 'a-jogar'; ply++) {
          const legal = state.jogadasValidas;
          expect(legal.length).toBeGreaterThan(0);

          const mover = state.jogadorAtual;
          const moverColor = mover === 'jogador1' ? 'preta' : 'branca';
          const move = legal[script.moveChoices[ply]! % legal.length]!;
          const captures = verificarCapturasAtariGo(state.tabuleiro, move, moverColor);
          const next = colocarAtariGo(state, move);

          if (captures.length > 0) {
            // First capture IMMEDIATELY wins and removes all captured stones
            expect(next.estado).toBe(mover === 'jogador1' ? 'vitoria-jogador1' : 'vitoria-jogador2');
            for (const c of captures) {
              expect(next.tabuleiro[c.linha]![c.coluna]).toBe('vazia');
            }
          } else {
            // No-suicide: newly placed group MUST have >= 1 liberty
            const group = encontrarGrupoAtariGo(next.tabuleiro, move);
            expect(group).not.toBeNull();
            expect(group!.liberdades.length).toBeGreaterThan(0);
          }

          if (crjm2027) {
            expect(contarPedrasAtariGo(next.tabuleiro, 'preta')).toBeLessThanOrEqual(40);
            expect(contarPedrasAtariGo(next.tabuleiro, 'branca')).toBeLessThanOrEqual(40);
          }

          state = next;
        }
      },
      { runs: 40 },
    );
  });

  test('caaae81b/bd48a882/f775d318: Atari Go fallback engine is deterministic, legal, takes winning captures & defends atari', () => {
    assertProperty(
      'atari-go-fallback-tactical-safety',
      arb.record({
        row: arb.int(1, 7),
        col: arb.int(1, 7),
        level: arb.oneOf([1, 2, 3, 4, 5] as const) as unknown as typeof arb extends never ? never : ReturnType<typeof arb.oneOf<DifficultyLevel>>,
        seed: arb.int(1, 100_000),
      }),
      ({ row, col, level, seed }) => {
        // Build a board with a white stone in atari at (row, col), only liberty at (row-1, col)
        const board = criarTabuleiroAtariGo();
        board[row]![col] = 'branca';
        board[row + 1]![col] = 'preta';
        board[row]![col - 1] = 'preta';
        board[row]![col + 1] = 'preta';
        const state: AtariGoState = {
          tabuleiro: board,
          modo: 'vs-computador',
          jogadorAtual: 'jogador1',
          estado: 'a-jogar',
          jogadasValidas: calcularAtariGo(board, 'jogador1', REGRAS_CRJM_2027),
          ultimaJogada: null,
          pedrasCapturadas: { pretas: 0, brancas: 0 },
          rulesVersion: REGRAS_CRJM_2027,
        };

        const idx1 = chooseFallbackMoveIndex(state, { level, seed, timeBudgetMs: 30 });
        const idx2 = chooseFallbackMoveIndex(state, { level, seed, timeBudgetMs: 30 });
        // Deterministic by seed
        expect(idx1).toBe(idx2);
        // ALL levels N1..N5 MUST capture immediately at (row-1, col)
        expect(idx1).toBe((row - 1) * 9 + col);

        // Terminal state MUST return null
        const terminal = colocarAtariGo(state, { linha: row - 1, coluna: col });
        expect(terminal.estado).toBe('vitoria-jogador1');
        expect(chooseFallbackMoveIndex(terminal, { level, seed })).toBeNull();
      },
      { runs: 45 },
    );
  });

  test('271311d7/fb34523b: Atari Go tutor adapter prioritizes winning capture before defence when both sides are in atari', async () => {
    await assertPropertyAsync(
      'atari-go-tutor-capture-before-defence',
      arb.record({
        // Place white atari on left half, black atari on right half so they don't overlap
        leftRow: arb.int(1, 7),
        rightRow: arb.int(1, 7),
        level: arb.oneOf([1, 2, 3, 4, 5] as const),
      }),
      async ({ leftRow, rightRow, level }) => {
        const board: AtariGoCelula[][] = criarTabuleiroAtariGo();
        // White stone at (leftRow, 1) in atari — liberty at (leftRow - 1, 1)
        board[leftRow]![1] = 'branca';
        board[leftRow + 1]![1] = 'preta';
        board[leftRow]![0] = 'preta';
        board[leftRow]![2] = 'preta';

        // Black stone at (rightRow, 7) in atari — liberty at (rightRow - 1, 7)
        board[rightRow]![7] = 'preta';
        board[rightRow + 1]![7] = 'branca';
        board[rightRow]![6] = 'branca';
        board[rightRow]![8] = 'branca';

        const state: AtariGoState = {
          tabuleiro: board,
          modo: 'vs-computador',
          jogadorAtual: 'jogador1',
          estado: 'a-jogar',
          jogadasValidas: calcularAtariGo(board, 'jogador1', REGRAS_CRJM_2027),
          ultimaJogada: null,
          pedrasCapturadas: { pretas: 0, brancas: 0 },
          rulesVersion: REGRAS_CRJM_2027,
        };

        const winningCaptureIdx = (leftRow - 1) * 9 + 1;
        const stubClient: AtariGoV1Client = {
          metrics: { isThinking: false, usedWasm: false, lastTimeMs: 1, lastEngine: 'ts-fallback', effectiveLevel: 3, assisted: false },
          async getBestMove() {
            return winningCaptureIdx;
          },
          cancel() {},
          terminate() {},
        };

        const adapter = new AtariGoV1Adapter({ client: stubClient });
        const resp = await adapter.compute({
          version: '1.0',
          requestId: 'tutor-cap',
          gameId: 'atari-go',
          mode: 'tutor',
          level,
          state,
        });

        // Must prioritize winning capture over defence!
        expect(resp.bestMoveWinsImmediately).toBe(true);
        expect(resp.bestMove).toEqual({ linha: leftRow - 1, coluna: 1 });
        expect(resp.criticalThreats).toEqual([]);
        expect(aiResponseV1Violations(resp)).toEqual([]);
        expect(encontrarGruposEmAtari(board, 'preta').length).toBeGreaterThan(0);
      },
      { runs: 25 },
    );
  });
});

// ============================================================================
// Faísca (commits 368d8011, 0d664a72, dec1a441)
// ============================================================================

describe('Faísca historical bug properties', () => {
  test('368d8011/0d664a72: compulsory target, reserve accounting, winner announcement state, and AIResponseV1', () => {
    assertProperty(
      'faisca-rules-and-ai-invariants',
      arb.record({
        script: domain.gamePlayScript('faisca', { minPlies: 2, maxPlies: 28 }),
        seed: arb.int(1, 100_000),
      }),
      ({ script, seed }) => {
        let state = criarFaisca();
        for (let ply = 0; ply < script.moveChoices.length && state.estado === 'a-jogar'; ply++) {
          const moves = getFaiscaMoves(state);
          expect(moves.length).toBeGreaterThan(0);
          const mover = state.jogadorAtual;
          const move = moves[script.moveChoices[ply]! % moves.length]!;
          expect(isFaiscaValida(state, move)).toBe(true);

          const beforeReserve = state.reservas[mover][move.distancia];
          const next = colocarFaisca(state, move);
          expect(next.casaObrigatoria).toEqual(getFaiscaDestino(move));
          expect(next.reservas[mover][move.distancia]).toBe(beforeReserve - 1);

          // If opponent has no legal moves, mover wins immediately (never stuck in 'a-jogar')
          const nextMoves = getFaiscaMoves(next);
          if (nextMoves.length === 0) {
            expect(next.estado).toBe(mover === 'jogador1' ? 'vitoria-jogador1' : 'vitoria-jogador2');
          } else {
            expect(next.estado).toBe('a-jogar');
          }
          state = next;
        }

        // AI engine (level 1 & 2) obeys AIResponseV1 and returns legal move iff non-terminal
        for (const level of [1, 2] as const) {
          const resp = computeFaisca({
            version: '1.0',
            requestId: `fa-${level}`,
            gameId: 'faisca',
            mode: 'competitive',
            level,
            seed,
            timeBudgetMs: 8,
            state,
          });
          expect(aiResponseV1Violations(resp)).toEqual([]);
          if (state.estado === 'a-jogar') {
            expect(resp.bestMove).not.toBeNull();
            expect(isFaiscaValida(state, resp.bestMove!)).toBe(true);
          } else {
            expect(resp.bestMove).toBeNull();
            expect(resp.topMoves).toEqual([]);
          }
        }
      },
      { runs: 30 },
    );
  });
});

// ============================================================================
// Y (commits 368d8011, 0d664a72, 786c7b6b, a20d9bdc, f38689e9, 99e7ecb4)
// ============================================================================

describe('Y historical bug properties', () => {
  test('368d8011/0d664a72: single-group 3-side win condition, pie swap rule, and AI N1..N5 contract', () => {
    assertProperty(
      'y-rules-swap-and-ai-invariants',
      arb.record({
        script: domain.gamePlayScript('y', { minPlies: 2, maxPlies: 22 }),
        aiLevel: arb.oneOf([1, 2, 3, 4, 5] as const),
        seed: arb.int(1, 100_000),
      }),
      ({ script, aiLevel, seed }) => {
        let state = criarY();
        expect(state.podeTrocar).toBe(false);

        for (let ply = 0; ply < script.moveChoices.length && state.estado === 'a-jogar'; ply++) {
          if (ply === 1 && state.podeTrocar && script.acceptSwap) {
            const beforeBoard = { ...state.tabuleiro };
            const swapped = trocarCoresY(state);
            expect(swapped.cores).toEqual({ jogador1: 'vermelho', jogador2: 'azul' });
            expect(swapped.jogadorAtual).toBe('jogador1');
            expect(swapped.podeTrocar).toBe(false);
            expect(swapped.tabuleiro).toEqual(beforeBoard);
            state = swapped;
            continue;
          }

          const moves = getYMoves(state).filter((m) => m.type === 'place');
          if (moves.length === 0) break;
          const mover = state.jogadorAtual;
          const move = moves[script.moveChoices[ply]! % moves.length]!;
          const next = aplicarY(state, move);

          // Check single-group 3-side invariant
          const group = getYGrupo(next.tabuleiro, move.node);
          if (group.lados.size === 3) {
            expect(next.estado).toBe(mover === 'jogador1' ? 'vitoria-jogador1' : 'vitoria-jogador2');
          } else {
            expect(next.estado).toBe('a-jogar');
          }

          // Re-placing on occupied node is a no-op
          expect(aplicarY(next, move)).toBe(next);
          // Total stones equals colocacoes
          const placed = Y_NOS.filter((n) => next.tabuleiro[n.id] !== null).length;
          expect(placed).toBe(next.colocacoes);

          state = next;
        }

        const resp = computeY({
          version: '1.0',
          requestId: `y-${aiLevel}`,
          gameId: 'y',
          mode: 'competitive',
          level: aiLevel,
          seed,
          timeBudgetMs: 8,
          state,
        });
        expect(aiResponseV1Violations(resp)).toEqual([]);
        if (state.estado === 'a-jogar') {
          expect(resp.bestMove).not.toBeNull();
          const legal = getYMoves(state);
          expect(
            legal.some((m) =>
              m.type === 'swap'
                ? resp.bestMove!.type === 'swap'
                : resp.bestMove!.type === 'place' && resp.bestMove!.node === m.node,
            ),
          ).toBe(true);
        } else {
          expect(resp.bestMove).toBeNull();
          expect(resp.topMoves).toEqual([]);
        }
      },
      { runs: 25 },
    );
  });
});

// ============================================================================
// Universal AIResponseV1 Contract (commits 0d664a72, 20c986b6)
// ============================================================================

describe('AIResponseV1 contract historical bug properties', () => {
  test('0d664a72/20c986b6: normalizeAIResponseV1 eliminates all violations, is idempotent, and preserves UTF-16 surrogates', () => {
    const textArb = arb.string({
      minLength: 0,
      maxLength: 260,
      alphabet: 'abcde fghij 🎯🔥♟️ áéíóú ',
    });
    const rawArb = arb.record({
      hasBestMove: arb.bool(),
      topMoveCount: arb.int(0, 8),
      threatCount: arb.int(0, 6),
      turningPointCount: arb.int(0, 6),
      explainText: textArb,
      engine: arb.oneOf(['ts-fallback', 'rust-wasm', 'exact-endgame'] as const),
      usedWasm: arb.bool(),
      gameId: domain.gameId(),
    });

    assertProperty(
      'ai-response-v1-normalizer-contract',
      rawArb,
      ({ hasBestMove, topMoveCount, threatCount, turningPointCount, explainText, engine, usedWasm, gameId }) => {
        const raw: AIResponseV1<number, unknown> = {
          version: '1.0',
          requestId: 'prop-v1',
          gameId,
          mode: 'tutor',
          bestMove: hasBestMove ? 1 : null,
          topMoves: Array.from({ length: topMoveCount }, (_, i) => ({
            move: i,
            rank: ((i % 3) + 1) as 1 | 2 | 3,
          })),
          explainText,
          criticalThreats: Array.from({ length: threatCount }, (_, i) => ({
            id: `t-${i}`,
            severity: 'high' as const,
            title: `Threat ${i}`,
            description: `threat-${i}`,
          })),
          turningPoints: Array.from({ length: turningPointCount }, (_, i) => ({
            ply: i,
            playedMove: i,
            explanation: `tp-${i}`,
          })),
          stats: {
            elapsedMs: 5,
            usedWasm,
            engine,
          },
        };

        const normalized = normalizeAIResponseV1(raw);
        expect(aiResponseV1Violations(normalized)).toEqual([]);
        // Idempotence
        expect(normalizeAIResponseV1(normalized)).toBe(normalized);
        // Empty explainText stays empty for localized UI fallback
        if (explainText === '') {
          expect(normalized.explainText).toBe('');
        }
        // Length budget & never ends with an unpaired high surrogate (0xD800..0xDBFF)
        expect(normalized.explainText.length).toBeLessThanOrEqual(AI_RESPONSE_V1_LIMITS.explainText);
        if (normalized.explainText.length > 0) {
          const lastBeforeEllipsis = normalized.explainText.endsWith('…')
            ? normalized.explainText.charCodeAt(normalized.explainText.length - 2)
            : normalized.explainText.charCodeAt(normalized.explainText.length - 1);
          expect(lastBeforeEllipsis >= 0xd800 && lastBeforeEllipsis <= 0xdbff).toBe(false);
        }
        // bestMove === null forces empty topMoves
        if (!hasBestMove) {
          expect(normalized.topMoves).toEqual([]);
        }
        // ts-fallback forces usedWasm === false
        if (engine === 'ts-fallback') {
          expect(normalized.stats.usedWasm).toBe(false);
        }
      },
      { runs: 100 },
    );
  });
});
