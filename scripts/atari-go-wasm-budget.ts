import { readFile } from 'node:fs/promises';
import { isJogadaValida } from '../src/games/atari-go/logic';
import { idxToPos } from '../src/games/atari-go/ai/ai-client';
import { packBoard } from '../src/games/atari-go/ai/types';
import {
  best_move as wasmBestMove, init as seedWasm, initSync as initWasmSync,
  set_position as setWasmPosition, set_rules_version as setWasmRulesVersion,
} from '../src/games/atari-go/ai/wasm/pkg/atari_go_ai.js';
import { createAtariGoOpening, percentile } from './lib/arena-runner';

const wasmBytes = await readFile(new URL('../src/games/atari-go/ai/wasm/pkg/atari_go_ai_bg.wasm', import.meta.url));
initWasmSync({ module: wasmBytes });
setWasmRulesVersion(1);

const budgetMs = 25, toleranceMs = 100;
const positions = [createAtariGoOpening(11, 4).state, createAtariGoOpening(22, 10).state, createAtariGoOpening(33, 18).state];
const elapsedSamples: number[] = [];

for (const [index, state] of positions.entries()) {
  seedWasm(10_000 + index);
  setWasmPosition(packBoard(state.tabuleiro), state.jogadorAtual === 'jogador1' ? 0 : 1);
  const started = performance.now();
  const move = wasmBestMove(budgetMs, 5);
  const elapsed = performance.now() - started;
  elapsedSamples.push(elapsed);
  if (move < 0 || !isJogadaValida(state, idxToPos(move))) throw new Error(`posição ${index}: N5 devolveu jogada ilegal ${move}`);
  if (elapsed > budgetMs + toleranceMs) throw new Error(`posição ${index}: ${elapsed.toFixed(1)} ms excede budget+tolerância (${budgetMs + toleranceMs} ms)`);
}
console.log(`[atari-go-wasm-budget] PASS: ${positions.length} posições, budget=${budgetMs}ms, p95=${percentile(elapsedSamples, 0.95, 'floorLen').toFixed(1)}ms`);
