import { expect, test } from 'bun:test';
import { criarEstadoInicial, colocarPeca, isJogadaValida, getJogadasValidas } from '../logic';
import { computeFaisca } from './engine';
import type { Jogada, Distancia } from '../types';

test('N2 escolhe a vitória imediata e N1 repete a escolha com a mesma seed', () => {
  const state = criarEstadoInicial();
  state.tabuleiro = state.tabuleiro.map(row => row.map(() => ({ jogador: 'jogador1', distancia: 1, direcao: 'direita' })));
  for (const [row, col] of [[4, 0], [4, 1], [4, 2], [3, 0]] as const) state.tabuleiro[row]![col] = null;
  state.casaObrigatoria = { linha: 4, coluna: 0 };
  const request = { version: '1.0', requestId: 'win', gameId: 'faisca', mode: 'competitive', state, level: 2, seed: 30 } as const;
  const response = computeFaisca(request);
  expect(response.bestMove).toEqual({ casa: { linha: 4, coluna: 0 }, distancia: 1, direcao: 'cima' });
  expect(colocarPeca(state, response.bestMove!).estado).toBe('vitoria-jogador1');
  expect(computeFaisca({ ...request, level: 1 }).bestMove).toEqual(computeFaisca({ ...request, level: 1 }).bestMove);
});

test('pedidos de IA completam partidas legais nos dois lados sem alterar o estado recebido', () => {
  for (const firstLevel of [1, 2] as const) {
    let state = criarEstadoInicial();
    let ply = 0;
    while (state.estado === 'a-jogar' && ply < 30) {
      const before = structuredClone(state);
      const response = computeFaisca({ version: '1.0', requestId: `move-${ply}`, gameId: 'faisca',
        mode: 'competitive', state, level: state.jogadorAtual === 'jogador1' ? firstLevel : 3 - firstLevel as 1 | 2,
        seed: 42 + ply, timeBudgetMs: 5 });
      expect(response.requestId).toBe(`move-${ply}`);
      expect(response.criticalThreats).toEqual([]);
      expect(response.bestMove).not.toBeNull();
      expect(isJogadaValida(state, response.bestMove!)).toBe(true);
      expect(state).toEqual(before);
      state = colocarPeca(state, response.bestMove!);
      ply++;
    }
    expect(state.estado).toMatch(/^vitoria-jogador[12]$/);
    expect(computeFaisca({ version: '1.0', requestId: 'end', gameId: 'faisca', mode: 'competitive', state, level: 2 }).bestMove).toBeNull();
  }
});

// Exhaustive reference deliberately uses only public rules, with no compact
// representation, alpha-beta, transposition table or evaluation from the engine.
function canWin(state: ReturnType<typeof criarEstadoInicial>): boolean {
  return getJogadasValidas(state).some(move => !canWin(colocarPeca(state, move)));
}
function ask(state: ReturnType<typeof criarEstadoInicial>, budget = 100) {
  return computeFaisca({ version: '1.0', requestId: 'reference', gameId: 'faisca',
    mode: 'competitive', state, level: 2, seed: 17, timeBudgetMs: budget });
}
function coordinateMove(from: string, to: string): Jogada {
  const row = 5 - Number(from[1]), col = from.charCodeAt(0) - 97;
  const dr = 5 - Number(to[1]) - row, dc = to.charCodeAt(0) - 97 - col;
  return { casa: { linha: row, coluna: col }, distancia: (Math.abs(dr) + Math.abs(dc)) as Distancia,
    direcao: dr < 0 ? 'cima' : dr > 0 ? 'baixo' : dc < 0 ? 'esquerda' : 'direita' };
}

