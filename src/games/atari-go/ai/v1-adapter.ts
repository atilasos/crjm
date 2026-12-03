import { selectReviewPattern } from '../../../ai-core/review-patterns';
import type {
  AIRequestV1,
  AIResponseV1,
  AIMoveCandidate,
  AICriticalThreat,
  AIPedagogyV1,
  AITurningPoint,
  DifficultyLevel,
} from '../../../ai-core';
import { getDifficultyProfile } from '../../../ai-core/difficulty';
import {
  calcularJogadasValidas,
  colocarPedra,
  encontrarGrupo,
  encontrarGruposEmAtari,
} from '../logic';
import type { AtariGoState, Posicao } from '../types';
import type { ExtendedDifficultyLevel } from '../../../ai-core/difficulty';
import { AtariGoAIClient, type AIClientOptions, idxToPos } from './ai-client';
import { isTsLevelProven } from './engine-proof';
import type { AIDifficulty, AIEngine, AIMetrics, AIComputeOverrides } from './types';

/** Identificação do motor/nível que realmente calculou a dica. */
export interface AtariGoHintEngine {
  engine: AIEngine;
  requestedLevel: DifficultyLevel;
  /** Pode ser inferior ao nível jogado (o tutor nunca passa de N5). */
  effectiveLevel: ExtendedDifficultyLevel;
  /** TS sem prova: a dica é «Treino assistido». */
  assisted: boolean;
}

export type AtariGoHintResponse = AIResponseV1<Posicao, AtariGoState> & {
  bestMoveWinsImmediately: boolean;
  hintEngine: AtariGoHintEngine;
};

export interface AtariGoV1AdapterOptions {
  client?: AtariGoV1Client;
  clientOptions?: AIClientOptions;
}

export interface AtariGoV1Client {
  readonly metrics: AIMetrics;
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
    request: AIRequestV1<AtariGoState, Posicao>,
  ): Promise<AtariGoHintResponse> {
    const startedAt = performance.now();
    const difficulty = mapLevelToLegacyDifficulty(request.level);
    const bestMoveIdx = await this.client.getBestMove(request.state, difficulty, {
      timeBudgetMs: request.timeBudgetMs ?? getDifficultyProfile(request.level).timeBudgetMs,
      seed: request.seed,
      level: request.level,
    });
    const bestMove = bestMoveIdx === null ? null : idxToPos(bestMoveIdx);
    const metrics = this.client.metrics;
    const engine: AIEngine =
      metrics.lastEngine ?? (metrics.usedWasm ? 'rust-wasm' : 'ts-fallback');
    const effectiveLevel = metrics.effectiveLevel ?? request.level;
    const assisted =
      metrics.assisted ?? (engine === 'ts-fallback' && !isTsLevelProven(effectiveLevel));
    const { topMoves, bestMoveWinsImmediately } = buildTopMoves(request.state, bestMove);
    const criticalThreats = bestMoveWinsImmediately ? [] : buildCriticalThreats(request.state, topMoves);
    const turningPoints = buildTurningPoints(request.state, topMoves, criticalThreats, bestMoveWinsImmediately);
    const elapsedMs = Math.max(
      this.client.metrics.lastTimeMs,
      performance.now() - startedAt,
    );

    return {
      hintEngine: { engine, requestedLevel: request.level, effectiveLevel, assisted },
      version: '1.0',
      requestId: request.requestId,
      gameId: 'atari-go',
      mode: request.mode,
      bestMove,
      bestMoveWinsImmediately,
      topMoves,
      explainText: buildExplainText(bestMove, criticalThreats, bestMoveWinsImmediately),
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
    };
  }

  cancel(): void {
    this.client.cancel();
  }

  terminate(): void {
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

function buildTopMoves(
  state: AtariGoState,
  bestMove: Posicao | null,
): { topMoves: AIMoveCandidate<Posicao>[]; bestMoveWinsImmediately: boolean } {
  // Um estado terminal nunca produz coordenadas de lance.
  if (state.estado !== 'a-jogar') return { topMoves: [], bestMoveWinsImmediately: false };
  const legalMoves =
    state.jogadasValidas.length > 0
      ? state.jogadasValidas
      : calcularJogadasValidas(state.tabuleiro, state.jogadorAtual, state.rulesVersion);

  const scored = legalMoves.map((move) => {
    const simulation = simulateMove(state, move, state.jogadorAtual);
    return {
      move,
      score:
        Number(simulation.isWinningCapture) * 1000 +
        simulation.capturedCount * 350 +
        simulation.opponentAtariCount * 40 +
        simulation.ownLiberties * 6 -
        distanceToCenter(move),
      isWinningCapture: simulation.isWinningCapture,
      putsOpponentInAtari: simulation.opponentAtariCount > 0,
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

  const best = bestMove === null ? undefined : scored.find((item) => samePos(item.move, bestMove));
  if (best) selected.push(best);

  for (const item of scored) {
    if (selected.length >= 3) break;
    if (selected.some((selectedItem) => samePos(selectedItem.move, item.move))) continue;
    selected.push(item);
  }

  return {
    bestMoveWinsImmediately: best?.isWinningCapture ?? false,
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
  state: AtariGoState,
  topMoves: AIMoveCandidate<Posicao>[],
): AICriticalThreat<Posicao>[] {
  const opponent = getOpponent(state.jogadorAtual);
  if (state.estado !== 'a-jogar') return [];
  const opponentMoves = calcularJogadasValidas(state.tabuleiro, opponent, state.rulesVersion);
  const immediateWins = opponentMoves.filter((move) =>
    simulateMove(state, move, opponent).isWinningCapture,
  );

  if (immediateWins.length === 0) {
    return [];
  }

  return [
    {
      id: 'opponent-immediate-capture',
      severity: immediateWins.length > 1 ? 'high' : 'medium',
      title: 'Captura imediata do adversário',
      description:
        immediateWins.length > 1
          ? 'O adversário tem várias capturas de vitória no próximo turno.'
          : 'O adversário pode ganhar já no próximo turno com uma captura.',
      counterMove: topMoves[0]?.move,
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
): string {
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

function simulateMove(
  state: AtariGoState,
  move: Posicao,
  player: AtariGoState['jogadorAtual'],
): {
  isWinningCapture: boolean;
  capturedCount: number;
  opponentAtariCount: number;
  ownLiberties: number;
} {
  const validMoves = calcularJogadasValidas(state.tabuleiro, player, state.rulesVersion);
  const simulationState: AtariGoState = {
    ...state,
    jogadorAtual: player,
    jogadasValidas: validMoves,
    estado: 'a-jogar',
  };
  const next = colocarPedra(simulationState, move);
  const playerColor = getPlayerColor(player);
  const opponentColor = playerColor === 'preta' ? 'branca' : 'preta';
  const capturedCount =
    playerColor === 'preta'
      ? next.pedrasCapturadas.brancas - state.pedrasCapturadas.brancas
      : next.pedrasCapturadas.pretas - state.pedrasCapturadas.pretas;
  const opponentAtariCount = encontrarGruposEmAtari(next.tabuleiro, opponentColor).length;
  const ownGroup = encontrarGrupo(next.tabuleiro, move);
  const ownLiberties = ownGroup?.liberdades.length ?? 0;
  const playerVictoryState =
    player === 'jogador1' ? 'vitoria-jogador1' : 'vitoria-jogador2';

  return {
    isWinningCapture: next.estado === playerVictoryState,
    capturedCount: Math.max(0, capturedCount),
    opponentAtariCount,
    ownLiberties,
  };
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
