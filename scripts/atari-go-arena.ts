import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { colocarPedra, isJogadaValida } from '../src/games/atari-go/logic';
import type { AtariGoState } from '../src/games/atari-go/types';
import { idxToPos } from '../src/games/atari-go/ai/ai-client';
import { packBoard } from '../src/games/atari-go/ai/types';
import {
  best_move as wasmBestMove, init as seedWasm, initSync as initWasmSync,
  set_position as setWasmPosition, set_rules_version as setWasmRulesVersion,
} from '../src/games/atari-go/ai/wasm/pkg/atari_go_ai.js';
import { assertPairedGameCount, assertVerdictSample, MIN_VERDICT_GAMES, runUnderBenchmarkLock } from './benchmark-gate';
import { createAtariGoOpening, fnv1a32, parseFlag, percentile, positiveInt } from './lib/arena-runner';

type Side = 'server-n6' | 'local-n5';
type PlayerId = 'jogador1' | 'jogador2';

async function requestServerMove(base: string, budgetMs: number, state: AtariGoState): Promise<number> {
  const response = await fetch(`${base}/move`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      board: Array.from(packBoard(state.tabuleiro)), toPlay: state.jogadorAtual === 'jogador1' ? 1 : 2,
      lastMove: state.ultimaJogada ? state.ultimaJogada.linha * 9 + state.ultimaJogada.coluna : null,
      timeBudgetMs: budgetMs, rulesVersion: state.rulesVersion,
    }),
    signal: AbortSignal.timeout(budgetMs + 3000),
  });
  if (!response.ok) throw new Error(`servidor devolveu ${response.status}`);
  const data = (await response.json()) as { move?: number };
  if (typeof data.move !== 'number') throw new Error('resposta do servidor sem jogada');
  return data.move;
}

async function main(): Promise<void> {
  if (await runUnderBenchmarkLock()) return;
  const options = {
    games: Number(parseFlag('games') ?? MIN_VERDICT_GAMES),
    base: (parseFlag('base') ?? 'http://127.0.0.1:8100').replace(/\/$/, ''),
    seed: Number(parseFlag('seed') ?? 20260717),
    budgetMs: positiveInt(parseFlag('budget'), 2000),
  };
  const { verdictEligible } = assertVerdictSample(options);
  assertPairedGameCount(options.games);
  options.seed = options.seed >>> 0;

  const health = await fetch(`${options.base}/health`, { signal: AbortSignal.timeout(2000) }).catch(() => null);
  if (!health?.ok) { console.error(`Serviço indisponível em ${options.base} — arranca o crjm-az-serve primeiro.`); process.exit(1); }
  const healthInfo = (await health.json()) as { model?: string; device?: string };

  initWasmSync({ module: await readFile(new URL('../src/games/atari-go/ai/wasm/pkg/atari_go_ai_bg.wasm', import.meta.url)) });
  setWasmRulesVersion(1);

  const latencies: Record<Side, number[]> = { 'server-n6': [], 'local-n5': [] };
  const illegal: Record<Side, number> = { 'server-n6': 0, 'local-n5': 0 };
  const wins: Record<Side, number> = { 'server-n6': 0, 'local-n5': 0 };
  let draws = 0;
  const records: Array<{ gameId: string; serverAs: PlayerId; winner: Side | 'draw'; plies: number; openingPlies: number; illegalBy: Side | null }> = [];

  for (let g = 0; g < options.games; g++) {
    const serverAs: PlayerId = g % 2 === 0 ? 'jogador1' : 'jogador2';
    const opening = createAtariGoOpening(options.seed ^ fnv1a32(`opening-${Math.floor(g / 2)}`));
    let state = opening.state, plies = opening.plies, illegalBy: Side | null = null;
    while (state.estado === 'a-jogar' && plies < 80) {
      const side: Side = state.jogadorAtual === serverAs ? 'server-n6' : 'local-n5';
      const moveSeed = (options.seed ^ fnv1a32(`g${g}p${plies}`)) >>> 0;
      const started = performance.now();
      let moveIdx: number | null = null;
      try {
        if (side === 'server-n6') moveIdx = await requestServerMove(options.base, options.budgetMs, state);
        else {
          seedWasm(moveSeed);
          setWasmPosition(packBoard(state.tabuleiro), state.jogadorAtual === 'jogador1' ? 0 : 1);
          const best = wasmBestMove(options.budgetMs, 5);
          moveIdx = best >= 0 ? best : null;
        }
      } catch (error) { console.error(`jogo ${g}: erro do lado ${side}:`, error); illegalBy = side; break; }
      latencies[side].push(performance.now() - started);
      if (moveIdx === null || !isJogadaValida(state, idxToPos(moveIdx))) { illegalBy = side; break; }
      state = colocarPedra(state, idxToPos(moveIdx));
      plies++;
    }
    const winner: Side | 'draw' = illegalBy !== null
      ? (illegal[illegalBy]++, illegalBy === 'server-n6' ? 'local-n5' : 'server-n6')
      : state.estado === 'vitoria-jogador1' ? (serverAs === 'jogador1' ? 'server-n6' : 'local-n5')
        : state.estado === 'vitoria-jogador2' ? (serverAs === 'jogador2' ? 'server-n6' : 'local-n5') : 'draw';
    if (winner === 'draw') draws++; else wins[winner]++;
    records.push({ gameId: `g${g}`, serverAs, winner, plies, openingPlies: opening.plies, illegalBy });
    console.log(`jogo ${g + 1}/${options.games}: servidor=${serverAs} vencedor=${winner} plies=${plies}${illegalBy ? ` ILEGAL(${illegalBy})` : ''}`);
  }

  const decided = wins['server-n6'] + wins['local-n5'];
  const summary = {
    generatedAt: new Date().toISOString(), options, service: healthInfo, games: options.games, seed: options.seed,
    verdictEligible, wins, draws,
    serverWinrate: decided > 0 ? Number((wins['server-n6'] / decided).toFixed(3)) : null,
    serverWinrateAllGames: Number((wins['server-n6'] / options.games).toFixed(3)),
    illegalMoves: illegal,
    latencyMs: {
      'server-n6': { p50: percentile(latencies['server-n6'], 0.5, 'floor'), p95: percentile(latencies['server-n6'], 0.95, 'floor') },
      'local-n5': { p50: percentile(latencies['local-n5'], 0.5, 'floor'), p95: percentile(latencies['local-n5'], 0.95, 'floor') },
    },
    records,
  };
  const outDir = join(process.cwd(), 'artifacts', 'atari-go-arena', new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, 'results.json'), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(`\n=== Arena Atari Go — N6 (server-nn) vs N5 (local) ===\nwinrate servidor (jogos decididos): ${summary.serverWinrate}\nvitórias: server=${wins['server-n6']} local=${wins['local-n5']} empates=${draws}\njogadas ilegais: server=${illegal['server-n6']} local=${illegal['local-n5']}\nlatência p95 (ms): server=${summary.latencyMs['server-n6'].p95} local=${summary.latencyMs['local-n5'].p95}\nresultados: ${join(outDir, 'results.json')}`);
  if (illegal['server-n6'] + illegal['local-n5'] > 0) process.exitCode = 1;
}

await main();
