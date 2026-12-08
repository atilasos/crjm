import { describe, expect, test } from 'bun:test';
import { auditSystemInvariants } from '../../../scripts/formal-verify';

const results = await auditSystemInvariants();
const byId = new Map(results.map(result => [result.id, result]));

describe('formal system invariants', () => {
  test('all tournament, AI, proxy, admin auth and learner invariants are formally proved', () => {
    for (const result of results) {
      expect(result.status, `${result.id}: ${JSON.stringify(result.counterexample ?? result)}`).toBe('PROVED');
    }
  });

  test('AI normalization produces well-formed UTF-16 without unpaired surrogates', () => {
    expect(byId.get('ai-response.utf16-well-formed')?.status).toBe('PROVED');
  });

  test('malformed and multibyte admin cookie headers fail closed without throwing', () => {
    expect(byId.get('security.admin-cookie-decode')?.status).toBe('PROVED');
  });
});
