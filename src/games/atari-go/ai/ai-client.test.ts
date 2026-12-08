import { describe, expect, spyOn, test } from 'bun:test';
import { afterEach } from 'bun:test';
import { criarEstadoInicial, isJogadaValida } from '../logic';
import { REGRAS_CRJM_2027 } from '../types';
import type { AIRequest, AIResponse } from './types';
import { decideAiMove } from './play-move';
import {
  AtariGoAIClient,
  SERVER_AI_TOTAL_TIMEOUT_MS,
  SERVER_AI_WITH_FALLBACK_TIMEOUT_MS,
  idxToPos,
} from './ai-client';

function makeFetchMock(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
): {
  fetchFn: typeof fetch;
  calls: string[];
  bodies: string[];
} {
  const calls: string[] = [];
  const bodies: string[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    if (typeof init?.body === 'string') bodies.push(init.body);
    return handler(url, init);
  }) as typeof fetch;
  return { fetchFn, calls, bodies };
}

function serverOkFetch(move: number) {
  return makeFetchMock((url) => {
    if (url.endsWith('/health')) {
      return Response.json({ status: 'ok', model: 'runs/az-v1/best.pt', device: 'cuda' });
    }
    return Response.json({
      move,
      value: 0.12,
      topMoves: [{ move, prior: 0.4, visits: 250 }],
      stats: { sims: 400, elapsedMs: 480, engine: 'server-nn' },
    });
  });
}

describe('AtariGoAIClient — nível 6 (servidor) e fallback', () => {
  test('nível 6 usa a jogada do servidor e regista engine server-nn', async () => {
    const { fetchFn, calls, bodies } = serverOkFetch(40);
    const client = new AtariGoAIClient({ disableWorker: true, serverFetch: fetchFn });

    const state = criarEstadoInicial('vs-computador');
    state.ultimaJogada = { linha: 1, coluna: 2 };
    const move = await client.getBestMove(state, 'very-hard', { level: 6, seed: 7 });

    expect(move).toBe(40);
    expect(client.metrics.lastEngine).toBe('server-nn');
    expect(client.metrics.lastStats?.nodes).toBe(400);
    // Um único POST /move: sem health sequencial por lance e sem seed.
    expect(calls).toEqual(['/api/ai/atari-go/move']);
    const body = JSON.parse(bodies.at(-1)!);
    expect(body.lastMove).toBe(11);
    expect('seed' in body).toBe(false);
    expect('rulesVersion' in body).toBe(false);
    expect(Object.keys(body).sort()).toEqual(['board', 'lastMove', 'timeBudgetMs', 'toPlay']);
    client.terminate();
  });

  test('nível 6 com fetch a falhar cai silenciosamente no caminho local (N5)', async () => {
    const { fetchFn } = makeFetchMock(() => {
      throw new Error('ECONNREFUSED');
    });
    const client = new AtariGoAIClient({ disableWorker: true, serverFetch: fetchFn });

    const state = criarEstadoInicial('vs-computador');
    const move = await client.getBestMove(state, 'very-hard', { level: 6, seed: 7 });

    expect(move).not.toBeNull();
    expect(isJogadaValida(state, idxToPos(move!))).toBe(true);
    expect(client.metrics.lastEngine).toBe('ts-fallback');
    client.terminate();
  });

  test('nível 6 com 503 do servidor cai no caminho local (um único /move, sem health)', async () => {
    const { fetchFn, calls } = makeFetchMock(() =>
      Response.json({ error: 'ai-service-unavailable' }, { status: 503 }),
    );
    const client = new AtariGoAIClient({ disableWorker: true, serverFetch: fetchFn });

    const state = criarEstadoInicial('vs-computador');
    const move = await client.getBestMove(state, 'very-hard', { level: 6, seed: 11 });

    expect(move).not.toBeNull();
    expect(isJogadaValida(state, idxToPos(move!))).toBe(true);
    expect(client.metrics.lastEngine).toBe('ts-fallback');
    expect(calls).toEqual(['/api/ai/atari-go/move']);
    client.terminate();
  });

  test('nível 6 com jogada ilegal do servidor cai no caminho local', async () => {
    const state = criarEstadoInicial('vs-computador');
    state.tabuleiro[4]![4] = 'preta'; // 40 fica ocupada -> ilegal
    state.jogadasValidas = state.jogadasValidas.filter(
      (p) => !(p.linha === 4 && p.coluna === 4),
    );

    const { fetchFn } = serverOkFetch(40);
    const client = new AtariGoAIClient({ disableWorker: true, serverFetch: fetchFn });

    const move = await client.getBestMove(state, 'very-hard', { level: 6, seed: 3 });

    expect(move).not.toBeNull();
    expect(move).not.toBe(40);
    expect(isJogadaValida(state, idxToPos(move!))).toBe(true);
    expect(client.metrics.lastEngine).toBe('ts-fallback');
    client.terminate();
  });

  test('cancelamento durante o fetch N6 aborta o pedido e não inicia fallback tardio', async () => {
    let aborted = false;
    const fetchFn = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          aborted = true;
          reject(new DOMException('cancelled', 'AbortError'));
        });
      })) as typeof fetch;
    const client = new AtariGoAIClient({ disableWorker: true, serverFetch: fetchFn });
    const pending = client.getBestMove(criarEstadoInicial('vs-computador'), 'very-hard', {
      level: 6,
    });

    client.cancel();

    expect(await pending).toBeNull();
    expect(aborted).toBe(true);
    expect(client.metrics.lastEngine).toBeUndefined();
    client.terminate();
  });

  test('timeout total reserva o orçamento completo para o fallback N5', () => {
    expect(SERVER_AI_WITH_FALLBACK_TIMEOUT_MS).toBeGreaterThanOrEqual(
      SERVER_AI_TOTAL_TIMEOUT_MS + 2000 + 500,
    );
  });

  test('níveis 1..5 nunca contactam o servidor', async () => {
    const { fetchFn, calls } = serverOkFetch(40);
    const client = new AtariGoAIClient({ disableWorker: true, serverFetch: fetchFn });

    const state = criarEstadoInicial('vs-computador');
    const move = await client.getBestMove(state, 'hard', { level: 5, seed: 1 });

    expect(move).not.toBeNull();
    expect(isJogadaValida(state, idxToPos(move!))).toBe(true);
    expect(calls.length).toBe(0);
    client.terminate();
  });
});

