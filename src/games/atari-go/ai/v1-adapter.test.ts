import { describe, expect, test } from 'bun:test';
import type { AIRequestV1 } from '../../../ai-core';
import { getAtariGoHintEngineLabel, getSuggestedAction } from '../AtariGoGame';
import { calcularJogadasValidas, colocarPedra, criarEstadoInicial } from '../logic';
import type { AtariGoState, Posicao } from '../types';
import {
  AtariGoV1Adapter,
  mapLevelToLegacyDifficulty,
  type AtariGoV1Client,
} from './v1-adapter';
import type { AIDifficulty, AIMetrics, AIComputeOverrides } from './types';

class FakeClient implements AtariGoV1Client {
  readonly metrics: AIMetrics;
  private readonly moveIdx: number | null;
  lastOverrides: AIComputeOverrides | undefined;

  constructor(moveIdx: number | null, metrics: Partial<AIMetrics> = {}) {
    this.moveIdx = moveIdx;
    this.metrics = {
      isThinking: false,
      lastTimeMs: 12,
      usedWasm: false,
      ...metrics,
    };
  }

  async getBestMove(
    _state: AtariGoState,
    _difficulty: AIDifficulty,
    overrides?: AIComputeOverrides,
  ): Promise<number | null> {
    this.lastOverrides = overrides;
    return this.moveIdx;
  }

  cancel(): void {
    // noop
  }

  terminate(): void {
    // noop
  }
}

class CapturingClient implements AtariGoV1Client {
  readonly metrics: AIMetrics = {
    isThinking: false,
    lastTimeMs: 1,
    usedWasm: true,
  };
  lastDifficulty: AIDifficulty | null = null;

  async getBestMove(
    _state: AtariGoState,
    difficulty: AIDifficulty,
  ): Promise<number | null> {
    this.lastDifficulty = difficulty;
    return 0;
  }

  cancel(): void {
    // noop
  }

  terminate(): void {
    // noop
  }
}

function buildRequest(
  state: AtariGoState,
  level: 1 | 2 | 3 | 4 | 5 = 4,
): AIRequestV1<AtariGoState, Posicao> {
  return {
    version: '1.0',
    requestId: 'req-atari-v1-test',
    gameId: 'atari-go',
    mode: 'tutor',
    level,
    state,
    locale: 'pt-PT',
  };
}

function mutualAtari(player: AtariGoState['jogadorAtual']): AtariGoState {
  const topCorner = { linha: 0, coluna: 0 };
  const aboveBottomCorner = { linha: 7, coluna: 8 };
  const belowTopCorner = { linha: 1, coluna: 0 };
  const bottomCorner = { linha: 8, coluna: 8 };
  const moves = player === 'jogador1'
    ? [topCorner, belowTopCorner, aboveBottomCorner, bottomCorner]
    : [belowTopCorner, topCorner, bottomCorner, aboveBottomCorner, { linha: 4, coluna: 4 }];
  return moves.reduce(colocarPedra, criarEstadoInicial('vs-computador', 'crjm-2027'));
}

