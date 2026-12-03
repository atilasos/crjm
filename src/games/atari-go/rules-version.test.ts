import { describe, expect, test } from 'bun:test';
import {
  calcularJogadasValidas,
  colocarPedra,
  contarPedras,
  criarEstadoInicial,
  encontrarTodosGrupos,
} from './logic';
import { formatMove } from './notation';
import {
  PEDRAS_POR_COR,
  REGRAS_CRJM_2027,
  type AtariGoRulesVersion,
  type AtariGoState,
  type Celula,
} from './types';

function boardFrom(rows: string[]): Celula[][] {
  return rows.map((row) =>
    [...row].map((ch): Celula => (ch === 'X' ? 'preta' : ch === 'O' ? 'branca' : 'vazia')),
  );
}

/**
 * Pretas (40) à esquerda, brancas (39) à direita; só A=(4,4) e B=(8,4) vazias.
 * Cada grupo tem exatamente as liberdades A e B. Vez das brancas (39 pedras).
 * A 40.ª pedra branca em A não captura e deixa as pretas — que já gastaram as 40 —
 * como jogador seguinte.
 */
const RESERVA_LIMITE = [
  'XXXXXOOOO',
  'XXXXXOOOO',
  'XXXXXOOOO',
  'XXXXXOOOO',
  'XXXX.OOOO',
  'XXXXOOOOO',
  'XXXXOOOOO',
  'XXXXOOOOO',
  'XXXX.OOOO',
];

function stateFrom(
  rows: string[],
  jogadorAtual: AtariGoState['jogadorAtual'],
  rulesVersion?: AtariGoRulesVersion,
): AtariGoState {
  const tabuleiro = boardFrom(rows);
  return {
    tabuleiro,
    modo: 'vs-computador',
    jogadorAtual,
    estado: 'a-jogar',
    jogadasValidas: calcularJogadasValidas(tabuleiro, jogadorAtual, rulesVersion),
    ultimaJogada: null,
    pedrasCapturadas: { pretas: 0, brancas: 0 },
    ...(rulesVersion === undefined ? {} : { rulesVersion }),
  };
}

describe('regras versionadas — estado inicial', () => {
  test('criarEstadoInicial sem versão mantém o estado legado exato (sem campo novo)', () => {
    const legacy = criarEstadoInicial('vs-computador');
    expect(Object.keys(legacy).sort()).toEqual([
      'estado', 'jogadasValidas', 'jogadorAtual', 'modo', 'pedrasCapturadas', 'tabuleiro', 'ultimaJogada',
    ]);
    expect('rulesVersion' in legacy).toBe(false);
  });

  test('o portal ativa crjm-2027 explicitamente e a versão persiste nas jogadas', () => {
    const state = criarEstadoInicial('vs-computador', REGRAS_CRJM_2027);
    expect(state.rulesVersion).toBe(REGRAS_CRJM_2027);
    const next = colocarPedra(state, { linha: 4, coluna: 4 });
    expect(next.rulesVersion).toBe(REGRAS_CRJM_2027);
    expect(next.motivoEmpate).toBeUndefined();
  });
});

describe('diagramas da ficha do 11.º CRJM, com A1 no canto inferior esquerdo', () => {
  test('o primeiro diagrama tem três grupos de cada cor, incluindo o grupo negro unido em D3', () => {
    const diagram = boardFrom([
      '..O......', '..O......', 'OO..X....', '.........', '.........',
      '.........', 'XXXX...XO', 'X..X...XO', '.XXX...XO',
    ]);
    const liberties = (colour: 'preta' | 'branca') =>
      encontrarTodosGrupos(diagram, colour).map(group => group.liberdades.length).sort((a, b) => a - b);
    expect(liberties('preta')).toEqual([4, 4, 10]);
    expect(liberties('branca')).toEqual([1, 5, 5]);
  });

  test('A8 captura três pedras, I8 captura uma e A1 e C1 são suicídios', () => {
    const state = stateFrom([
      'OXX....XO', '.OOX.....', 'OXX......', '.........', '.........',
      '.........', 'XXXXX....', 'OOOOX....', '.O.OX....',
    ], 'jogador1', REGRAS_CRJM_2027);
    const legal = state.jogadasValidas.map(formatMove);
    expect(legal).not.toContain('A1');
    expect(legal).not.toContain('C1');
    const captures: Record<string, string[]> = {};
    for (const move of state.jogadasValidas) {
      const after = colocarPedra(state, move);
      if (after.estado !== 'vitoria-jogador1') continue;
      captures[formatMove(move)] = state.tabuleiro.flatMap((row, linha) =>
        row.flatMap((piece, coluna) =>
          piece === 'branca' && after.tabuleiro[linha]?.[coluna] === 'vazia'
            ? [formatMove({ linha, coluna })] : []));
    }
    expect(captures).toEqual({ A8: ['A9', 'B8', 'C8'], I8: ['I9'] });
  });
});