const TS_ONLY = { disableWorker: true } as const;

describe('AtariGoAIClient — regras versionadas e metadados do servidor (N6)', () => {
  const modelHash = 'a27901ef01499da222ebe4ef5b4b4323bb5711088e8bcb6a63ac6dc3ce17d651';
  function modernServer(move: number, stats: Record<string, unknown> = {}) {
    return makeFetchMock(() =>
      Response.json({
        move,
        value: 0.2,
        topMoves: [],
        stats: {
          sims: 321,
          elapsedMs: 410,
          engine: 'server-nn',
          rulesVersion: REGRAS_CRJM_2027,
          device: 'cuda',
          deviceName: 'NVIDIA GeForce RTX 5070 Ti',
          modelHash,
          ...stats,
        },
      }),
    );
  }

  test('estado crjm-2027 envia rulesVersion e a UI recebe device/modelHash reais da resposta', async () => {
    const { fetchFn, calls, bodies } = modernServer(40);
    const client = new AtariGoAIClient({ ...TS_ONLY, serverFetch: fetchFn });
    const state = criarEstadoInicial('vs-computador', REGRAS_CRJM_2027);

    const outcome = await client.getMove(state, 'very-hard', { level: 6, seed: 99 });

    expect(calls).toEqual(['/api/ai/atari-go/move']);
    const body = JSON.parse(bodies[0]!);
    expect(body.rulesVersion).toBe(REGRAS_CRJM_2027);
    expect('seed' in body).toBe(false);
    expect(outcome).toEqual({
      move: 40,
      engine: 'server-nn',
      effectiveLevel: 6,
      assisted: false,
      device: 'cuda',
      deviceName: 'NVIDIA GeForce RTX 5070 Ti',
      modelHash,
    });
    expect(client.metrics.deviceName).toBe('NVIDIA GeForce RTX 5070 Ti');
    expect(client.metrics.modelHash).toBe(modelHash);
    expect(client.metrics.effectiveLevel).toBe(6);
    client.terminate();
  });

  test('metadados em falta ou desmedidos impedem o crédito de Mestre', async () => {
    const { fetchFn } = modernServer(40, { device: undefined, deviceName: 42, modelHash: 'x'.repeat(500) });
    const client = new AtariGoAIClient({ ...TS_ONLY, serverFetch: fetchFn });
    const outcome = await client.getMove(
      criarEstadoInicial('vs-computador', REGRAS_CRJM_2027),
      'very-hard',
      { level: 6 },
    );
    expect(outcome?.engine).toBe('ts-fallback');
    expect(outcome?.assisted).toBe(true);
    expect(outcome?.effectiveLevel).toBe(5);
    expect(outcome?.device).toBeUndefined();
    expect(outcome?.deviceName).toBeUndefined();
    expect(outcome?.modelHash).toBeUndefined();
    client.terminate();
  });

  test('servidor que não confirma crjm-2027 não é creditado como N6: recuo identificado N5 assistido', async () => {
    const { fetchFn } = modernServer(40, { rulesVersion: 'legacy' });
    const client = new AtariGoAIClient({ ...TS_ONLY, serverFetch: fetchFn });
    const state = criarEstadoInicial('vs-computador', REGRAS_CRJM_2027);

    const outcome = await client.getMove(state, 'very-hard', { level: 6 });

    expect(outcome).not.toBeNull();
    expect(outcome!.engine).toBe('ts-fallback');
    expect(outcome!.effectiveLevel).toBe(5);
    expect(outcome!.assisted).toBe(true);
    client.terminate();
  });

  test('legado sem versão aceita resposta sem eco de versão', async () => {
    const { fetchFn } = makeFetchMock(() =>
      Response.json({ move: 40, stats: { sims: 10, engine: 'server-nn' } }),
    );
    const client = new AtariGoAIClient({ ...TS_ONLY, serverFetch: fetchFn });
    expect(await client.getBestMove(criarEstadoInicial('vs-computador'), 'very-hard', { level: 6 })).toBe(40);
    client.terminate();
  });

  test('recuo do N6 por 503, timeout e 429 identifica nível efetivo 5 (TS: assistido)', async () => {
    for (const status of [503, 429]) {
      const { fetchFn } = makeFetchMock(() => Response.json({ error: 'x' }, { status }));
      const client = new AtariGoAIClient({ ...TS_ONLY, serverFetch: fetchFn });
      const outcome = await client.getMove(criarEstadoInicial('vs-computador'), 'very-hard', { level: 6, seed: 4 });
      expect(outcome?.effectiveLevel).toBe(5);
      expect(outcome?.assisted).toBe(true);
      expect(client.metrics.effectiveLevel).toBe(5);
      client.terminate();
    }
    const slow = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('timeout', 'TimeoutError')));
      })) as typeof fetch;
    const client = new AtariGoAIClient({ ...TS_ONLY, serverFetch: slow, serverTimeoutMs: 120 });
    const outcome = await client.getMove(criarEstadoInicial('vs-computador'), 'very-hard', { level: 6, seed: 4 });
    expect(outcome?.effectiveLevel).toBe(5);
    expect(outcome?.assisted).toBe(true);
    client.terminate();
  });

  test('níveis 1..5 sem WASM identificam o nível pedido e marcam Treino assistido (sem prova TS)', async () => {
    for (const level of [1, 2, 3, 4, 5] as const) {
      const client = new AtariGoAIClient(TS_ONLY);
      const outcome = await client.getMove(criarEstadoInicial('vs-computador'), 'hard', { level, seed: 3 });
      expect(outcome?.engine).toBe('ts-fallback');
      expect(outcome?.effectiveLevel).toBe(level);
      expect(outcome?.assisted).toBe(true);
      client.terminate();
    }
  });

  test('estado terminal nunca produz coordenadas nem contacta o servidor, em nenhum nível', async () => {
    const { fetchFn, calls } = modernServer(40);
    const base = criarEstadoInicial('vs-computador', REGRAS_CRJM_2027);
    for (const estado of ['vitoria-jogador1', 'vitoria-jogador2', 'empate'] as const) {
      const terminal = { ...base, estado, jogadasValidas: [] };
      for (const level of [1, 2, 3, 4, 5, 6] as const) {
        const client = new AtariGoAIClient({ ...TS_ONLY, serverFetch: fetchFn });
        expect(await client.getBestMove(terminal, 'very-hard', { level })).toBeNull();
        expect(client.metrics.isThinking).toBe(false);
        client.terminate();
      }
    }
    expect(calls.length).toBe(0);
  });

  test('servidor que devolve lance num estado terminal é ignorado (nunca chega a ser perguntado)', async () => {
    const { fetchFn, calls } = serverOkFetch(40);
    const client = new AtariGoAIClient({ ...TS_ONLY, serverFetch: fetchFn });
    const terminal = { ...criarEstadoInicial('vs-computador'), estado: 'empate' as const, jogadasValidas: [] };
    expect(await client.getMove(terminal, 'very-hard', { level: 6 })).toBeNull();
    expect(calls).toEqual([]);
    client.terminate();
  });
});

