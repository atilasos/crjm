import { selectReviewPattern } from '../../../ai-core/review-patterns';
import { normalizeAIResponseV1 } from '../../../ai-core/v1-contract';
import type {
  AIRequestV1,
  AIResponseV1,
  AIMoveCandidate,
  AICriticalThreat,
  AIPedagogyV1,
  AITurningPoint,
  DifficultyLevel,
} from '../../../ai-core';
import { getDifficultyProfile, type ExtendedDifficultyLevel } from '../../../ai-core/difficulty';
import { withTimeout } from '../../../utils/withTimeout';
import {
  calcularJogadasValidas,
  colocarPedra,
  encontrarGrupo,
  encontrarGruposEmAtari,
} from '../logic';
import type { AtariGoState, Posicao } from '../types';
import { AtariGoAIClient, type AIClientOptions, idxToPos } from './ai-client';
import { isTsLevelProven } from './engine-proof';
import type { AIDifficulty, AIEngine, AIMetrics, AIComputeOverrides } from './types';

/** Identificação do motor/nível que realmente calculou a dica. */
export interface AtariGoHintEngine {
  engine: AIEngine;
  requestedLevel: ExtendedDifficultyLevel;
  /** O tutor calcula a dica entre N3 e N5. */
  effectiveLevel: ExtendedDifficultyLevel;
  /** TS sem prova: a dica é «Treino assistido». */
  assisted: boolean;
}

export type AtariGoTutorRequest = Omit<AIRequestV1<AtariGoState, Posicao>, 'level' | 'mode'> & {
  mode: 'tutor';
  level: ExtendedDifficultyLevel;
};

export type AtariGoHintResponse = AIResponseV1<Posicao, AtariGoState> & {
  bestMoveWinsImmediately: boolean;
  forcedLoss: boolean;
  hintEngine: AtariGoHintEngine;
};

export interface AtariGoV1AdapterOptions {
  client?: AtariGoV1Client;
  clientOptions?: AIClientOptions;
}

export interface AtariGoV1Client {
  readonly metrics: AIMetrics;
  waitForLocalReady?(): Promise<void>;
  getBestMove(
    state: AtariGoState,
    difficulty: AIDifficulty,
    overrides?: AIComputeOverrides,
  ): Promise<number | null>;
  cancel(): void;
  terminate(): void;
}

export class AtariGoV1Adapter {
  private readonly client: AtariGoV1Client;
  private readonly ownsClient: boolean;
  private generation = 0;

  constructor(options: AtariGoV1AdapterOptions = {}) {
    if (options.client) {
      this.client = options.client;
      this.ownsClient = false;
      return;
    }

    this.client = new AtariGoAIClient(options.clientOptions);
    this.ownsClient = true;
  }

