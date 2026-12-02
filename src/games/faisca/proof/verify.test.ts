import { expect, test } from 'bun:test';
import { solveReplay } from './solve';
import { verifyCertificate } from './verify';
import { enumerateConsequence } from './consequence';
import official from './fixtures/official.json';

async function certificate() {
  const result = await solveReplay(official);
  if (result.status !== 'certified') throw new Error(result.reason);
  return result.certificate;
}

test('rejects omitted legal replies, altered reserves, false terminals and incompatible successors', async () => {
  const original = await certificate();
  for (const mutation of ['omission', 'reserves', 'terminal', 'successor', 'cycle', 'outcome', 'origin']) {
    const proof = structuredClone(original);
    const root = proof.nodes.find(node => node.id === proof.root)!;
    if (mutation === 'omission') root.edges.pop();
    if (mutation === 'reserves') proof.nodes[0]!.state.reserves[0]![0] = 5;
    if (mutation === 'terminal') { root.edges = []; root.state.status = 'vitoria-jogador2'; }
    if (mutation === 'successor') root.edges[0]!.to = 999_999;
    if (mutation === 'cycle') root.edges[0]!.to = root.id;
    if (mutation === 'outcome') proof.outcome = 'win';
    if (mutation === 'origin') proof.origin.actions[0] = 1;
    expect(verifyCertificate(proof).valid).toBe(false);
  }
});

test('a leaf without a public terminal foundation cannot prove a loss', async () => {
  const proof = await certificate();
  const root = proof.nodes.find(node => node.id === proof.root)!;
  proof.nodes = [{ ...root, edges: [] }];
  expect(verifyCertificate(proof)).toMatchObject({ valid: false, classification: 'unknown' });
});

test('finite enumerated consequences remain distinct from full position outcomes', () => {
  const proof = enumerateConsequence(official);
  expect(proof.replies.map(reply => reply.action)).toEqual([159, 161]);
  expect(verifyCertificate(proof)).toMatchObject({ valid: true, classification: 'verified-consequence' });
  expect(verifyCertificate(proof)).not.toHaveProperty('outcome');
  proof.replies.pop();
  expect(verifyCertificate(proof).valid).toBe(false);
});

test('rejects a wrong finite successor and attempts to upgrade a local claim to a victory', () => {
  const proof = enumerateConsequence(official);
  proof.replies[0]!.state.reserves[0]![0] = 5;
  expect(verifyCertificate(proof).valid).toBe(false);
  expect(verifyCertificate({ ...enumerateConsequence(official), outcome: 'win' }).valid).toBe(false);
  expect(verifyCertificate({ ...enumerateConsequence(official), claim: 'opening-win' }).valid).toBe(false);
});
