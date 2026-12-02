import { expect, test } from 'bun:test';
import { NOS } from '../board';
import { aplicarJogada, criarEstadoInicial, getGrupo, getJogadasValidas } from '../logic';
import type { YMove, YState } from '../types';
import { PlayoutBoard } from './bridge-playouts';
import { computeY, Y_DIFFICULTIES, Y_LEVEL_FOUR_WORK_LIMITS } from './engine';
import { indexedPosition, stone } from './indexed-board';
import { VirtualConnection } from './virtual-connection';

function replay(actions: readonly string[]) {
  let state = criarEstadoInicial();
  for (const action of actions) {
    const next = aplicarJogada(state, action === 'swap' ? { type: 'swap' } : { type: 'place', node: action });
    expect(next).not.toBe(state);
    state = next;
  }
  return state;
}

function request(state: YState, timeBudgetMs?: number): Parameters<typeof computeY>[0] {
  return { version: '1.0', requestId: 'n4-test', gameId: 'y', mode: 'competitive',
    state, level: 4, seed: 33, timeBudgetMs };
}

test('as ligações incrementais das simulações coincidem com as regras públicas', () => {
  for (const prefix of [['F4', 'swap'], ['F4', 'A1']]) {
    const initial = replay(prefix);
    const board = indexedPosition(initial);
    const free = NOS.flatMap((_, node) => board[node] ? [] : [node]);
    const simulation = new PlayoutBoard(board, free);
    let seed = 12;
    for (let game = 0; game < 5; game++) {
      let state = initial;
      simulation.reset();
      while (state.estado === 'a-jogar') {
        const legal = getJogadasValidas(state);
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const move = legal[seed % legal.length]!;
        if (move.type !== 'place') throw new Error('A troca já foi decidida');
        const node = NOS.findIndex(item => item.id === move.node);
        const wins = simulation.play(node, stone(state.cores[state.jogadorAtual]));
        state = aplicarJogada(state, move);
        expect(wins).toBe(state.estado !== 'a-jogar');
      }
    }
  }
});

test('o N4 reproduz a decisão com o número de operações concluídas', () => {
  const opening = criarEstadoInicial();
  const response = replay(['F4']);
  const midgame = replay(['F4', 'swap', 'A1', 'A9', 'J4', 'E3']);
  expect(Y_DIFFICULTIES[4].timeBudgetMs).toBe(450);
  expect(computeY(request(midgame)).stats.workLimit).toBe(Y_LEVEL_FOUR_WORK_LIMITS.midgame);
  for (const state of [opening, response, midgame]) {
    const before = structuredClone(state);
    for (const budget of [1, 450]) {
      const first = computeY(request(state, budget), { workLimit: 2900 });
      const second = computeY(request(state), { workLimit: first.stats.nodes });
      expect(getJogadasValidas(state)).toContainEqual(first.bestMove!);
      expect(first.stats.nodes).toBe(second.stats.nodes);
      expect(first.bestMove).toEqual(second.bestMove);
      expect(state).toEqual(before);
    }
  }
});

test('o N4 encontra a vitória após troca e termina a pesquisa numa posição acabada', () => {
  const state = replay(['A1', 'swap', 'M1', 'B1', 'L1', 'C1', 'K1', 'D3', 'J1', 'E3',
    'I1', 'E4', 'G1', 'E5', 'E1', 'E6', 'D1', 'E7', 'I9', 'D8', 'J7', 'C7', 'K5', 'B8', 'L3']);
  const move = computeY(request(state)).bestMove;
  expect(move).not.toBeNull();
  const end = aplicarJogada(state, move!);
  expect(end.estado).toBe('vitoria-jogador2');
  expect(computeY(request(end)).bestMove).toBeNull();
});

test.each([
  { prefix: ['A1', 'swap', 'M1', 'B1', 'L1', 'C1', 'K1', 'D3', 'J1', 'E3', 'I1', 'E4', 'G1',
    'E5', 'E1', 'E6', 'D1', 'E7', 'I9', 'D8', 'J7', 'C7', 'D10', 'B8'], expected: 'A9' },
  { prefix: ['M1', 'swap', 'F4', 'A8', 'B1', 'A1', 'B6', 'B8', 'H8', 'D10', 'B7', 'C7', 'D1', 'L3',
    'E9', 'E8', 'K5', 'K4', 'G8', 'J6', 'B3', 'F7', 'G7', 'I9', 'F8', 'G6', 'F6', 'F5', 'E6',
    'A3', 'A4', 'B2', 'D5', 'C2', 'D3', 'D4', 'E5', 'C1', 'C3', 'E2', 'G2', 'F1', 'G4', 'H1', 'I1',
    'I2', 'J1', 'J2'], expected: 'K2' },
])('o N4 resolve a defesa tática em $expected', ({ prefix, expected }) => {
  expect(computeY(request(replay(prefix))).bestMove).toEqual({ type: 'place', node: expected });
});

test('o N4 cria uma ameaça a duas colocações contra qualquer resposta', () => {
  const state = replay(['A9', 'G2', 'G8', 'D1', 'A1', 'A2', 'B1', 'B2', 'M1', 'C1', 'D2', 'H1',
    'L3', 'K1', 'K5', 'J7', 'J6', 'K3', 'I8', 'H8', 'H7', 'D10', 'B8', 'C6']);
  const after = aplicarJogada(state, computeY(request(state)).bestMove!);
  for (const reply of getJogadasValidas(after)) {
    const next = aplicarJogada(after, reply);
    expect(next.estado).toBe('a-jogar');
    const winning = (move: YMove) => aplicarJogada(next, move).estado === `vitoria-${state.jogadorAtual}`;
    expect(getJogadasValidas(next).some(winning)).toBe(true);
  }
});

test('a prova virtual usa dois pares de pontos livres independentes', () => {
  const virtual = new VirtualConnection();
  const state = replay(['A1', 'K1', 'A2', 'K5', 'A3', 'L1', 'A4', 'L3',
    'A5', 'J1', 'A6', 'J7', 'A7', 'K3', 'B8']);
  const blue = stone('azul');
  expect(getGrupo(state.tabuleiro, 'A1').lados.size).toBe(2);
  expect(virtual.provesWin(indexedPosition(state), blue)).toBe(true);
  for (const [cut, repair] of [['A8', 'B7'], ['B7', 'A8']]) {
    const attacked = aplicarJogada(state, { type: 'place', node: cut! });
    expect(virtual.provesWin(indexedPosition(attacked), blue)).toBe(false);
    const defended = aplicarJogada(attacked, { type: 'place', node: repair! });
    expect(virtual.provesWin(indexedPosition(defended), blue)).toBe(true);
    const attackedAgain = aplicarJogada(defended, { type: 'place', node: 'A9' });
    expect(aplicarJogada(attackedAgain, { type: 'place', node: 'D10' }).estado).toBe('vitoria-jogador1');
  }
});

test('o perfil N4 predefinido compara trocar e colocar a partir da primeira peça', () => {
  const wantsSwap = { ...request(replay(['D4'])), seed: 211432263 };
  const wantsPlace = { ...request(replay(['D7'])), seed: 210881256 };
  expect(computeY(wantsSwap).bestMove).toEqual({ type: 'swap' });
  expect(computeY(wantsPlace).bestMove).toEqual({ type: 'place', node: 'A2' });
  expect(computeY(wantsPlace).bestMove).toEqual(computeY(wantsPlace, { variant: 'bridges' }).bestMove);
});