  async compute(
    request: AIRequestV1<AtariGoState, Posicao> | AtariGoTutorRequest,
  ): Promise<AtariGoHintResponse> {
    const startedAt = performance.now();
    const generation = this.generation;
    const level = request.mode === 'tutor'
      ? request.level < 3 ? 3 : request.level === 6 ? 5 : request.level
      : request.level;
    const difficulty = mapLevelToLegacyDifficulty(level);
    const timeBudgetMs = request.timeBudgetMs ?? getDifficultyProfile(level, 'atari-go').timeBudgetMs;
    const state = withLegalMoves(request.state);
    const canPlay = state.jogadasValidas.length > 0;
    if (canPlay) await this.client.waitForLocalReady?.();
    if (generation !== this.generation) throw new DOMException('cancelled', 'AbortError');
    const bestMoveIdx = canPlay ? await withTimeout(
      this.client.getBestMove(state, difficulty, { timeBudgetMs, seed: request.seed, level }),
      timeBudgetMs + 250,
      () => this.client.cancel(),
    ) : null;
    if (generation !== this.generation) throw new DOMException('cancelled', 'AbortError');
    const metrics = this.client.metrics;
    const engine: AIEngine =
      metrics.lastEngine ?? (metrics.usedWasm ? 'rust-wasm' : 'ts-fallback');
    const effectiveLevel = metrics.effectiveLevel ?? level;
    const assisted = canPlay &&
      (metrics.assisted ?? (engine === 'ts-fallback' && !isTsLevelProven(effectiveLevel)));
    const opponent = getOpponent(state.jogadorAtual);
    const immediateThreats = canPlay
      ? capturePoints(state, opponent, calcularJogadasValidas(state.tabuleiro, opponent, state.rulesVersion))
      : 0;
    const { topMoves, bestMoveWinsImmediately, forcedLoss } = buildTopMoves(
      state, bestMoveIdx === null ? null : idxToPos(bestMoveIdx), immediateThreats > 0,
    );
    const bestMove = topMoves[0]?.move ?? null;
    const criticalThreats = bestMoveWinsImmediately ? [] : buildCriticalThreats(immediateThreats, bestMove);
    const turningPoints = buildTurningPoints(state, topMoves, criticalThreats, bestMoveWinsImmediately);
    const elapsedMs = Math.max(
      this.client.metrics.lastTimeMs,
      performance.now() - startedAt,
    );

    return normalizeAIResponseV1({
      hintEngine: { engine, requestedLevel: request.level, effectiveLevel, assisted },
      version: '1.0',
      requestId: request.requestId,
      gameId: 'atari-go',
      mode: request.mode,
      bestMove,
      bestMoveWinsImmediately,
      forcedLoss,
      topMoves,
      explainText: buildExplainText(bestMove, criticalThreats, bestMoveWinsImmediately, forcedLoss),
      confidence: topMoves[0]?.confidence,
      criticalThreats,
      reviewPatternId: selectReviewPattern('atari-go', { criticalThreats }).id,
      turningPoints,
      pedagogy: buildPedagogy(topMoves, criticalThreats, bestMoveWinsImmediately),
      stats: {
        elapsedMs,
        depth: this.client.metrics.lastStats?.depth,
        nodes: this.client.metrics.lastStats?.nodes,
        usedWasm: this.client.metrics.usedWasm,
        engine:
          this.client.metrics.lastEngine ??
          (this.client.metrics.usedWasm ? 'rust-wasm' : 'ts-fallback'),
      },
      warnings: assisted
        ? ['A análise desta dica usou o fallback atual do Atari Go.']
        : undefined,
    });
  }

  cancel(): void {
    this.generation++;
    this.client.cancel();
  }

  terminate(): void {
    this.generation++;
    if (this.ownsClient) {
      this.client.terminate();
    }
  }
}

export function mapLevelToLegacyDifficulty(level: DifficultyLevel): AIDifficulty {
  if (level <= 1) return 'easy';
  if (level === 2) return 'medium';
  if (level === 3) return 'hard';
  return 'very-hard';
}

function withLegalMoves(state: AtariGoState): AtariGoState {
  if (state.estado !== 'a-jogar') return { ...state, jogadasValidas: [] };
  if (state.jogadasValidas.length > 0) return state;
  return {
    ...state,
    jogadasValidas: calcularJogadasValidas(state.tabuleiro, state.jogadorAtual, state.rulesVersion),
  };
}