test('resolve as armadilhas do exemplo original de Kisenwether', () => {
  const path = 'f3 c3 c1 f1 f2 c2 c5 f5 f4 c4 a4 a2 a5 b5 b4 d4 d1 e1 b1 b2 b3'.split(' ');
  let state = criarEstadoInicial();
  for (let i = 1; i < path.length; i++) state = colocarPeca(state, coordinateMove(path[i - 1]!, path[i]!));
  expect(canWin(state)).toBe(false);
  expect(ask(state).bestMove).toEqual(coordinateMove('b3', 'd3')); // delays forced loss
  state = colocarPeca(state, coordinateMove('b3', 'd3'));
  expect([coordinateMove('d3', 'd2'), coordinateMove('d3', 'd5')]).toContainEqual(ask(state).bestMove!);
  state = colocarPeca(state, coordinateMove('d3', 'e3'));
  expect([coordinateMove('e3', 'e2'), coordinateMove('e3', 'e5')]).toContainEqual(ask(state).bestMove!);
});

test('finais com reservas assimétricas concordam com busca exaustiva independente', () => {
  let seed = 18092026;
  const random = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
  let winning = 0, losing = 0;
  for (let sample = 0; sample < 120; sample++) {
    const state = criarEstadoInicial();
    const cells = Array.from({ length: 30 }, (_, i) => i);
    for (let i = 29; i > 0; i--) { const j = random(i + 1); [cells[i], cells[j]] = [cells[j]!, cells[i]!]; }
    const empty = new Set(cells.slice(0, 4 + random(6)));
    state.tabuleiro = state.tabuleiro.map((row, r) => row.map((_, c) => empty.has(r * 6 + c) ? null
      : { jogador: 'jogador1', distancia: 1, direcao: 'direita' }));
    const target = cells[0]!;
    state.casaObrigatoria = { linha: Math.floor(target / 6), coluna: target % 6 };
    state.jogadorAtual = sample % 2 ? 'jogador1' : 'jogador2';
    for (const player of ['jogador1', 'jogador2'] as const) {
      state.reservas[player] = { 1: random(4), 2: random(4), 3: random(4) };
    }
    const before = structuredClone(state);
    const expectedWin = canWin(state);
    const response = ask(state);
    if (!getJogadasValidas(state).length) expect(response.bestMove).toBeNull();
    else {
      expect(response.bestMove).not.toBeNull();
      expect(isJogadaValida(state, response.bestMove!)).toBe(true);
      expect(!canWin(colocarPeca(state, response.bestMove!))).toBe(expectedWin);
      expect((response.topMoves[0]!.score ?? 0) > 9000).toBe(expectedWin);
      expect(Math.abs(response.topMoves[0]!.score ?? 0)).toBeGreaterThan(9000);
      if (expectedWin) winning++; else losing++;
    }
    expect(state).toEqual(before);
  }
  expect(winning).toBeGreaterThan(10);
  expect(losing).toBeGreaterThan(10);
});

test('orçamento mínimo mantém uma resposta legal e evita derrota imediata evitável', () => {
  const path = 'f3 c3 c1 f1 f2 c2 c5 f5 f4 c4 a4 a2 a5 b5 b4 d4 d1 e1 b1 b2 b3 d3 e3'.split(' ');
  let state = criarEstadoInicial();
  for (let i = 1; i < path.length; i++) state = colocarPeca(state, coordinateMove(path[i - 1]!, path[i]!));
  const response = ask(state, 1);
  expect([coordinateMove('e3', 'e2'), coordinateMove('e3', 'e5')]).toContainEqual(response.bestMove!);
  for (const timeBudget of [1, NaN, Infinity]) {
    const initial = criarEstadoInicial();
    expect(isJogadaValida(initial, ask(initial, timeBudget).bestMove!)).toBe(true);
  }
});

test('finais alcançados em partidas legais preservam o resultado minimax', () => {
  let seed = 1975;
  let checked = 0;
  for (let game = 0; game < 40; game++) {
    let state = criarEstadoInicial();
    for (let ply = 0; state.estado === 'a-jogar'; ply++) {
      if (ply >= 18) {
        const expectedWin = canWin(state);
        const response = ask(state, 1000);
        expect(isJogadaValida(state, response.bestMove!)).toBe(true);
        expect(!canWin(colocarPeca(state, response.bestMove!))).toBe(expectedWin);
        checked++;
        break;
      }
      const legal = getJogadasValidas(state);
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      state = colocarPeca(state, legal[Math.floor(seed / 4294967296 * legal.length)]!);
    }
  }
  expect(checked).toBeGreaterThan(10);
});
