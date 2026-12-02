import { describe, expect, test } from 'bun:test';
import type { GameId } from './types';
import { getTrainingPath, evaluateDesafioGoals } from './training-paths';
import { getPuzzlesForGame } from './puzzles';

const GAME_IDS: GameId[] = ['gatos-caes', 'dominorio', 'quelhas', 'produto', 'atari-go', 'nex', 'faisca', 'y'];

describe('percursos de treino para o campeonato', () => {
  test('cada jogo tem quatro etapas com o desenho Descobrir→Campeonato', () => {
    for (const gameId of GAME_IDS) {
      const path = getTrainingPath(gameId);
      expect(path).toBeDefined();
      if (!path) throw new Error(`Missing training path: ${gameId}`);
      expect(path.steps.map((step) => step.title)).toEqual([
        'Descobrir',
        'Táticas',
        'Estratégia',
        'Campeonato',
      ]);
      for (const step of path.steps) {
        expect(step.checkpoints.length).toBeGreaterThan(0);
        expect(step.desafio?.length ?? 0).toBeGreaterThan(10);
      }
    }
  });

  test('os puzzleIds das etapas existem e pertencem ao jogo certo, cobrindo todos os puzzles', () => {
    for (const gameId of GAME_IDS) {
      const puzzleIds = new Set(getPuzzlesForGame(gameId).map((puzzle) => puzzle.id));
      const referenced = getTrainingPath(gameId)!.steps.flatMap((step) => step.puzzleIds ?? []);
      expect(new Set(referenced).size).toBe(referenced.length);
      for (const id of referenced) {
        expect(puzzleIds.has(id)).toBe(true);
      }
      expect(referenced.length).toBe(puzzleIds.size);
    }
  });
});

describe('avaliação dos desafios por nível', () => {
  const snapshot = (wins: number, played: number, bestWinStreak: number) => ({
    wins,
    played,
    bestWinStreak,
    currentWinStreak: 0,
  });

  test('sem objetivos ou sem dados devolve estado honesto', () => {
    expect(evaluateDesafioGoals(undefined, undefined)).toBeNull();
    const empty = evaluateDesafioGoals([{ level: 1, wins: 1 }], undefined);
    expect(empty?.done).toBe(false);
    expect(empty?.progress).toEqual(['N1+: 0/1 vitórias']);
  });

  test('vitórias em níveis superiores contam para objetivos inferiores', () => {
    const result = evaluateDesafioGoals(
      [{ level: 1, wins: 1 }],
      { 4: snapshot(2, 3, 1) },
    );
    expect(result?.done).toBe(true);
  });

  test('sequências e meta de 50% avaliam pelos contadores certos', () => {
    const levels = { 2: snapshot(3, 5, 2), 4: snapshot(2, 4, 1) };
    expect(evaluateDesafioGoals([{ level: 2, streak: 2 }], levels)?.done).toBe(true);
    expect(evaluateDesafioGoals([{ level: 2, streak: 3 }], levels)?.done).toBe(false);
    const half = evaluateDesafioGoals([{ level: 4, half: true }], levels);
    expect(half?.done).toBe(true);
    expect(half?.progress).toEqual(['N4+: 2 vitórias em 4 jogos (meta: ≥50% em ≥4)']);
    expect(evaluateDesafioGoals([{ level: 4, half: true }], { 4: snapshot(1, 3, 1) })?.done).toBe(false);
  });

  test('faisca uses only the two verified local difficulties', () => {
    const path = getTrainingPath('faisca')!;
    expect(path).toBeDefined();
    expect(path.steps.flatMap(step => step.desafioGoals ?? []).map(goal => goal.level)).toEqual([1, 1, 2, 2]);
    const lower = { 1: snapshot(10, 10, 10) };
    expect(evaluateDesafioGoals(path.steps[2]!.desafioGoals, lower)?.done).toBe(false);
    expect(evaluateDesafioGoals(path.steps[3]!.desafioGoals, { 2: snapshot(2, 4, 1) })?.done).toBe(true);
  });

  test('Y mantém os quatro objetivos de N1 e N2 e inclui orientação de N3 a N5', () => {
    const path = getTrainingPath('y')!;
    expect(path.steps.map(step => step.desafioGoals)).toEqual([
      [{ level: 1, wins: 1 }],
      [{ level: 1, streak: 2 }],
      [{ level: 2, wins: 1 }],
      [{ level: 2, half: true, upTo: 2 }],
    ]);
    expect(path.steps[2]!.desafio).toBe('Vence o N2 uma vez.');
    expect(path.steps[3]!.desafio).toBe('Ganha pelo menos metade das partidas contra o N2.');
    expect(path.orientacaoAvancada).toContain('N3 Tática');
    expect(path.orientacaoAvancada).toContain('N4 Estratégia');
    expect(path.orientacaoAvancada).toContain('N5 Final');
  });

  test('o resultado de partidas de N3 a N5 mantém a meta de 50% em N2 de Y', () => {
    const campeonato = getTrainingPath('y')!.steps[3]!.desafioGoals;
    const earned = { 2: snapshot(3, 4, 2), 3: snapshot(2, 4, 2) };
    expect(evaluateDesafioGoals(campeonato, earned)?.done).toBe(true);
    expect(evaluateDesafioGoals(campeonato, { ...earned, 4: snapshot(0, 6, 0), 5: snapshot(0, 6, 0) })).toEqual({
      done: true,
      progress: ['N2: 3 vitórias em 4 jogos (meta: ≥50% em ≥4)'],
    });
    expect(evaluateDesafioGoals(campeonato, {
      2: snapshot(1, 4, 1), 3: snapshot(5, 5, 5), 4: snapshot(5, 5, 5), 5: snapshot(5, 5, 5),
    })?.done).toBe(false);
  });

  test('objetivos sem limite superior continuam a contar níveis mais altos', () => {
    expect(evaluateDesafioGoals([{ level: 2, wins: 1 }], { 3: snapshot(1, 1, 1) })?.done).toBe(true);
  });

  test('objetivos múltiplos exigem todos cumpridos', () => {
    const levels = { 3: snapshot(1, 1, 1) };
    expect(evaluateDesafioGoals([{ level: 3, wins: 1 }, { level: 4, wins: 1 }], levels)?.done).toBe(false);
    expect(
      evaluateDesafioGoals(
        [{ level: 3, wins: 1 }, { level: 4, wins: 1 }],
        { ...levels, 4: snapshot(1, 2, 1) },
      )?.done,
    ).toBe(true);
  });
});
