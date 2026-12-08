import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { decodeMove } from '../src/games/produto/ai/ai-client';
import { chooseFallbackMoveFromState } from '../src/games/produto/ai/fallback-engine';
import { buildIndexMaps, packState } from '../src/games/produto/ai/types';
import { criarEstadoInicial, colocarPeca } from '../src/games/produto/logic';
import type { JogadaDupla, ProdutoState } from '../src/games/produto/types';
import { gerarPosicoesValidas, posToKey } from '../src/games/produto/types';
import { choose_move as wasmChooseMove, init_ai as seedWasm, initSync as initWasmSync } from '../src/games/produto/ai/wasm/pkg/produto_ai.js';
import { assertPairedGameCount, assertVerdictSample, MIN_VERDICT_GAMES, runUnderBenchmarkLock } from './benchmark-gate';
import { fnv1a32, parseFlag, percentile, positiveInt } from './lib/arena-runner';

type Side = 'wasm-n5' | 'ts-n5';
type PlayerId = 'jogador1' | 'jogador2';
const INDEX_MAPS = buildIndexMaps(gerarPosicoesValidas, posToKey);

function opening(seed: number): ProdutoState {
  const pos = INDEX_MAPS.idxToPos[(seed >>> 0) % INDEX_MAPS.idxToPos.length]!;
  return colocarPeca(criarEstadoInicial('vs-computador'), pos, (seed >>> 8) % 2 === 0 ? 'preta' : 'branca');
}

function isLegalMove(state: ProdutoState, move: JogadaDupla | null): move is JogadaDupla {
  if (!move || state.tabuleiro[posToKey(move.pos1)] !== 'vazia') return false;
  if (state.primeiraJogada) return move.pos2 === null && move.cor2 === null;
  return !!move.pos2 && !!move.cor2 && posToKey(move.pos1) !== posToKey(move.pos2) && state.tabuleiro[posToKey(move.pos2)] === 'vazia';
}

