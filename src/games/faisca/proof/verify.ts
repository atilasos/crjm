/** Independent checker: only public rules and the replay wire format. */
import { colocarPeca, getJogadasValidas } from '../logic';
import type { FaiscaState } from '../types';
import { assertSnapshot, decodeAction, encodeAction, object, readOrigin } from './replay';
import type { Origin } from './replay';
import { isDeepStrictEqual } from 'node:util';
import type { Outcome } from './types';

const scope = 'Resultado apenas da posição e do replay identificados; não prova uma família de posições nem a abertura.';

export function verifyCertificate(input: unknown, expectedOrigin?: Origin) {
  const started = performance.now();
  let checkedNodes = 0;
  let checkedEdges = 0;
  let terminals = 0;
  try {
    const proof = object(input);
    if (proof.format_version !== 1 || !['proven-position', 'verified-consequence'].includes(String(proof.kind))) {
      throw new Error('Unsupported certificate');
    }
    const replay = readOrigin(proof.origin);
    if (expectedOrigin && !isDeepStrictEqual(replay.origin, expectedOrigin)) throw new Error('Certificate belongs to a different origin');
    if (proof.kind === 'verified-consequence') {
      if (proof.claim !== 'all-legal-successors' || 'outcome' in proof) throw new Error('Unsupported finite claim');
      assertSnapshot(proof.state, replay.state, true);
      const legal = new Map(getJogadasValidas(replay.state).map(move => [encodeAction(move), move]));
      if (!Array.isArray(proof.replies) || proof.replies.length !== legal.size) throw new Error('Incomplete legal responses');
      const seen = new Set<number>();
      for (const entry of proof.replies) {
        const reply = object(entry);
        decodeAction(reply.action);
        const action = reply.action as number;
        const move = legal.get(action);
        if (!move || seen.has(action)) throw new Error('Illegal or duplicate response');
        seen.add(action);
        assertSnapshot(reply.state, colocarPeca(replay.state, move), true);
      }
      return { valid: true as const, classification: 'verified-consequence' as const, origin: replay.origin,
        claim: 'all-legal-successors' as const,
        scope: 'Enumera apenas as respostas legais imediatas desta posição. Não afirma vitória, resultado completo, família ou abertura.',
        checked_nodes: legal.size + 1, checked_edges: legal.size, elapsed_ms: performance.now() - started };
    }
    if (!Array.isArray(proof.nodes) || proof.nodes.length > 1_000_000) throw new Error('Invalid proof nodes');
    const nodes = new Map<number, Record<string, unknown>>();
    for (const entry of proof.nodes) {
      const node = object(entry);
      if (typeof node.id !== 'number' || !Number.isSafeInteger(node.id) || node.id < 0 || nodes.has(node.id)) {
        throw new Error('Invalid or duplicate node id');
      }
      nodes.set(node.id, node);
    }
    const checked = new Set<number>();
    const active = new Set<number>();
    function visit(id: unknown, state: FaiscaState): Outcome {
      const node = typeof id === 'number' ? nodes.get(id) : undefined;
      if (!node || typeof id !== 'number') throw new Error('Missing successor');
      assertSnapshot(node.state, state, true); // Also checked on shared successors.
      if (node.outcome !== 'win' && node.outcome !== 'loss') throw new Error('Invalid outcome');
      if (active.has(id)) throw new Error('Cycle without terminal foundation');
      if (checked.has(id)) return node.outcome;
      if (!Array.isArray(node.edges)) throw new Error('Invalid edges');
      const legal = new Map(getJogadasValidas(state).map(move => [encodeAction(move), move]));
      if (node.outcome === 'win' ? node.edges.length !== 1 : node.edges.length !== legal.size) {
        throw new Error('Incomplete legal responses');
      }
      active.add(id);
      const seen = new Set<number>();
      for (const entry of node.edges) {
        const edge = object(entry);
        decodeAction(edge.action);
        const action = edge.action as number;
        const move = legal.get(action);
        if (!move || seen.has(action)) throw new Error('Illegal or duplicate response');
        seen.add(action);
        const child = visit(edge.to, colocarPeca(state, move));
        if (child === node.outcome) throw new Error('Successor does not support conclusion');
        checkedEdges++;
      }
      if (!legal.size) terminals++;
      active.delete(id);
      checked.add(id);
      checkedNodes++;
      return node.outcome;
    }
    const outcome = visit(proof.root, replay.state);
    if (outcome !== proof.outcome) throw new Error('Root conclusion mismatch');
    if (checked.size !== nodes.size) throw new Error('Unreachable proof nodes');
    return { valid: true as const, classification: 'proven-position' as const, outcome,
      origin: replay.origin, scope, checked_nodes: checkedNodes, checked_edges: checkedEdges,
      terminals, elapsed_ms: performance.now() - started };
  } catch (error) {
    return { valid: false as const, classification: 'unknown' as const, error: String(error),
      checked_nodes: checkedNodes, checked_edges: checkedEdges, elapsed_ms: performance.now() - started };
  }
}