function buildTopMoves(
  state: AtariGoState,
  bestMove: Posicao | null,
  underThreat: boolean,
): { topMoves: AIMoveCandidate<Posicao>[]; bestMoveWinsImmediately: boolean; forcedLoss: boolean } {
  const scored = state.jogadasValidas.map((move) => {
    const next = colocarPedra(state, move);
    const opponent = getOpponent(state.jogadorAtual);
    const opponentColor = getPlayerColor(opponent);
    const capturedCount = opponentColor === 'branca'
      ? next.pedrasCapturadas.brancas - state.pedrasCapturadas.brancas
      : next.pedrasCapturadas.pretas - state.pedrasCapturadas.pretas;
    const opponentAtariCount = encontrarGruposEmAtari(next.tabuleiro, opponentColor).length;
    const ownLiberties = encontrarGrupo(next.tabuleiro, move)?.liberdades.length ?? 0;
    const isWinningCapture = capturedCount > 0;
    return {
      move,
      score:
        Number(isWinningCapture) * 1000 +
        capturedCount * 350 +
        opponentAtariCount * 40 +
        ownLiberties * 6 -
        distanceToCenter(move),
      isWinningCapture,
      putsOpponentInAtari: opponentAtariCount > 0,
      survives: !underThreat || next.estado !== 'a-jogar' ||
        capturePoints(next, opponent, next.jogadasValidas) === 0,
    };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.move.linha !== b.move.linha) return a.move.linha - b.move.linha;
    return a.move.coluna - b.move.coluna;
  });

  const maxScore = scored[0]?.score ?? 0;
  const minScore = scored[scored.length - 1]?.score ?? maxScore;
  const selected: typeof scored = [];

  const safeMoves = scored.filter((item) => item.survives);
  const forcedLoss = underThreat && safeMoves.length === 0;
  if (forcedLoss) return { topMoves: [], bestMoveWinsImmediately: false, forcedLoss };

  const engineMove = bestMove === null ? undefined : safeMoves.find((item) => samePos(item.move, bestMove));
  const best = engineMove ?? (underThreat ? safeMoves[0] : undefined);
  if (best) selected.push(best);

  for (const item of safeMoves) {
    if (selected.length >= 3) break;
    if (selected.some((selectedItem) => samePos(selectedItem.move, item.move))) continue;
    selected.push(item);
  }

  return {
    bestMoveWinsImmediately: best?.isWinningCapture ?? false,
    forcedLoss,
    topMoves: selected.map((item, index) => ({
      move: item.move,
      rank: (index + 1) as 1 | 2 | 3,
      score: item.score,
      confidence: normalizeConfidence(item.score, maxScore, minScore),
      reasonShort: buildReason(item.isWinningCapture, item.putsOpponentInAtari),
    })),
  };
}

function buildCriticalThreats(
  immediateWins: number,
  counterMove: Posicao | null,
): AICriticalThreat<Posicao>[] {
  if (immediateWins === 0) {
    return [];
  }

  return [
    {
      id: 'opponent-immediate-capture',
      severity: immediateWins > 1 ? 'high' : 'medium',
      title: 'Captura imediata do adversário',
      description:
        immediateWins > 1
          ? 'O adversário tem várias capturas de vitória no próximo turno.'
          : 'O adversário pode ganhar já no próximo turno com uma captura.',
      counterMove: counterMove ?? undefined,
    },
  ];
}

function buildTurningPoints(
  state: AtariGoState,
  topMoves: AIMoveCandidate<Posicao>[],
  threats: AICriticalThreat<Posicao>[],
  bestMoveWinsImmediately: boolean,
): AITurningPoint<Posicao>[] {
  const pivotMove = topMoves[0]?.move;
  if (!pivotMove) return [];

  const turningPoint = { ply: countOccupied(state) + 1, playedMove: pivotMove, bestMove: pivotMove };

  if (bestMoveWinsImmediately) {
    return [{
      ...turningPoint,
      explanation: 'Esta captura dá a vitória imediata.',
      patternId: 'TP-ATARI-CAPTURE',
    }];
  }

  if (threats.length > 0) {
    return [{
      ...turningPoint,
      explanation: 'Momento-chave: bloquear captura imediata evita derrota no turno seguinte.',
      patternId: 'TP-ATARI-DEFENSE',
    }];
  }

  if ((topMoves[0]?.score ?? 0) - (topMoves[1]?.score ?? 0) >= 120) {
    return [{
      ...turningPoint,
      explanation: 'Momento-chave: esta jogada aumenta a pressão tática e cria vantagem de liberdades.',
      patternId: 'TP-ATARI-PRESSURE',
    }];
  }

  return [];
}