describe('regras versionadas — limite das 40 pedras', () => {
  test('o diagrama de teste tem 40 pedras pretas e 39 brancas', () => {
    const board = boardFrom(RESERVA_LIMITE);
    expect(contarPedras(board, 'preta')).toBe(PEDRAS_POR_COR);
    expect(contarPedras(board, 'branca')).toBe(PEDRAS_POR_COR - 1);
  });

  test('torneio/legado: sem teste da reserva, as pretas continuam a jogar (e capturam)', () => {
    const legacy = stateFrom(RESERVA_LIMITE, 'jogador2');
    const afterWhite = colocarPedra(legacy, { linha: 4, coluna: 4 });
    expect(afterWhite.estado).toBe('a-jogar');
    expect(afterWhite.jogadorAtual).toBe('jogador1');
    expect(afterWhite.jogadasValidas).toEqual([{ linha: 8, coluna: 4 }]);
    expect(afterWhite.motivoEmpate).toBeUndefined();
    const afterBlack = colocarPedra(afterWhite, { linha: 8, coluna: 4 });
    expect(afterBlack.estado).toBe('vitoria-jogador1');
  });

  test('crjm-2027: jogador seguinte com 40 pedras gastas → empate por reserva esgotada', () => {
    const modern = stateFrom(RESERVA_LIMITE, 'jogador2', REGRAS_CRJM_2027);
    const after = colocarPedra(modern, { linha: 4, coluna: 4 });
    expect(after.estado).toBe('empate');
    expect(after.motivoEmpate).toBe('reserva-esgotada');
    // Um estado terminal nunca oferece lances.
    expect(after.jogadasValidas).toEqual([]);
  });

  test('crjm-2027: quem captura com a 40.ª pedra ganha', () => {
    // Pretas têm 39 pedras; a 40.ª em A captura o grupo branco (única liberdade).
    const rows = [
      '..XXXOOOO',
      'XXXXXOOOO',
      'XXXXXOOOO',
      'XXXXXOOOO',
      'XXXX.OOOO',
      'XXXXOOOOO',
      'XXXXOOOOO',
      'XXXXOOOOO',
      'XXXXXOOOO',
    ];
    const modern = stateFrom(rows, 'jogador1', REGRAS_CRJM_2027);
    expect(contarPedras(modern.tabuleiro, 'preta')).toBe(PEDRAS_POR_COR - 1);
    expect(contarPedras(modern.tabuleiro, 'branca')).toBe(PEDRAS_POR_COR - 1);
    const win = colocarPedra(modern, { linha: 4, coluna: 4 });
    expect(win.estado).toBe('vitoria-jogador1');
    expect(win.motivoEmpate).toBeUndefined();
    expect(win.jogadasValidas).toEqual([]);
  });

  test('crjm-2027: sem pedras por colocar não há jogadas legais nem colocação', () => {
    const board = boardFrom(RESERVA_LIMITE);
    expect(calcularJogadasValidas(board, 'jogador1', REGRAS_CRJM_2027)).toEqual([]);
    expect(calcularJogadasValidas(board, 'jogador1').length).toBeGreaterThan(0);
    // Mesmo com jogadasValidas forçadas, colocarPedra recusa colocar a 41.ª pedra.
    const forced: AtariGoState = {
      ...stateFrom(RESERVA_LIMITE, 'jogador1', REGRAS_CRJM_2027),
      jogadasValidas: [{ linha: 8, coluna: 4 }],
    };
    expect(colocarPedra(forced, { linha: 8, coluna: 4 })).toBe(forced);
  });

  test('crjm-2027: sem colocação legal → empate por convenção (sem-lance-legal); legado igual sem motivo', () => {
    // Pretas 39, brancas 39. A 40.ª branca em M=(0,8) não captura e deixa as
    // únicas casas vazias — (3,4) e (8,8) — ilegais para as pretas (39 < 40).
    const rows = [
      'XXXXXOOO.',
      'XXXXXOOOO',
      'XXXXXOOOO',
      'XXXX.OOOO',
      'XXXXOOOOO',
      'XXXXOOOOO',
      'XXXXOOOOO',
      'XXXXOOOOO',
      'XXXXOOOO.',
    ];
    const modern = stateFrom(rows, 'jogador2', REGRAS_CRJM_2027);
    expect(contarPedras(modern.tabuleiro, 'preta')).toBe(PEDRAS_POR_COR - 1);
    const after = colocarPedra(modern, { linha: 0, coluna: 8 });
    expect(after.estado).toBe('empate');
    expect(after.motivoEmpate).toBe('sem-lance-legal');
    expect(after.jogadasValidas).toEqual([]);

    const legacy = colocarPedra(stateFrom(rows, 'jogador2'), { linha: 0, coluna: 8 });
    expect(legacy.estado).toBe('empate');
    expect('motivoEmpate' in legacy).toBe(false);
  });
});
