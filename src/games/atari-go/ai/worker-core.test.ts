import { describe, expect, test } from 'bun:test';
import { criarEstadoInicial } from '../logic';
import { REGRAS_CRJM_2027 } from '../types';
import { packState, type AIRequest, type AIResponse } from './types';
import { createWorkerCore, resolveWorkerLevel, type AtariGoWasmEngine } from './worker-core';

type Call = [string, ...unknown[]];

function fakeWasm(options: { withRules?: boolean; move?: number; throwOnBest?: boolean } = {}) {
  const calls: Call[] = [];
  const engine: AtariGoWasmEngine = {
    init: (seed) => void calls.push(['init', seed]),
    set_position: (board, toPlay) => void calls.push(['set_position', board.length, toPlay]),
    best_move: (ms, level) => {
      calls.push(['best_move', ms, level]);
      if (options.throwOnBest) throw new Error('wasm trap');
      return options.move ?? 40;
    },
    stats: () => ({ nodes: 1234, depth: 4 }),
  };
  if (options.withRules !== false) {
    engine.set_rules_version = (version) => void calls.push(['set_rules_version', version]);
  }
  return { engine, calls };
}

async function run(
  loadWasm: () => Promise<AtariGoWasmEngine>,
  requests: AIRequest[],
): Promise<AIResponse[]> {
  const out: AIResponse[] = [];
  const core = createWorkerCore({ loadWasm, post: (m) => void out.push(m) });
  await core.ready;
  for (const request of requests) await core.handle(request);
  return out;
}

function choose(
  state = criarEstadoInicial('vs-computador'),
  extra: Partial<Extract<AIRequest, { type: 'choose' }>> = {},
): AIRequest {
  return { type: 'choose', id: 1, state: packState(state), difficulty: 'easy', timeBudgetMs: 60, seed: 9, ...extra };
}

describe('worker Atari Go — WASM com nível real 1..5 e regras versionadas', () => {
  test('cada nível 1..5 chega ao WASM como nível real (nunca o preset legado 1..4)', async () => {
    for (const level of [1, 2, 3, 4, 5] as const) {
      const { engine, calls } = fakeWasm();
      const out = await run(async () => engine, [choose(undefined, { coreLevel: level, difficulty: 'easy' })]);
      expect(calls.find((c) => c[0] === 'best_move')).toEqual(['best_move', 60, level]);
      const result = out.find((m) => m.type === 'result');
      expect(result).toMatchObject({ type: 'result', usedWasm: true, level, move: 40 });
    }
  });

  test('sem coreLevel usa o preset legado (compatibilidade com chamadores antigos)', async () => {
    const { engine, calls } = fakeWasm();
    await run(async () => engine, [choose(undefined, { difficulty: 'very-hard' })]);
    expect(calls.find((c) => c[0] === 'best_move')).toEqual(['best_move', 60, 4]);
    expect(resolveWorkerLevel({ ...(choose() as Extract<AIRequest, { type: 'choose' }>), coreLevel: 5 })).toBe(5);
  });

  test('estado sem versão → set_rules_version(0); crjm-2027 → set_rules_version(1), antes de set_position', async () => {
    const legacy = fakeWasm();
    await run(async () => legacy.engine, [choose(criarEstadoInicial('vs-computador'), { coreLevel: 3 })]);
    const names = legacy.calls.map((c) => c[0]);
    expect(legacy.calls.find((c) => c[0] === 'set_rules_version')).toEqual(['set_rules_version', 0]);
    expect(names.indexOf('set_rules_version')).toBeLessThan(names.indexOf('set_position'));

    const modern = fakeWasm();
    await run(async () => modern.engine, [
      choose(criarEstadoInicial('vs-computador', REGRAS_CRJM_2027), { coreLevel: 3 }),
    ]);
    expect(modern.calls.find((c) => c[0] === 'set_rules_version')).toEqual(['set_rules_version', 1]);
    const modernNames = modern.calls.map((c) => c[0]);
    expect(modernNames.indexOf('set_rules_version')).toBeLessThan(modernNames.indexOf('set_position'));
    expect(modernNames.at(-2)).toBe('set_position');
  });

  test('WASM antigo sem set_rules_version: legado continua no WASM, crjm-2027 recua para TS assistido', async () => {
    const legacyOnly = fakeWasm({ withRules: false });
    const legacy = await run(async () => legacyOnly.engine, [choose(undefined, { coreLevel: 4 })]);
    expect(legacy.find((m) => m.type === 'result')).toMatchObject({ usedWasm: true });

    const old = fakeWasm({ withRules: false });
    const modern = await run(async () => old.engine, [
      choose(criarEstadoInicial('vs-computador', REGRAS_CRJM_2027), { coreLevel: 4 }),
    ]);
    expect(old.calls.some((c) => c[0] === 'best_move')).toBe(false);
    expect(modern.find((m) => m.type === 'result')).toMatchObject({ usedWasm: false, level: 4 });
  });

  test('sem WASM (falha de carregamento) responde a política TS com o nível real e usedWasm=false', async () => {
    const out = await run(async () => { throw new Error('404'); }, [choose(undefined, { coreLevel: 2 })]);
    expect(out[0]).toEqual({ type: 'ready', usedWasm: false });
    const result = out.find((m) => m.type === 'result');
    expect(result).toMatchObject({ usedWasm: false, level: 2 });
    expect((result as { move: number }).move).toBeGreaterThanOrEqual(0);
  });

  test('exceção do WASM a meio recua para TS identificado como não-WASM', async () => {
    const { engine } = fakeWasm({ throwOnBest: true });
    const out = await run(async () => engine, [choose(undefined, { coreLevel: 5 })]);
    expect(out.find((m) => m.type === 'result')).toMatchObject({ usedWasm: false, level: 5 });
  });

  test('crjm-2027 com reserva esgotada devolve move=null sem consultar o WASM', async () => {
    // 40 pedras pretas no tabuleiro, vez das pretas.
    const state = criarEstadoInicial('vs-computador', REGRAS_CRJM_2027);
    let placed = 0;
    for (let l = 0; l < 9 && placed < 40; l++) {
      for (let c = 0; c < 9 && placed < 40; c++) {
        state.tabuleiro[l]![c] = (l + c) % 2 === 0 ? 'preta' : 'vazia';
        if ((l + c) % 2 === 0) placed += 1;
      }
    }
    expect(placed).toBe(40);
    const { engine, calls } = fakeWasm();
    const out = await run(async () => engine, [choose(state, { coreLevel: 5 })]);
    expect(calls.some((c) => c[0] === 'best_move')).toBe(false);
    expect(out.find((m) => m.type === 'result')).toMatchObject({ move: null });
  });

  test('o WASM devolve -1 (sem lance) → move=null; mensagens de cancel são ignoradas', async () => {
    const { engine } = fakeWasm({ move: -1 });
    const out = await run(async () => engine, [choose(undefined, { coreLevel: 3 }), { type: 'cancel', id: 1 }]);
    expect(out.filter((m) => m.type === 'result')).toHaveLength(1);
    expect(out.find((m) => m.type === 'result')).toMatchObject({ move: null, usedWasm: true });
  });
});
