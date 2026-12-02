import assert from 'node:assert/strict';
import { engineHash, host } from '../../../scripts/y-arena-runtime';
import { computeY } from '../../../src/games/y/ai/engine';
import { NOS } from '../../../src/games/y/board';
import { aplicarJogada, criarEstadoInicial } from '../../../src/games/y/logic';
import freeze from './freeze.json';

const engineSha256 = await engineHash();
assert.equal(engineSha256, freeze.engineSha256);
const perimeter = NOS.filter(node => node.lados.length > 0);
assert.equal(perimeter.length, 24);
const start = new Date().toISOString();
const decisions = [];
for (let index = 0; index < 16; index++) {
  const seed = 10007 + index * 17137;
  for (const { id } of perimeter) {
    const state = aplicarJogada(criarEstadoInicial(), { type: 'place', node: id });
    const { bestMove, stats } = computeY({
      version: '1.0', requestId: 'n5-a1-perimeter', gameId: 'y', mode: 'competitive', level: 5, seed, state,
    });
    assert.ok(bestMove);
    decisions.push({ first: id, seed, reply: bestMove, work: stats.nodes, deadline: stats.deadlineReached });
  }
}
const swaps = decisions.filter(decision => decision.reply.type === 'swap').length;
console.log(JSON.stringify({ engineSha256, host: host(), start, count: decisions.length, swaps,
  placements: decisions.length - swaps, cutoffs: decisions.filter(decision => decision.deadline).length, decisions }));
