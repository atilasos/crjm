import { expect, test } from 'bun:test';
import { aplicarJogada, criarEstadoInicial, getGrupo, getJogadasValidas } from '../logic';
import type { YMove, YState } from '../types';
import { computeY, getYPhase, Y_DIFFICULTIES, Y_NORMAL_WORK_LIMITS } from './engine';
import { Connections, indexedPosition, stone } from './indexed-board';

function replay(nodes: string[]): YState {
  let state = criarEstadoInicial();
  for (const node of nodes) {
    const next = aplicarJogada(state, node === 'swap' ? { type: 'swap' } : { type: 'place', node });
    expect(next).not.toBe(state);
    state = next;
  }
  return state;
}

function request(state: YState, timeBudgetMs?: number) {
  return { version: '1.0', requestId: 'n3', gameId: 'y', mode: 'competitive',
    state, level: 3, seed: 33, timeBudgetMs } as const;
}

function winner(state: YState) {
  return `vitoria-${state.jogadorAtual}`;
}

function wins(state: YState): YMove[] {
  return getJogadasValidas(state).filter(move => aplicarJogada(state, move).estado === winner(state));
}

function rivalTurn(state: YState): YState {
  return { ...state, jogadorAtual: state.jogadorAtual === 'jogador1' ? 'jogador2' : 'jogador1' };
}

test('o N3 encontra a vitória imediata depois da troca e não joga após a vitória', () => {
  const state = replay(['A1', 'swap', 'M1', 'B1', 'L1', 'C1', 'K1', 'D3', 'J1', 'E3',
    'I1', 'E4', 'G1', 'E5', 'E1', 'E6', 'D1', 'E7', 'I9', 'D8', 'J7', 'C7', 'K5', 'B8', 'L3']);
  const response = computeY(request(state));
  expect(wins(state)).toContainEqual(response.bestMove!);
  const end = aplicarJogada(state, response.bestMove!);
  expect(end.estado).toBe('vitoria-jogador2');
  expect(computeY(request(end)).bestMove).toBeNull();
});

test('o N3 ocupa o único ponto onde o adversário pode vencer já', () => {
  const state = replay(['A1', 'swap', 'M1', 'B1', 'L1', 'C1', 'K1', 'D3', 'J1', 'E3',
    'I1', 'E4', 'G1', 'E5', 'E1', 'E6', 'D1', 'E7', 'I9', 'D8', 'J7', 'C7', 'D10', 'B8']);
  const defense = wins(rivalTurn(state));
  expect(defense).toEqual([{ type: 'place', node: 'A9' }]);
  expect(wins(state)).toEqual([]);
  expect(computeY(request(state)).bestMove).toEqual(defense[0]!);
});

test('o ataque do N3 garante vitória na próxima colocação contra qualquer resposta', () => {
  const state = replay(['A9', 'G2', 'G8', 'D1', 'A1', 'A2', 'B1', 'B2', 'M1', 'C1', 'D2', 'H1',
    'L3', 'K1', 'K5', 'J7', 'J6', 'K3', 'I8', 'H8', 'H7', 'D10', 'B8', 'C6']);
  expect(wins(state)).toEqual([]);
  const attack = computeY(request(state)).bestMove!;
  const after = aplicarJogada(state, attack);
  for (const reply of getJogadasValidas(after)) {
    const next = aplicarJogada(after, reply);
    expect(next.estado).toBe('a-jogar');
    expect(wins(next).length).toBeGreaterThan(0);
  }
});

test('o N3 impede o ataque a duas colocações do adversário', () => {
  const state = replay(['M1', 'swap', 'F4', 'A8', 'B1', 'A1', 'B6', 'B8', 'H8', 'D10', 'B7', 'C7',
    'D1', 'L3', 'E9', 'E8', 'K5', 'K4', 'G8', 'J6', 'B3', 'F7', 'G7', 'I9', 'F8', 'G6', 'F6', 'F5',
    'E6', 'A3', 'A4', 'B2', 'D5', 'C2', 'D3', 'D4', 'E5', 'C1', 'C3', 'E2', 'G2', 'F1', 'G4', 'H1',
    'I1', 'I2', 'J1', 'J2']);
  const forks = (position: YState) => getJogadasValidas(position).filter(move => {
    const next = aplicarJogada(position, move);
    return next.estado === 'a-jogar' && wins(next).length === 0 && wins(rivalTurn(next)).length >= 2;
  });
  const defense = computeY(request(state)).bestMove!;
  const defended = aplicarJogada(state, defense);
  expect(defense).toEqual({ type: 'place', node: 'K2' });
  expect(wins(defended)).toEqual([]);
  expect(forks(defended)).toEqual([]);
  const alternative = getJogadasValidas(state).find(move => move.type === 'place' && move.node !== 'K2')!;
  expect(forks(aplicarJogada(state, alternative)).length).toBeGreaterThan(0);
});

