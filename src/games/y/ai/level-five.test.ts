import { searchLevelFive, Y_FINAL_CONFIG } from './level-five';
import { expect, test } from 'bun:test';
import { aplicarJogada, criarEstadoInicial, getJogadasValidas } from '../logic';
import type { YMove, YState } from '../types';
import { computeY, Y_DIFFICULTIES, Y_LEVEL_FIVE_VARIANT, Y_LEVEL_FIVE_WORK_LIMITS } from './engine';

function replay(actions: readonly string[]): YState {
  let state = criarEstadoInicial();
  for (const action of actions) {
    const next = aplicarJogada(state, action === 'swap' ? { type: 'swap' } : { type: 'place', node: action });
    expect(next).not.toBe(state);
    state = next;
  }
  return state;
}

function request(state: YState, timeBudgetMs?: number): Parameters<typeof computeY>[0] {
  return { version: '1.0', requestId: 'n5-test', gameId: 'y', mode: 'competitive',
    state, level: 5, seed: 351, timeBudgetMs };
}

test('o N5 devolve uma ação legal com 1 ms e reproduz o trabalho concluído', () => {
  for (const prefix of [[], ['A1'], ['F4'], ['F4', 'swap', 'A1', 'A9', 'J4', 'E3']]) {
    const state = replay(prefix);
    const before = structuredClone(state);
    const legal = getJogadasValidas(state);
    for (const budget of [1, 800]) {
      const first = computeY(request(state, budget), { workLimit: 1100 });
      const second = computeY(request(state), { variant: Y_LEVEL_FIVE_VARIANT, workLimit: first.stats.nodes });
      if (!first.bestMove || !second.bestMove) throw new Error('Esperava uma ação legal');
      expect(legal).toContainEqual(first.bestMove);
      expect(first.stats.nodes).toBe(second.stats.nodes);
      expect(first.bestMove).toEqual(second.bestMove);
      expect(state).toEqual(before);
    }
  }
  expect(Y_DIFFICULTIES[5].timeBudgetMs).toBe(800);
  expect(computeY(request(replay(['F4']), 1)).stats.workLimit).toBe(Y_LEVEL_FIVE_WORK_LIMITS.opening);
});

test.each([
  { seed: 1368377387, accept: 'D4', decline: 'A1' },
  { seed: 642073927, accept: 'M1', decline: 'A9' },
])('o N5 reproduz a decisão de abertura observada para a semente $seed', ({ seed, accept, decline }) => {
  const cases = [{ node: accept, action: 'swap' }, { node: decline, action: 'place' }] satisfies { node: string; action: YMove['type'] }[];
  for (const { node, action } of cases) {
    const state = replay([node]);
    const input = { ...request(state), seed };
    const { bestMove, stats } = computeY(input);
    expect(stats.workLimit).toBe(Y_LEVEL_FIVE_WORK_LIMITS.opening);
    expect(stats.deadlineReached).toBe(false);
    expect(stats.simulations).toBeGreaterThan(0);
    if (!bestMove) throw new Error('Esperava uma ação legal');
    expect(bestMove.type).toBe(action);
    expect(getJogadasValidas(state)).toContainEqual(bestMove);
    expect(computeY(input, { workLimit: stats.nodes }).bestMove).toEqual(bestMove);
  }
});

test.each([
  { prefix: ['A1', 'swap', 'M1', 'B1', 'L1', 'C1', 'K1', 'D3', 'J1', 'E3', 'I1',
    'E4', 'G1', 'E5', 'E1', 'E6', 'D1', 'E7', 'I9', 'D8', 'J7', 'C7', 'K5', 'B8', 'L3'], seat: 'jogador2' },
  { prefix: ['A1', 'M1', 'B1', 'L1', 'C1', 'K1', 'D3', 'J1', 'E3', 'I1',
    'E4', 'G1', 'E5', 'E1', 'E6', 'D1', 'E7', 'I9', 'D8', 'J7', 'C7', 'K5', 'B8', 'L3'], seat: 'jogador1' },
])('o N5 encontra a vitória de $seat e devolve null na posição terminal', ({ prefix, seat }) => {
  const state = replay(prefix);
  expect(state.jogadorAtual).toBe(seat);
  const move = computeY(request(state)).bestMove;
  if (!move) throw new Error('Esperava uma colocação vencedora');
  const end = aplicarJogada(state, move);
  expect(end.estado).toBe(`vitoria-${seat}`);
  const finished = computeY(request(end));
  expect(finished.bestMove).toBeNull();
  expect(finished.stats.nodes).toBe(0);
});

test('uma primeira candidata refutada dá lugar a outra colocação', () => {
  const state = replay([
    'C2', 'J4', 'E7', 'G5', 'F1', 'A1', 'E6', 'E3', 'G9', 'B3',
    'E2', 'K2', 'C3', 'I3', 'G8', 'A9', 'A2', 'M1', 'H8', 'D8',
    'B2', 'F5', 'D6', 'A5', 'D5',
  ]);
  // Com apenas uma candidata inicial (H1), a pesquisa tem de alargar a raiz.
  const result = searchLevelFive({
    state, seed: 351, deadline: Infinity,
    options: { config: { ...Y_FINAL_CONFIG, rootWidth: 1 }, workLimit: 3000 },
  });
  expect(result.move).toEqual({ type: 'place', node: 'G1' });
});