// ---------------------------------------------------------------------------
// Worker real simulado: nível 1..5 efetivo, WASM, cancelamento e reinício.
// ---------------------------------------------------------------------------

class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((event: MessageEvent<AIResponse>) => void) | null = null;
  onerror: (() => void) | null = null;
  posted: AIRequest[] = [];
  onPost?: (message: AIRequest) => void;
  terminated = false;
  constructor(readonly url: URL | string, readonly options?: unknown) {
    FakeWorker.instances.push(this);
  }
  postMessage(message: AIRequest): void {
    this.posted.push(message);
    this.onPost?.(message);
  }
  terminate(): void {
    this.terminated = true;
  }
  emit(message: AIResponse): void {
    this.onmessage?.({ data: message } as MessageEvent<AIResponse>);
  }
}

describe('AtariGoAIClient — worker (níveis reais, cancelamento, reinício)', () => {
  const RealWorker = globalThis.Worker;
  afterEach(() => {
    globalThis.Worker = RealWorker;
    FakeWorker.instances = [];
  });
  function install(): void {
    FakeWorker.instances = [];
    globalThis.Worker = FakeWorker as unknown as typeof Worker;
  }
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  const game = criarEstadoInicial('vs-computador');

  test('o arranque a frio fica fora do watchdog de uma jogada local', async () => {
    install();
    const client = new AtariGoAIClient();
    const worker = FakeWorker.instances[0]!;
    worker.onPost = (request) => {
      if (request.type === 'choose') {
        worker.emit({ type: 'result', id: request.id, move: 40, elapsedMs: 1, usedWasm: true, level: 1 });
      }
    };

    try {
      const pending = decideAiMove({ client, state: game, difficulty: 'easy', level: 1, timeBudgetMs: 100, maxWaitMs: 10 });
      await Bun.sleep(40);
      expect(worker.posted).toHaveLength(0);
      worker.emit({ type: 'ready', usedWasm: true });

      expect(await pending).toMatchObject({ move: 40, path: 'engine', engine: 'rust-wasm' });
      expect(worker.posted[0]).toMatchObject({ timeBudgetMs: 100, coreLevel: 1 });
    } finally {
      client.terminate();
    }
  });

  test('o arranque sem resposta acaba em recuo TS sem lançar pesquisa no worker', async () => {
    install();
    const fastStartupTimer = new Proxy(globalThis.setTimeout, {
      apply(target, receiver, args) {
        if (args[1] === 1000) args[1] = 0;
        return Reflect.apply(target, receiver, args);
      },
    });
    const timer = spyOn(globalThis, 'setTimeout').mockImplementation(fastStartupTimer);
    const client = new AtariGoAIClient();
    const worker = FakeWorker.instances[0]!;
    try {
      const decision = await decideAiMove({
        client, state: game, difficulty: 'easy', level: 1, timeBudgetMs: 100, maxWaitMs: 500,
      });
      expect(decision).toMatchObject({ path: 'engine', engine: 'ts-fallback', assisted: true });
      expect(worker.posted).toHaveLength(0);
      expect(worker.terminated).toBe(true);
      expect(timer.mock.calls.some(([, delay]) => delay === 1000)).toBe(true);
    } finally {
      client.terminate();
      timer.mockRestore();
    }
  });

  test('cancelar quando chega a prontidão não envia a jogada obsoleta', async () => {
    install();
    const client = new AtariGoAIClient();
    const worker = FakeWorker.instances[0]!;
    try {
      const pending = decideAiMove({ client, state: game, difficulty: 'easy', level: 1, timeBudgetMs: 100, maxWaitMs: 350 });
      worker.emit({ type: 'ready', usedWasm: true });
      client.cancel();
      expect(await pending).toBeNull();
      expect(worker.posted).toHaveLength(0);
      expect(client.metrics.lastEngine).toBeUndefined();
    } finally {
      client.terminate();
    }
  });

  test('N6 inicia o pedido remoto sem aguardar um worker frio', async () => {
    install();
    const { fetchFn, calls } = serverOkFetch(40);
    const client = new AtariGoAIClient({ serverFetch: fetchFn });
    const worker = FakeWorker.instances[0]!;
    try {
      const pending = decideAiMove({
        client, state: game, difficulty: 'very-hard', level: 6, timeBudgetMs: 2000, maxWaitMs: 5000,
      });
      expect(calls).toEqual(['/api/ai/atari-go/move']);
      expect(await pending).toMatchObject({ engine: 'server-nn' });
      expect(worker.posted).toHaveLength(0);
      expect(client.ready).toBe(false);
    } finally {
      client.terminate();
    }
  });

  test('cancelar a jogada N6 em curso não produz um recuo TS obsoleto', async () => {
    install();
    const { fetchFn } = makeFetchMock((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError')), { once: true });
    }));
    const client = new AtariGoAIClient({ serverFetch: fetchFn });
    try {
      const pending = decideAiMove({
        client, state: game, difficulty: 'very-hard', level: 6, timeBudgetMs: 2000, maxWaitMs: 5000,
      });
      client.cancel();
      expect(await pending).toBeNull();
      expect(client.metrics.lastEngine).toBeUndefined();
      expect(FakeWorker.instances[0]?.posted).toHaveLength(0);
    } finally {
      client.terminate();
    }
  });

  test('URL de produção versionada e níveis 1..5 reais no pedido (nunca o preset legado)', async () => {
    install();
    const client = new AtariGoAIClient();
    const worker = FakeWorker.instances[0]!;
    // O caminho do worker vem de `atariGoWorkerPath` (build; sem `dist/` é o legado).
    expect(worker.url.toString()).toMatch(/\/ai\/atari-go\/(?:[a-f0-9]{64}\/)?atari-go\.worker\.js$/);
    expect(worker.options).toEqual({ type: 'module' });
    for (const level of [1, 2, 3, 4, 5] as const) {
      const state = criarEstadoInicial('vs-computador', REGRAS_CRJM_2027);
      const pending = client.getMove(state, 'easy', { level, timeBudgetMs: 77, seed: 5 });
      await flush();
      const request = worker.posted.at(-1)!;
      expect(request.type === 'choose' && request.coreLevel).toBe(level);
      expect(request.type === 'choose' && request.timeBudgetMs).toBe(77);
      expect(request.type === 'choose' && request.state.rulesVersion).toBe(REGRAS_CRJM_2027);
      worker.emit({ type: 'result', id: (request as { id: number }).id, move: 40, elapsedMs: 10, usedWasm: true, level });
      const outcome = await pending;
      expect(outcome).toEqual({ move: 40, engine: 'rust-wasm', effectiveLevel: level, assisted: false });
    }
    client.terminate();
  });

  test('N6 com recuo pede ao worker o nível 5 com o orçamento do N5', async () => {
    install();
    const { fetchFn } = makeFetchMock(() => Response.json({ error: 'x' }, { status: 503 }));
    const client = new AtariGoAIClient({ serverFetch: fetchFn });
    const worker = FakeWorker.instances[0]!;
    const pending = client.getMove(criarEstadoInicial('vs-computador'), 'very-hard', { level: 6, timeBudgetMs: 2000 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const request = worker.posted.at(-1)!;
    expect(request.type === 'choose' && request.coreLevel).toBe(5);
    expect(request.type === 'choose' && request.timeBudgetMs).toBe(2000);
    worker.emit({ type: 'result', id: (request as { id: number }).id, move: 40, elapsedMs: 5, usedWasm: true, level: 5 });
    expect(await pending).toEqual({ move: 40, engine: 'rust-wasm', effectiveLevel: 5, assisted: false });
    client.terminate();
  });

  test('cancelar um lance em curso termina o worker, reinicia-o e ignora o resultado tardio', async () => {
    install();
    const client = new AtariGoAIClient();
    const first = FakeWorker.instances[0]!;
    const pending = client.getMove(criarEstadoInicial('vs-computador'), 'hard', { level: 3 });
    await flush();
    const staleId = (first.posted.at(-1) as { id: number }).id;

    client.cancel();
    await expect(pending).rejects.toThrow('cancelled');
    expect(first.terminated).toBe(true);
    expect(FakeWorker.instances.length).toBe(2);

    // O resultado do worker antigo (se chegasse) não pode afetar o novo jogo.
    first.emit({ type: 'result', id: staleId, move: 40, elapsedMs: 1, usedWasm: true, level: 3 });

    const second = FakeWorker.instances[1]!;
    const next = client.getMove(criarEstadoInicial('vs-computador'), 'hard', { level: 3 });
    await flush();
    expect(second.posted.length).toBe(1);
    const id = (second.posted[0] as { id: number }).id;
    second.emit({ type: 'result', id, move: 41, elapsedMs: 1, usedWasm: true, level: 3 });
    expect((await next)?.move).toBe(41);
    client.terminate();
    expect(second.terminated).toBe(true);
    expect(FakeWorker.instances.length).toBe(2);
  });

  test('cancelar sem lance em curso não reinicia o worker', () => {
    install();
    const client = new AtariGoAIClient();
    client.cancel();
    expect(FakeWorker.instances.length).toBe(1);
    expect(FakeWorker.instances[0]!.terminated).toBe(false);
    client.terminate();
  });

  test('terminate() não recria o worker', async () => {
    install();
    const client = new AtariGoAIClient();
    const pending = client.getMove(criarEstadoInicial('vs-computador'), 'hard', { level: 2 });
    await flush();
    client.terminate();
    await expect(pending).rejects.toThrow('cancelled');
    expect(FakeWorker.instances.length).toBe(1);
  });

  test('erro do worker, jogada ilegal do WASM e lance null respondem com identificação honesta', async () => {
    install();
    const client = new AtariGoAIClient();
    const worker = FakeWorker.instances[0]!;
    const state = criarEstadoInicial('vs-computador');
    state.tabuleiro[4]![4] = 'preta';
    state.jogadasValidas = state.jogadasValidas.filter((p) => !(p.linha === 4 && p.coluna === 4));

    // 1) erro do worker → política TS assistida
    let pending = client.getMove(state, 'hard', { level: 4, seed: 1 });
    await flush();
    worker.emit({ type: 'error', id: (worker.posted.at(-1) as { id: number }).id, message: 'boom' });
    let outcome = await pending;
    expect(outcome?.engine).toBe('ts-fallback');
    expect(outcome?.assisted).toBe(true);
    expect(outcome?.effectiveLevel).toBe(4);
    expect(isJogadaValida(state, idxToPos(outcome!.move))).toBe(true);

    // 2) WASM devolve casa ocupada → TS assistida, nunca a jogada ilegal
    pending = client.getMove(state, 'hard', { level: 5, seed: 1 });
    await flush();
    worker.emit({ type: 'result', id: (worker.posted.at(-1) as { id: number }).id, move: 40, elapsedMs: 1, usedWasm: true, level: 5 });
    outcome = await pending;
    expect(outcome?.engine).toBe('ts-fallback');
    expect(outcome?.assisted).toBe(true);
    expect(outcome?.move).not.toBe(40);

    // 3) lance null (sem colocação) → null, sem coordenadas inventadas
    pending = client.getMove(state, 'hard', { level: 5 });
    await flush();
    worker.emit({ type: 'result', id: (worker.posted.at(-1) as { id: number }).id, move: null, elapsedMs: 1, usedWasm: true, level: 5 });
    expect(await pending).toBeNull();
    client.terminate();
  });

  test('falha de carregamento do worker (onerror) resolve pendentes com TS assistida', async () => {
    install();
    const client = new AtariGoAIClient();
    const worker = FakeWorker.instances[0]!;
    const pending = client.getMove(criarEstadoInicial('vs-computador'), 'hard', { level: 2, seed: 8 });
    await flush();
    worker.onerror?.();
    const outcome = await pending;
    expect(client.ready).toBe(true);
    expect(client.metrics.lastEngine).toBe('ts-fallback');
    expect(client.metrics.effectiveLevel).toBe(2);
    expect(outcome?.engine).toBe('ts-fallback');
    expect(outcome?.assisted).toBe(true);
    expect(outcome?.effectiveLevel).toBe(2);
    client.terminate();
  });
});