test('o N3 recupera uma ponte cortada e liga o grupo ao lado esquerdo', () => {
  const state = replay(['A9', 'G2', 'G8', 'A1', 'M1', 'L3', 'K4', 'L2', 'A8', 'D1', 'A7', 'D2', 'K2',
    'K3', 'J3', 'J4', 'I4', 'H2', 'H4']);
  expect(getGrupo(state.tabuleiro, 'L2').lados.has('esquerdo')).toBe(false);
  const move = computeY(request(state)).bestMove!;
  expect(move).toEqual({ type: 'place', node: 'L1' });
  expect(getGrupo(aplicarJogada(state, move).tabuleiro, 'L2').lados.has('esquerdo')).toBe(true);
});

test('a regra indexada coincide com a regra pública em trajetórias com e sem troca', () => {
  const connections = new Connections();
  for (const swapped of [false, true]) {
    let state = replay(swapped ? ['F4', 'swap'] : ['F4', 'A1']);
    let seed = 12;
    while (state.estado === 'a-jogar') {
      const color = state.cores[state.jogadorAtual];
      const board = indexedPosition(state);
      expect(connections.scan(board, stone(color))).toBe(false);
      for (const move of getJogadasValidas(state)) {
        if (move.type === 'swap') continue;
        const index = Object.keys(state.tabuleiro).indexOf(move.node);
        expect(connections.winsAt(index)).toBe(aplicarJogada(state, move).estado === winner(state));
      }
      const legal = getJogadasValidas(state);
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      state = aplicarJogada(state, legal[seed % legal.length]!);
    }
    const victor = state.estado === 'vitoria-jogador1' ? 'jogador1' : 'jogador2';
    expect(connections.scan(indexedPosition(state), stone(state.cores[victor]))).toBe(true);
  }
});

test('o N3 coloca após um canto, troca pelo centro e procura uma abertura equilibrada', () => {
  expect(computeY(request(replay(['A1']))).bestMove?.type).toBe('place');
  expect(computeY(request(replay(['F4']))).bestMove).toEqual({ type: 'swap' });
  const state = criarEstadoInicial();
  const response = computeY(request(state));
  expect(getJogadasValidas(state)).toContainEqual(response.bestMove!);
  expect(computeY(request(state)).bestMove).toEqual(response.bestMove);
});

test('o N3 limita o trabalho por fase, conserva o estado e responde com um orçamento de 1 ms', () => {
  expect(Y_DIFFICULTIES[3].timeBudgetMs).toBe(250);
  expect(Array.from({ length: 94 }, (_, i) => getYPhase(i))).toEqual([
    ...Array(3).fill('opening'), ...Array(29).fill('midgame'), ...Array(62).fill('endgame'),
  ]);
  const state = replay(['F4', 'A1', 'A9']);
  const before = structuredClone(state);
  const first = computeY(request(state), { workLimit: 205 });
  const second = computeY(request(state), { workLimit: first.stats.nodes });
  expect(first.stats.nodes).toBe(205);
  expect(first.bestMove).toEqual(second.bestMove);
  expect(first.stats.phase).toBe('midgame');
  expect(first.stats.workLimit).toBe(205);
  const short = computeY(request(state, 1));
  expect(short.stats.workLimit).toBe(Y_NORMAL_WORK_LIMITS.midgame);
  expect(getJogadasValidas(state)).toContainEqual(short.bestMove!);
  const replayed = computeY(request(state), { workLimit: short.stats.nodes });
  expect(replayed.bestMove).toEqual(short.bestMove);
  expect(state).toEqual(before);
});