describe('AtariGoV1Adapter', () => {
  test('maps state into AIResponseV1 mandatory fields', async () => {
    const state = criarEstadoInicial('vs-computador');
    const adapter = new AtariGoV1Adapter({ client: new FakeClient(40) });

    const response = await adapter.compute(buildRequest(state));

    expect(response.version).toBe('1.0');
    expect(response.gameId).toBe('atari-go');
    expect(response.bestMove).toEqual({ linha: 4, coluna: 4 });
    expect(response.topMoves.length).toBeGreaterThan(0);
    expect(response.topMoves.length).toBeLessThanOrEqual(3);
    expect(response.explainText.length).toBeGreaterThan(0);
    expect(response.explainText.length).toBeLessThanOrEqual(160);
    expect(response.pedagogy?.hintLevelSuggested).toBeDefined();
    expect(response.stats.elapsedMs).toBeGreaterThanOrEqual(0);
    expect(response.stats.engine).toBe('ts-fallback');
    expect(response.warnings).toEqual(['A análise desta dica usou o fallback atual do Atari Go.']);
    expect(response.turningPoints?.length ?? 0).toBeLessThanOrEqual(1);
  });

  test('returns null bestMove and empty topMoves when no legal moves exist', async () => {
    const board = Array.from({ length: 9 }, () => Array(9).fill('preta' as const));
    const noMovesState: AtariGoState = {
      tabuleiro: board,
      modo: 'vs-computador',
      jogadorAtual: 'jogador1',
      estado: 'a-jogar',
      jogadasValidas: [],
      ultimaJogada: null,
      pedrasCapturadas: { pretas: 0, brancas: 0 },
    };
    const client = new FakeClient(null, { assisted: true });
    const adapter = new AtariGoV1Adapter({ client });

    const response = await adapter.compute(buildRequest(noMovesState));

    expect(response.bestMove).toBeNull();
    expect(response.topMoves).toEqual([]);
    expect(response.criticalThreats).toEqual([]);
    expect(response.turningPoints).toEqual([]);
    expect(response.explainText).toContain('Sem jogadas válidas');
    expect(response.warnings).toBeUndefined();
    expect(response.hintEngine.assisted).toBe(false);
    expect(client.lastOverrides).toBeUndefined();
  });

  test('A8 leaves a capture at I8 after A9, B9, I9, H9; no defence is taught', async () => {
    const state = [
      { linha: 0, coluna: 0 }, { linha: 0, coluna: 1 },
      { linha: 0, coluna: 8 }, { linha: 0, coluna: 7 },
    ].reduce(colocarPedra, criarEstadoInicial('vs-computador', 'crjm-2027'));
    const a8 = { linha: 1, coluna: 0 };
    const i8 = { linha: 1, coluna: 8 };
    expect(colocarPedra(colocarPedra(state, a8), i8).estado).toBe('vitoria-jogador2');
    for (const move of state.jogadasValidas) {
      const next = colocarPedra(state, move);
      expect([a8, i8].some((reply) => colocarPedra(next, reply).estado === 'vitoria-jogador2')).toBe(true);
    }

    const adapter = new AtariGoV1Adapter({ client: new FakeClient(9) });
    const response = await adapter.compute(buildRequest(state));
    expect(response.forcedLoss).toBe(true);
    expect(response.bestMove).toBeNull();
    expect(response.topMoves).toEqual([]);
    expect(response.criticalThreats?.[0]?.counterMove).toBeUndefined();
    expect(response.turningPoints).toEqual([]);
    expect(response.explainText).toBe('Nenhuma jogada impede a captura adversária no próximo turno.');
    expect(getSuggestedAction(response, 'H3')).toBe('Identifica as liberdades dos grupos ameaçados e revê como chegaste a esta posição.');
  });

  test('uses a verified defence when the engine recommendation leaves a capture', async () => {
    const state = [
      { linha: 0, coluna: 0 }, { linha: 0, coluna: 1 },
    ].reduce(colocarPedra, criarEstadoInicial('vs-computador', 'crjm-2027'));
    const adapter = new AtariGoV1Adapter({ client: new FakeClient(40) });
    const response = await adapter.compute(buildRequest(state));
    const a8 = { linha: 1, coluna: 0 };
    expect(response.forcedLoss).toBe(false);
    expect(response.bestMove).toEqual(a8);
    expect(response.criticalThreats?.[0]?.counterMove).toEqual(a8);
  });
  test('emits critical threat and turning point when opponent has immediate capture', async () => {
    const state = criarEstadoInicial('vs-computador');
    state.tabuleiro[0]![0] = 'preta';
    state.tabuleiro[1]![0] = 'branca';
    state.jogadorAtual = 'jogador1';
    state.jogadasValidas = calcularJogadasValidas(state.tabuleiro, state.jogadorAtual);

    const adapter = new AtariGoV1Adapter({ client: new FakeClient(1) });
    const response = await adapter.compute(buildRequest(state));

    expect(response.criticalThreats?.length).toBe(1);
    expect(response.criticalThreats?.[0]?.id).toBe('opponent-immediate-capture');
    expect(response.criticalThreats?.[0]?.counterMove).toEqual({ linha: 0, coluna: 1 });
    expect(response.turningPoints?.length).toBe(1);
    expect(response.turningPoints?.[0]?.patternId).toBe('TP-ATARI-DEFENSE');
    expect(response.pedagogy?.hintLevelSuggested).toBe('H3');
  });

  test.each(['jogador1', 'jogador2'] as const)('explains an immediate win for %s despite own atari', async (player) => {
    const state = mutualAtari(player);
    expect(state.jogadorAtual).toBe(player);
    const opponent = player === 'jogador1' ? 'jogador2' : 'jogador1';
    const threats: AtariGoState = {
      ...state,
      jogadorAtual: opponent,
      jogadasValidas: calcularJogadasValidas(state.tabuleiro, opponent, state.rulesVersion),
    };
    const winningMove = { linha: 8, coluna: 7 };
    expect(colocarPedra(threats, { linha: 0, coluna: 1 }).estado).toBe(`vitoria-${opponent}`);
    expect(colocarPedra(state, winningMove).estado).toBe(`vitoria-${player}`);

    const adapter = new AtariGoV1Adapter({ client: new FakeClient(79) });
    const response = await adapter.compute(buildRequest(state));

    expect(response.bestMove).toEqual(winningMove);
    expect(response.bestMoveWinsImmediately).toBe(true);
    expect(response.explainText).toBe('Esta jogada ocupa a última liberdade de um grupo adversário. A primeira captura vence a partida.');
    expect(getSuggestedAction(response, 'H3')).toBe('Confirma que a interseção destacada é a última liberdade do grupo adversário. Joga aí para capturar e vencer.');
    expect(response.criticalThreats).toEqual([]);
    expect(response.pedagogy?.aeCompetency).toContain('captura imediata');
    expect(response.turningPoints).toEqual([{
      ply: player === 'jogador1' ? 5 : 6,
      playedMove: winningMove,
      bestMove: winningMove,
      explanation: 'Esta captura dá a vitória imediata.',
      patternId: 'TP-ATARI-CAPTURE',
    }]);
  });

  test('does not describe a defensive selection as a win when only an alternative captures', async () => {
    const adapter = new AtariGoV1Adapter({ client: new FakeClient(1) });
    const response = await adapter.compute(buildRequest(mutualAtari('jogador1')));

    expect(response.bestMoveWinsImmediately).toBe(false);
    expect(response.topMoves[1]?.move).toEqual({ linha: 8, coluna: 7 });
    expect(response.criticalThreats?.[0]?.id).toBe('opponent-immediate-capture');
    expect(response.turningPoints?.[0]?.patternId).toBe('TP-ATARI-DEFENSE');
  });

  test('maps core levels to legacy difficulty buckets', () => {
    expect(mapLevelToLegacyDifficulty(1)).toBe('easy');
    expect(mapLevelToLegacyDifficulty(2)).toBe('medium');
    expect(mapLevelToLegacyDifficulty(3)).toBe('hard');
    expect(mapLevelToLegacyDifficulty(4)).toBe('very-hard');
    expect(mapLevelToLegacyDifficulty(5)).toBe('very-hard');
  });

  test('forwards separated difficulty buckets for competitive N2 and N3', async () => {
    const state = criarEstadoInicial('vs-computador');
    const client = new CapturingClient();
    const adapter = new AtariGoV1Adapter({ client });

    await adapter.compute({ ...buildRequest(state, 2), mode: 'competitive' });
    expect(client.lastDifficulty).toBe('medium');

    await adapter.compute({ ...buildRequest(state, 3), mode: 'competitive' });
    expect(client.lastDifficulty).toBe('hard');
  });

  test('forwards optional seed and time budget to the AI client', async () => {
    const state = criarEstadoInicial('vs-computador');
    const client = new FakeClient(40, { usedWasm: true });
    const adapter = new AtariGoV1Adapter({ client });

    await adapter.compute({
      ...buildRequest(state, 5),
      seed: 20260406,
      timeBudgetMs: 4321,
    });

    expect(client.lastOverrides).toEqual({
      seed: 20260406,
      timeBudgetMs: 4321,
      level: 5,
    });
  });

  test('uses the common level budget when no override is supplied', async () => {
    const client = new FakeClient(0);
    const adapter = new AtariGoV1Adapter({ client });

    await adapter.compute(buildRequest(criarEstadoInicial('vs-computador'), 5));

    expect(client.lastOverrides?.timeBudgetMs).toBe(2000);
  });
});

