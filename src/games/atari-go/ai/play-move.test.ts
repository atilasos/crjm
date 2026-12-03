import { describe, expect, test } from 'bun:test';
import { colocarPedra, criarEstadoInicial, isJogadaValida } from '../logic';
import { REGRAS_CRJM_2027 } from '../types';
import { AtariGoAIClient, idxToPos } from './ai-client';
import { LevelCreditTracker } from './level-credit';
import { decideAiMove, type AiMoveClient } from './play-move';
import type { AIMoveOutcome } from './types';

const state = criarEstadoInicial('vs-computador', REGRAS_CRJM_2027);

function client(impl: AiMoveClient['getMove']): AiMoveClient & { cancelled: number } {
  const c = {
    cancelled: 0,
    getMove: impl,
    cancel() {
      c.cancelled += 1;
    },
  };
  return c;
}

const base = { state, difficulty: 'hard' as const, timeBudgetMs: 100, maxWaitMs: 80 };
const wasmOutcome = (level: 1 | 2 | 3 | 4 | 5): AIMoveOutcome => ({
  move: 40, engine: 'rust-wasm', effectiveLevel: level, assisted: false,
});

describe('decideAiMove — todos os caminhos de falha recuam para TS assistido', () => {
  test('motor responde: nível efetivo e sem assistência', async () => {
    const decision = await decideAiMove({ ...base, level: 4, client: client(async () => wasmOutcome(4)) });
    expect(decision).toMatchObject({ move: 40, path: 'engine', engine: 'rust-wasm', effectiveLevel: 4, assisted: false });
  });

  test('N6 respondido pela rede carrega os metadados reais', async () => {
    const decision = await decideAiMove({
      ...base, level: 6,
      client: client(async () => ({
        move: 40, engine: 'server-nn', effectiveLevel: 6, assisted: false,
        device: 'cuda', deviceName: 'RTX', modelHash: 'sha256:abc',
      })),
    });
    expect(decision).toMatchObject({ effectiveLevel: 6, device: 'cuda', deviceName: 'RTX', modelHash: 'sha256:abc' });
  });

  test('null do motor → TS no nível pedido, assistido', async () => {
    const decision = await decideAiMove({ ...base, level: 3, client: client(async () => null) });
    expect(decision).toMatchObject({ path: 'fallback-null', engine: 'ts-fallback', effectiveLevel: 3, assisted: true });
    expect(isJogadaValida(state, idxToPos(decision!.move))).toBe(true);
  });

  test('timeout do motor → cancela o cliente, TS assistido', async () => {
    const slow = client(() => new Promise<AIMoveOutcome | null>(() => undefined));
    const decision = await decideAiMove({ ...base, level: 5, client: slow });
    expect(slow.cancelled).toBe(1);
    expect(decision).toMatchObject({ path: 'fallback-timeout', engine: 'ts-fallback', effectiveLevel: 5, assisted: true });
  });

  test('erro do motor → TS assistido', async () => {
    const decision = await decideAiMove({
      ...base, level: 2, client: client(async () => { throw new Error('worker exploded'); }),
    });
    expect(decision).toMatchObject({ path: 'fallback-error', effectiveLevel: 2, assisted: true });
  });

  test('jogada ilegal do motor → TS assistido, nunca a jogada ilegal', async () => {
    const occupied = colocarPedra(state, { linha: 4, coluna: 4 });
    const decision = await decideAiMove({
      ...base, state: occupied, level: 4,
      client: client(async () => wasmOutcome(4)), // 40 = (4,4) ocupada
    });
    expect(decision).toMatchObject({ path: 'fallback-illegal', engine: 'ts-fallback', assisted: true });
    expect(decision!.move).not.toBe(40);
    expect(isJogadaValida(occupied, idxToPos(decision!.move))).toBe(true);
  });

  test('sem cliente (ainda não criado) → TS assistido', async () => {
    const decision = await decideAiMove({ ...base, level: 1, client: null });
    expect(decision).toMatchObject({ effectiveLevel: 1, assisted: true });
  });

  test('N6 que falha por completo regista nível efetivo 5 (nunca 6)', async () => {
    const decision = await decideAiMove({ ...base, level: 6, client: client(async () => null) });
    expect(decision).toMatchObject({ effectiveLevel: 5, assisted: true });
  });

  test('estado terminal ou cancelado não produz lance', async () => {
    const terminal = { ...state, estado: 'empate' as const, jogadasValidas: [] };
    expect(await decideAiMove({ ...base, state: terminal, level: 3, client: client(async () => wasmOutcome(3)) })).toBeNull();
    const cancelled = await decideAiMove({
      ...base, level: 3, client: client(async () => null), isCancelled: () => true,
    });
    expect(cancelled).toBeNull();
  });
});

describe('progresso da partida — mínimo do nível efetivo em todos os caminhos', () => {
  test('N5 com um recuo (null) a meio: sem crédito de nível (assistido)', async () => {
    const tracker = new LevelCreditTracker();
    let call = 0;
    const flaky = client(async () => (++call === 2 ? null : wasmOutcome(5)));
    for (let i = 0; i < 3; i++) {
      const decision = await decideAiMove({ ...base, level: 5, client: flaky });
      tracker.record(decision!);
    }
    expect(tracker.credit()).toBeUndefined();
  });

  test('timeout a meio também retira o crédito', async () => {
    const tracker = new LevelCreditTracker();
    const lateClient = client((() => {
      let n = 0;
      return () => (++n === 3 ? new Promise<AIMoveOutcome | null>(() => undefined) : Promise.resolve(wasmOutcome(5)));
    })());
    for (let i = 0; i < 3; i++) {
      tracker.record((await decideAiMove({ ...base, level: 5, client: lateClient }))!);
    }
    expect(tracker.credit()).toBeUndefined();
  });

  test('N5 → N3 escolhido a meio: credita o menor nível enfrentado (3)', async () => {
    const tracker = new LevelCreditTracker();
    for (const level of [5, 5, 3, 5] as const) {
      tracker.record((await decideAiMove({ ...base, level, client: client(async () => wasmOutcome(level)) }))!);
    }
    expect(tracker.credit()).toBe(3);
  });

  test('cliente real sem WASM nem worker: partida inteira assistida, sem crédito', async () => {
    const real = new AtariGoAIClient({ disableWorker: true });
    const tracker = new LevelCreditTracker();
    let current = criarEstadoInicial('vs-computador', REGRAS_CRJM_2027);
    for (let ply = 0; ply < 8 && current.estado === 'a-jogar'; ply++) {
      const decision = await decideAiMove({
        client: real, state: current, difficulty: 'hard', level: 4, timeBudgetMs: 30, maxWaitMs: 500,
      });
      tracker.record(decision!);
      current = colocarPedra(current, idxToPos(decision!.move));
    }
    expect(tracker.snapshot.moves).toBe(8);
    expect(tracker.snapshot.assisted).toBe(true);
    expect(tracker.credit()).toBeUndefined();
    real.terminate();
  });
});
