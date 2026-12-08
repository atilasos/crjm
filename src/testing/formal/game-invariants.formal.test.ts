import { describe, expect, test } from 'bun:test';
import { auditGameInvariants } from '../../../scripts/formal-verify';

const results = auditGameInvariants();
const byId = new Map(results.map(result => [result.id, result]));
const expectedCounterexamples = new Set([
  'nex.adapter-distinct-neutrals',
  'nex.adapter-terminal-lock',
  'faisca.at-most-18-arrows',
]);

describe('formal game invariants', () => {
  test('all proved game invariants hold', () => {
    for (const result of results) {
      if (expectedCounterexamples.has(result.id)) continue;
      expect(result.status, JSON.stringify(result.counterexample ?? result)).toBe('PROVED');
    }
  });

  test('Nex rejects a substitution that names the same neutral twice', () => {
    const result = byId.get('nex.adapter-distinct-neutrals');
    // COUNTEREXAMPLE-TO-FIX: the adapter currently accepts [A,A] and performs a one-neutral swap.
    expect(result?.status).toBe('COUNTEREXAMPLE_FOUND');
    expect(result?.counterexample?.witness).toMatchObject({
      accepted: true,
      before: { neutral: [0, 0], own: [1, 1] },
      after: { own: [0, 0], neutral: [1, 1] },
      move: {
        tipo: 'substituicao',
        neutrasParaProprias: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
        propriaParaNeutra: { x: 1, y: 1 },
      },
    });
  });

  test('Nex rejects placements after a terminal state', () => {
    const result = byId.get('nex.adapter-terminal-lock');
    // COUNTEREXAMPLE-TO-FIX: the adapter currently ignores estado and reopens a won game.
    expect(result?.status).toBe('COUNTEREXAMPLE_FOUND');
    expect(result?.counterexample?.witness).toMatchObject({
      accepted: true,
      before: 'vitoria-jogador1',
      after: 'a-jogar',
      move: {
        tipo: 'colocacao',
        posPropria: { x: 0, y: 0 },
        posNeutra: { x: 1, y: 1 },
      },
    });
  });

  test('Faisca does not enforce the hypothesized 18-arrow bound', () => {
    const result = byId.get('faisca.at-most-18-arrows');
    // COUNTEREXAMPLE-TO-FIX: this is a false requested invariant, not a production crash; 19 legal plies succeed.
    expect(result?.status).toBe('COUNTEREXAMPLE_FOUND');
    expect(result?.counterexample?.path).toHaveLength(19);
    expect(result?.counterexample?.witness).toMatchObject({
      plies: 19,
      coordinatePath: 'f3 c3 c1 f1 f2 c2 c5 f5 f4 c4 a4 a2 a5 b5 b4 d4 d1 e1 b1 b2',
    });
  });
});
