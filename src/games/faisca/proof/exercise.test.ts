import { describe, expect, test } from 'bun:test';
import { enumerateConsequence } from './consequence';
import { makeExercise } from './exercise';
import official from './fixtures/official.json';

describe('teacher exercises', () => {
  test('refuses absent, incomplete and wrong-origin evidence, regardless of claimed verification', () => {
    const proof = enumerateConsequence(official, 18);
    const choices = proof.replies.slice(0, 2).map(reply => reply.action);
    expect(choices).toHaveLength(2);
    expect(makeExercise(official, 18, choices, { verification: { valid: true } }).exercise).toBeNull();
    expect(makeExercise(official, 18, choices, { ...proof, replies: proof.replies.slice(1) }).exercise).toBeNull();
    expect(makeExercise(official, 19, choices, proof).exercise).toBeNull();
    const result = makeExercise(official, 18, choices, proof);
    expect(result.verification.valid).toBe(true);
    expect(result.exercise?.classification).toBe('verified-consequence');
    expect(result.exercise?.solutions.map(s => s.action)).toEqual(choices);
    expect(result.exercise?.hints).toHaveLength(2);
    expect(result.exercise?.scope).toContain('Não afirma');
    expect(makeExercise(official, 18, [choices[0]!, choices[0]!], proof).exercise).toBeNull();
  });
});
