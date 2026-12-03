import { describe, expect, test } from 'bun:test';
import type { DifficultyLevel } from '../../../ai-core/types';
import {
  calcularJogadasValidas,
  colocarPedra,
  criarEstadoInicial,
  encontrarGruposEmAtari,
  isJogadaValida,
} from '../logic';
import { REGRAS_CRJM_2027, type AtariGoRulesVersion, type AtariGoState, type Celula } from '../types';
import { idxToPos } from './ai-client';
import { __internal, chooseFallbackMoveIndex, chooseFallbackMoveIndexFromPacked } from './fallback-engine';
import { packState } from './types';

function stateFrom(
  rows: string[],
  jogadorAtual: AtariGoState['jogadorAtual'],
  rulesVersion?: AtariGoRulesVersion,
): AtariGoState {
  const tabuleiro = rows.map((row) =>
    [...row].map((ch): Celula => (ch === 'X' ? 'preta' : ch === 'O' ? 'branca' : 'vazia')),
  );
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

const EMPTY = '.........';
const LEVELS: DifficultyLevel[] = [1, 2, 3, 4, 5];
const SEEDS = Array.from({ length: 40 }, (_, i) => i * 7919 + 13);

function ownInAtari(state: AtariGoState, move: number): boolean {
  const next = colocarPedra(state, idxToPos(move));
  const own = state.jogadorAtual === 'jogador1' ? 'preta' : 'branca';
  return next.estado === 'a-jogar' && encontrarGruposEmAtari(next.tabuleiro, own).length > 0;
}

describe('Atari Go fallback engine', () => {
  test('devolve uma jogada legal quando o worker não está disponível', () => {
    const state = criarEstadoInicial('vs-computador');
    const move = chooseFallbackMoveIndex(state);

    expect(move).not.toBeNull();
    expect(isJogadaValida(state, idxToPos(move!))).toBe(true);
  });

  test('N1 e N5 têm políticas de pesquisa realmente distintas', () => {
    expect(__internal.policies[1].evalCap).toBeLessThan(__internal.policies[5].evalCap);
    expect(__internal.policies[1].blunderRate).toBeGreaterThan(__internal.policies[5].blunderRate);
    expect(__internal.policies[1].safety).toBe('capture');
    expect(__internal.policies[2].safety).toBe('defend');
    expect(__internal.policies[5].safety).toBe('avoid');
  });

  test('respeita um orçamento curto sem perder legalidade', () => {
    const state = criarEstadoInicial('vs-computador');
    const started = performance.now();
    const move = chooseFallbackMoveIndex(state, { level: 5, seed: 3, timeBudgetMs: 20 });

    expect(move).not.toBeNull();
    expect(isJogadaValida(state, idxToPos(move!))).toBe(true);
    expect(performance.now() - started).toBeLessThan(150);
  });

  test('orçamento de 1 ms continua legal e a cobertura de segurança vence o relógio', () => {
    // Captura longe do centro: a cobertura não pode depender do orçamento.
    const state = stateFrom(
      ['OX.......', EMPTY, EMPTY, EMPTY, EMPTY, EMPTY, EMPTY, EMPTY, EMPTY],
      'jogador1',
    );
    for (const level of LEVELS) {
      const started = performance.now();
      expect(chooseFallbackMoveIndex(state, { level, seed: 1, timeBudgetMs: 1 })).toBe(
        // O branco em (0,0) tem a única liberdade (1,0): captura em (1,0).
        9,
      );
      expect(performance.now() - started).toBeLessThan(250);
    }
  });
});

describe('Atari Go fallback — cobertura de segurança N1–N3 em todo o tabuleiro', () => {
  // Branco em (0,0) com a única liberdade (1,0), longe do centro; as pretas têm vez.
  const captureFarFromCenter = stateFrom(
    ['OX.......', EMPTY, EMPTY, EMPTY, EMPTY, EMPTY, EMPTY, EMPTY, EMPTY],
    'jogador1',
  );

  test('N1..N5 capturam sempre (100%) mesmo longe do centro, com qualquer semente', () => {
    for (const level of LEVELS) {
      for (const seed of SEEDS) {
        expect(chooseFallbackMoveIndex(captureFarFromCenter, { level, seed, timeBudgetMs: 50 })).toBe(9);
      }
    }
  });

  test('capturar prevalece sobre defender', () => {
    // Pretas: grupo em (8,8) em atari (liberdade (7,8)), mas capturam já em (1,0).
    const state = stateFrom(
      ['OX.......', EMPTY, EMPTY, EMPTY, EMPTY, EMPTY, EMPTY, EMPTY, '.......OX'],
      'jogador1',
    );
    for (const level of LEVELS) {
      expect(chooseFallbackMoveIndex(state, { level, seed: 5, timeBudgetMs: 50 })).toBe(9);
    }
  });

  // Pretas em (8,8) em atari (liberdade única (7,8)) por pedra branca em (8,7).
  // Estender para (7,8) dá 2 liberdades ((6,8) e (7,7)); jogar noutro sítio perde.
  const mustDefendFarFromCenter = stateFrom(
    [EMPTY, EMPTY, EMPTY, EMPTY, EMPTY, EMPTY, EMPTY, EMPTY, '.......OX'],
    'jogador1',
  );

  test('N2..N5 defendem 100% uma ameaça imediata defensável longe do centro', () => {
    const safeMoves = mustDefendFarFromCenter.jogadasValidas
      .map((p) => p.linha * 9 + p.coluna)
      .filter((m) => !ownInAtari(mustDefendFarFromCenter, m));
    expect(safeMoves.length).toBeGreaterThan(0);
    for (const level of [2, 3, 4, 5] as DifficultyLevel[]) {
      for (const seed of SEEDS) {
        const move = chooseFallbackMoveIndex(mustDefendFarFromCenter, { level, seed, timeBudgetMs: 50 });
        expect(move).not.toBeNull();
        expect(ownInAtari(mustDefendFarFromCenter, move!)).toBe(false);
      }
    }
  });

  test('N1 pode falhar a defesa (deixa oportunidades) mas nunca ignora a captura', () => {
    let failed = 0;
    for (const seed of SEEDS) {
      const move = chooseFallbackMoveIndex(mustDefendFarFromCenter, { level: 1, seed, timeBudgetMs: 50 });
      if (ownInAtari(mustDefendFarFromCenter, move!)) failed += 1;
    }
    expect(failed).toBeGreaterThan(0);
  });

  test('propriedade sobre posições aleatórias: N1 captura, N2 defende, N3+ não oferece capturas', () => {
    let seedState = 0xC0FFEE;
    const rand = () => {
      seedState = (Math.imul(seedState, 1664525) + 1013904223) >>> 0;
      return seedState / 0x1_0000_0000;
    };
    let checked = 0;
    for (let game = 0; game < 60; game++) {
      let state = criarEstadoInicial('vs-computador', game % 2 === 0 ? REGRAS_CRJM_2027 : undefined);
      const plies = 6 + Math.floor(rand() * 40);
      for (let ply = 0; ply < plies && state.estado === 'a-jogar'; ply++) {
        const moves = state.jogadasValidas;
        state = colocarPedra(state, moves[Math.floor(rand() * moves.length)]!);
      }
      if (state.estado !== 'a-jogar') continue;
      const own = state.jogadorAtual === 'jogador1' ? 'preta' : 'branca';
      const opp = own === 'preta' ? 'branca' : 'preta';
      const winning = new Set(
        encontrarGruposEmAtari(state.tabuleiro, opp).map((g) => g.liberdades[0]!.linha * 9 + g.liberdades[0]!.coluna),
      );
      const safe = state.jogadasValidas
        .map((p) => p.linha * 9 + p.coluna)
        .filter((m) => !winning.has(m) && !ownInAtari(state, m));
      const threatened = encontrarGruposEmAtari(state.tabuleiro, own).length > 0;
      for (const level of LEVELS) {
        const move = chooseFallbackMoveIndex(state, { level, seed: game * 31 + level, timeBudgetMs: 30 });
        expect(move).not.toBeNull();
        expect(isJogadaValida(state, idxToPos(move!))).toBe(true);
        if (winning.size > 0) {
          expect(winning.has(move!)).toBe(true);
        } else if (safe.length > 0 && (level >= 3 || (level === 2 && threatened))) {
          expect(safe).toContain(move!);
        }
      }
      checked += 1;
    }
    expect(checked).toBeGreaterThan(30);
  });
});

describe('Atari Go fallback — estados terminais e regras versionadas', () => {
  test('estado terminal nunca produz coordenadas, mesmo com tabuleiro jogável', () => {
    const base = criarEstadoInicial('vs-computador', REGRAS_CRJM_2027);
    for (const estado of ['vitoria-jogador1', 'vitoria-jogador2', 'empate'] as const) {
      const terminal: AtariGoState = { ...base, estado, jogadasValidas: [] };
      for (const level of LEVELS) {
        expect(chooseFallbackMoveIndex(terminal, { level })).toBeNull();
      }
    }
  });

  test('pacote com reserva esgotada (crjm-2027) não devolve lance; sem versão devolve', () => {
    // 40 pretas, 39 brancas, vez das pretas.
    const rows = [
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
    const legacy = stateFrom(rows, 'jogador1');
    const modern = stateFrom(rows, 'jogador1', REGRAS_CRJM_2027);
    expect(chooseFallbackMoveIndexFromPacked(packState(legacy), { level: 3 })).not.toBeNull();
    expect(packState(modern).rulesVersion).toBe(REGRAS_CRJM_2027);
    expect(chooseFallbackMoveIndexFromPacked(packState(modern), { level: 3 })).toBeNull();
  });

  test('o pacote legado não leva campo de versão', () => {
    expect('rulesVersion' in packState(criarEstadoInicial('vs-computador'))).toBe(false);
  });
});
