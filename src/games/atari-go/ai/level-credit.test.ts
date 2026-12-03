import { describe, expect, test } from 'bun:test';
import { LevelCreditTracker } from './level-credit';

describe('LevelCreditTracker — crédito por nível', () => {
  test('credita o MENOR nível efetivo de todos os lances', () => {
    const tracker = new LevelCreditTracker();
    for (const level of [5, 5, 3, 5, 4]) tracker.record({ effectiveLevel: level, assisted: false });
    expect(tracker.credit()).toBe(3);
    expect(tracker.snapshot).toEqual({ moves: 5, minEffectiveLevel: 3, assisted: false });
  });

  test('N6 com um recuo para N5 credita 5, não 6', () => {
    const tracker = new LevelCreditTracker();
    tracker.record({ effectiveLevel: 6, assisted: false });
    tracker.record({ effectiveLevel: 5, assisted: false });
    tracker.record({ effectiveLevel: 6, assisted: false });
    expect(tracker.credit()).toBe(5);
  });

  test('um único lance TS assistido retira todo o crédito de nível', () => {
    const tracker = new LevelCreditTracker();
    tracker.record({ effectiveLevel: 5, assisted: false });
    tracker.record({ effectiveLevel: 5, assisted: true });
    tracker.record({ effectiveLevel: 5, assisted: false });
    expect(tracker.credit()).toBeUndefined();
  });

  test('sem lances de IA não há crédito; reset() reinicia o jogo', () => {
    const tracker = new LevelCreditTracker();
    expect(tracker.credit()).toBeUndefined();
    tracker.record({ effectiveLevel: 2, assisted: true });
    tracker.reset();
    tracker.record({ effectiveLevel: 4, assisted: false });
    expect(tracker.credit()).toBe(4);
  });
});