describe('AtariGoV1Adapter — identificação do motor e nível efetivo da dica', () => {
  test.each([1, 2] as const)('no N%i a dica aguarda o worker e usa o nível e orçamento N3', async (level) => {
    const client = new FakeClient(40, { usedWasm: true });
    const readiness = Promise.withResolvers<void>();
    const adapter = new AtariGoV1Adapter({
      client: Object.assign(client, { waitForLocalReady: () => readiness.promise }),
    });
    const pending = adapter.compute(buildRequest(criarEstadoInicial('vs-computador'), level));
    expect(client.lastOverrides).toBeUndefined();
    readiness.resolve();
    const hint = await pending;

    expect(client.lastOverrides).toMatchObject({ level: 3, timeBudgetMs: 500 });
    expect(hint.hintEngine).toMatchObject({ requestedLevel: level, effectiveLevel: 3, engine: 'rust-wasm' });
  });

  test('dica WASM no nível efetivo 5 (tutor limitado a N5 num jogo N6) identifica o nível', async () => {
    const client = new FakeClient(40, {
      usedWasm: true, lastEngine: 'rust-wasm', effectiveLevel: 5, assisted: false,
    });
    const adapter = new AtariGoV1Adapter({ client });
    const response = await adapter.compute({
      ...buildRequest(criarEstadoInicial('vs-computador')), mode: 'tutor', level: 6,
    });

    expect(response.hintEngine).toEqual({
      engine: 'rust-wasm', requestedLevel: 6, effectiveLevel: 5, assisted: false,
    });
    expect(response.stats.engine).toBe('rust-wasm');
    expect(response.warnings).toBeUndefined();
    expect(client.lastOverrides?.level).toBe(5);
  });

  test('cancelar durante o arranque impede o envio da dica obsoleta', async () => {
    const client = new FakeClient(40, { usedWasm: true });
    const readiness = Promise.withResolvers<void>();
    const adapter = new AtariGoV1Adapter({
      client: Object.assign(client, { waitForLocalReady: () => readiness.promise }),
    });
    const pending = adapter.compute(buildRequest(criarEstadoInicial('vs-computador')));
    adapter.cancel();
    readiness.resolve();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(client.lastOverrides).toBeUndefined();
  });

  test('dica TS sem prova é identificada como assistida (sem crédito de nível)', async () => {
    const client = new FakeClient(40, { lastEngine: 'ts-fallback', effectiveLevel: 3 });
    const adapter = new AtariGoV1Adapter({ client });
    const response = await adapter.compute(buildRequest(criarEstadoInicial('vs-computador'), 3));

    expect(response.hintEngine.assisted).toBe(true);
    expect(response.hintEngine.engine).toBe('ts-fallback');
    expect(response.hintEngine.effectiveLevel).toBe(3);
    expect(response.warnings).toHaveLength(1);
    expect(getAtariGoHintEngineLabel(response.hintEngine)).toBe('Treino assistido (sem crédito de nível)');
  });

  test('uma dica TS com prova mantém a identificação do motor TS', async () => {
    const client = new FakeClient(40, { lastEngine: 'ts-fallback', effectiveLevel: 3, assisted: false });
    const hint = await new AtariGoV1Adapter({ client }).compute(buildRequest(criarEstadoInicial('vs-computador'), 3));
    expect(getAtariGoHintEngineLabel(hint.hintEngine)).toBe('TS fallback');
  });

  test('sem métricas de nível, assume o nível pedido; a versão de regras chega ao cliente', async () => {
    let seen: AtariGoState | null = null;
    const client: AtariGoV1Client = {
      metrics: { isThinking: false, lastTimeMs: 1, usedWasm: true },
      async getBestMove(state) {
        seen = state;
        return 40;
      },
      cancel() {},
      terminate() {},
    };
    const adapter = new AtariGoV1Adapter({ client });
    const state = criarEstadoInicial('vs-computador', 'crjm-2027');
    const response = await adapter.compute(buildRequest(state, 4));

    expect(seen!.rulesVersion).toBe('crjm-2027');
    expect(response.hintEngine).toMatchObject({ effectiveLevel: 4, assisted: false, engine: 'rust-wasm' });
  });

  test('estado terminal nunca produz coordenadas de dica', async () => {
    const base = criarEstadoInicial('vs-computador', 'crjm-2027');
    for (const estado of ['vitoria-jogador1', 'vitoria-jogador2', 'empate'] as const) {
      const terminal: AtariGoState = { ...base, estado, jogadasValidas: [] };
      const adapter = new AtariGoV1Adapter({ client: new FakeClient(null) });
      const response = await adapter.compute(buildRequest(terminal, 3));
      expect(response.bestMove).toBeNull();
      expect(response.topMoves).toEqual([]);
      expect(response.criticalThreats).toEqual([]);
      expect(response.turningPoints).toEqual([]);
    }
  });
});