async function main(): Promise<void> {
  if (await runUnderBenchmarkLock()) return;
  const options = {
    games: Number(parseFlag('games') ?? MIN_VERDICT_GAMES),
    seed: Number(parseFlag('seed') ?? 20260718),
    budgetMs: positiveInt(parseFlag('budget'), 100),
    endgameEmptyN: Math.max(0, Math.min(8, Math.trunc(Number(parseFlag('endgame') ?? 8)))),
  };
  const { verdictEligible } = assertVerdictSample(options);
  assertPairedGameCount(options.games);
  options.seed = options.seed >>> 0;
  initWasmSync({ module: await readFile(new URL('../src/games/produto/ai/wasm/pkg/produto_ai_bg.wasm', import.meta.url)) });

  const wins: Record<Side, number> = { 'wasm-n5': 0, 'ts-n5': 0 };
  const illegal: Record<Side, number> = { 'wasm-n5': 0, 'ts-n5': 0 };
  const latencies: Record<Side, number[]> = { 'wasm-n5': [], 'ts-n5': [] };
  const wasmWinsByPlayer: Record<PlayerId, number> = { jogador1: 0, jogador2: 0 };
  const wasmGamesByPlayer: Record<PlayerId, number> = { jogador1: 0, jogador2: 0 };
  const records: Array<Record<string, unknown>> = [];
  let draws = 0;

  for (let game = 0; game < options.games; game++) {
    const wasmAs: PlayerId = game % 2 === 0 ? 'jogador1' : 'jogador2';
    wasmGamesByPlayer[wasmAs]++;
    let state = opening(options.seed ^ fnv1a32(`opening-${Math.floor(game / 2)}`));
    let turns = 1, illegalBy: Side | null = null;
    while (state.estado === 'a-jogar' && turns <= 31) {
      const side: Side = state.jogadorAtual === wasmAs ? 'wasm-n5' : 'ts-n5';
      const moveSeed = (options.seed ^ fnv1a32(`pair${Math.floor(game / 2)}t${turns}-${side}`)) >>> 0;
      const started = performance.now();
      const move = side === 'wasm-n5'
        ? (seedWasm(moveSeed), decodeMove(wasmChooseMove(packState(state, INDEX_MAPS.keyToIdx), { difficulty: 4, timeMs: options.budgetMs, candidateK: 28, endgameEmptyN: options.endgameEmptyN, seed: moveSeed }), INDEX_MAPS.idxToPos))
        : chooseFallbackMoveFromState(state, 'max', moveSeed, options.budgetMs);
      latencies[side].push(performance.now() - started);
      if (!isLegalMove(state, move)) { illegalBy = side; illegal[side]++; break; }
      state = colocarPeca(state, move.pos1, move.cor1);
      if (move.pos2 && move.cor2) state = colocarPeca(state, move.pos2, move.cor2);
      turns++;
    }
    const winner: Side | 'draw' = illegalBy ? (illegalBy === 'wasm-n5' ? 'ts-n5' : 'wasm-n5')
      : state.estado === 'vitoria-jogador1' ? (wasmAs === 'jogador1' ? 'wasm-n5' : 'ts-n5')
        : state.estado === 'vitoria-jogador2' ? (wasmAs === 'jogador2' ? 'wasm-n5' : 'ts-n5') : 'draw';
    if (winner === 'draw') draws++;
    else { wins[winner]++; if (winner === 'wasm-n5') wasmWinsByPlayer[wasmAs]++; }
    records.push({
      gameId: `g${game}`, wasmAs, winner, turns, illegalBy,
      finalScore: { black: state.pontuacaoPretas.produto, white: state.pontuacaoBrancas.produto, blackStones: state.pontuacaoPretas.totalPecas, whiteStones: state.pontuacaoBrancas.totalPecas },
    });
    console.log(`jogo ${game + 1}/${options.games}: wasm=${wasmAs} vencedor=${winner} score=${state.pontuacaoPretas.produto}-${state.pontuacaoBrancas.produto}`);
  }

  const summary = {
    generatedAt: new Date().toISOString(), options, games: options.games, seed: options.seed, verdictEligible, wins, draws,
    wasmScore: Number(((wins['wasm-n5'] + draws * 0.5) / options.games).toFixed(3)),
    wasmByPlayer: { jogador1: `${wasmWinsByPlayer.jogador1}/${wasmGamesByPlayer.jogador1}`, jogador2: `${wasmWinsByPlayer.jogador2}/${wasmGamesByPlayer.jogador2}` },
    illegalMoves: illegal,
    latencyMs: {
      'wasm-n5': { p50: percentile(latencies['wasm-n5'], 0.5, 'floorLen'), p95: percentile(latencies['wasm-n5'], 0.95, 'floorLen') },
      'ts-n5': { p50: percentile(latencies['ts-n5'], 0.5, 'floorLen'), p95: percentile(latencies['ts-n5'], 0.95, 'floorLen') },
    },
    records,
  };
  const outDir = join(process.cwd(), 'artifacts', 'produto-arena', new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, 'results.json'), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(`\n=== Arena Produto — WASM N5 vs TS N5 ===\nscore WASM=${summary.wasmScore} vitórias=${wins['wasm-n5']}-${wins['ts-n5']} empates=${draws}\nWASM por jogador: J1=${summary.wasmByPlayer.jogador1} J2=${summary.wasmByPlayer.jogador2}\nilegais WASM=${illegal['wasm-n5']} TS=${illegal['ts-n5']}\np95 WASM=${summary.latencyMs['wasm-n5'].p95}ms TS=${summary.latencyMs['ts-n5'].p95}ms\nresultados: ${join(outDir, 'results.json')}`);
  if (illegal['wasm-n5'] + illegal['ts-n5'] > 0) process.exitCode = 1;
}

await main();
