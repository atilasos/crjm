import { describe, expect, test } from 'bun:test';
import { auditGameInvariants } from '../../../scripts/formal-verify';

const results = auditGameInvariants();
const byId = new Map(results.map(result => [result.id, result]));

describe('formal game invariants', () => {
  test('all game invariants are formally proved with zero counterexamples', () => {
    for (const result of results) {
      expect(result.status, `${result.id}: ${JSON.stringify(result.counterexample ?? result)}`).toBe('PROVED');
    }
  });

  test('Nex rejects duplicate neutral substitution and moves after terminal state', () => {
    expect(byId.get('nex.adapter-distinct-neutrals')?.status).toBe('PROVED');
    expect(byId.get('nex.adapter-terminal-lock')?.status).toBe('PROVED');
  });

  test('Produto enforces single opening placement cap and clean 61-cell termination', () => {
    expect(byId.get('produto.turn-parity')?.status).toBe('PROVED');
    expect(byId.get('produto.opening-placement-cap')?.status).toBe('PROVED');
  });

  test('Faisca disproved 18-arrow naive hypothesis via 19-ply witness and proved 29-placement bound', () => {
    const result = byId.get('faisca.disproved-18-arrow-conjecture');
    expect(result?.status).toBe('PROVED');
    expect(result?.details).toMatchObject({
      plies: 19,
      coordinatePath: 'f3 c3 c1 f1 f2 c2 c5 f5 f4 c4 a4 a2 a5 b5 b4 d4 d1 e1 b1 b2',
    });
  });
});