function buildPedagogy(
  topMoves: AIMoveCandidate<Posicao>[],
  threats: AICriticalThreat<Posicao>[],
  bestMoveWinsImmediately: boolean,
): AIPedagogyV1 {
  if (bestMoveWinsImmediately) {
    return { hintLevelSuggested: 'H1', aeCompetency: ['leitura de liberdades', 'captura imediata'] };
  }

  const severeThreat = threats.some((threat) => threat.severity === 'high');
  const confidence = topMoves[0]?.confidence ?? 0.5;

  if (severeThreat || threats.length > 0 || topMoves.length <= 1) {
    return {
      errorCode: 'E-AG-01',
      hintLevelSuggested: 'H3',
      aeCompetency: ['leitura de liberdades', 'defesa local'],
    };
  }

  return {
    errorCode: 'E-AG-02',
    hintLevelSuggested: confidence >= 0.72 ? 'H1' : 'H2',
    aeCompetency: ['leitura de liberdades', 'pressão tática'],
  };
}

function buildExplainText(
  bestMove: Posicao | null,
  threats: AICriticalThreat<Posicao>[],
  bestMoveWinsImmediately: boolean,
  forcedLoss: boolean,
): string {
  if (forcedLoss) {
    return 'Nenhuma jogada impede a captura adversária no próximo turno.';
  }
  if (!bestMove) {
    return 'Sem jogadas válidas nesta posição. Tenta manter grupos com mais liberdades no turno anterior.';
  }

  if (bestMoveWinsImmediately) {
    return 'Esta jogada ocupa a última liberdade de um grupo adversário. A primeira captura vence a partida.';
  }

  if (threats[0]?.severity === 'high') {
    return 'Prioridade máxima: bloqueia já a captura do adversário para manteres o jogo vivo.';
  }

  if (threats.length > 0) {
    return 'Há risco tático imediato. Defende primeiro e só depois procura ataque.';
  }

  return 'Procura jogadas que aumentem as tuas liberdades e reduzam as respostas do adversário.';
}

function buildReason(isWinningCapture: boolean, putsOpponentInAtari: boolean): string {
  if (isWinningCapture) {
    return 'Captura imediata para fechar a partida.';
  }

  if (putsOpponentInAtari) {
    return 'Pressiona grupos adversários e cria ameaça de captura.';
  }

  return 'Mantém equilíbrio entre defesa local e pressão tática.';
}

function normalizeConfidence(score: number, maxScore: number, minScore: number): number {
  if (maxScore === minScore) return 0.5;
  const raw = (score - minScore) / (maxScore - minScore);
  return Number(Math.max(0, Math.min(1, raw)).toFixed(2));
}

function capturePoints(
  state: AtariGoState,
  player: AtariGoState['jogadorAtual'],
  legalMoves: Posicao[],
): number {
  const threatenedGroups = encontrarGruposEmAtari(state.tabuleiro, getPlayerColor(getOpponent(player)));
  return legalMoves.filter((move) => threatenedGroups.some((group) =>
    group.liberdades.some((liberty) => samePos(move, liberty)),
  )).length;
}

function countOccupied(state: AtariGoState): number {
  let count = 0;
  for (const row of state.tabuleiro) {
    for (const cell of row) {
      if (cell !== 'vazia') count += 1;
    }
  }
  return count;
}

function getPlayerColor(player: AtariGoState['jogadorAtual']): 'preta' | 'branca' {
  return player === 'jogador1' ? 'preta' : 'branca';
}

function getOpponent(player: AtariGoState['jogadorAtual']): AtariGoState['jogadorAtual'] {
  return player === 'jogador1' ? 'jogador2' : 'jogador1';
}

function samePos(a: Posicao, b: Posicao): boolean {
  return a.linha === b.linha && a.coluna === b.coluna;
}

function distanceToCenter(move: Posicao): number {
  const center = 4;
  return Math.abs(move.linha - center) + Math.abs(move.coluna - center);
}
