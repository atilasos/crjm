// N5 contra N5 com o motor publicado (computeY, nível 5, orçamento de produção).
// Uso (na raiz do repositório):
//   bun artifacts/y-arena/n5-selfplay/selfplay.ts natural <jogos> <semente> <fatia> <fatias> <saida.jsonl>
//   bun artifacts/y-arena/n5-selfplay/selfplay.ts forced  <réplicas por casa> <semente> <fatia> <fatias> <saida.jsonl>
//   bun artifacts/y-arena/n5-selfplay/selfplay.ts swap    <sementes por casa> <semente> <fatia> <fatias> <saida.jsonl>
//   bun artifacts/y-arena/n5-selfplay/selfplay.ts redo    <ficheiro.jsonl>
//   bun artifacts/y-arena/n5-selfplay/selfplay.ts prefix  <jogos> <semente> <fatia> <fatias> <saida.jsonl> <rótulo> <ações…> [noswap]
// natural: tabuleiro vazio, o N5 escolhe a abertura e decide a troca.
// forced:  Azul abre na casa indicada e Vermelho responde sem direito de troca.
// swap:    só a decisão do segundo jogador (trocar ou colocar) após cada abertura.
// prefix:  parte de uma sequência de ações fixada e deixa o N5 continuar pelos dois lados.
//          Com uma só colocação, o segundo jogador decide a troca, salvo se terminar em «noswap».
// redo:    repete, com a mesma semente, as partidas ou decisões interrompidas pelo teto de 800 ms.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { computeY, Y_DIFFICULTIES } from '../../../src/games/y/ai/engine';
import { NOS } from '../../../src/games/y/board';
import { aplicarJogada, colocarPeca, criarEstadoInicial } from '../../../src/games/y/logic';
import type { YMove, YState } from '../../../src/games/y/types';

const [mode, countArg, seedArg, shardArg, shardsArg, output] = process.argv.slice(2);
if (!mode || (mode !== 'redo' && !output)) throw new Error('Argumentos em falta');
const count = Number(countArg), baseSeed = Number(seedArg) >>> 0, shard = Number(shardArg), shards = Number(shardsArg);
const budget = Y_DIFFICULTIES[5].timeBudgetMs;

function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
}

function decide(state: YState, seed: number, requestId: string) {
  const response = computeY({ version: '1.0', gameId: 'y', requestId, state, level: 5, mode: 'competitive', seed, timeBudgetMs: budget });
  const move = response.bestMove;
  if (!move) throw new Error(`Sem jogada em ${requestId}`);
  return { move, stats: response.stats };
}

const code = (move: YMove) => move.type === 'swap' ? 'swap' : move.node;

function play(id: string, gameSeed: number, start: YState, prefix: string[]) {
  const next = mulberry(gameSeed);
  let state = start;
  const actions = [...prefix];
  let clockCuts = 0, maxMs = 0, totalMs = 0, decisions = 0;
  while (state.estado === 'a-jogar') {
    const seed = next();
    const { move, stats } = decide(state, seed, `${id}:${actions.length}`);
    const after = aplicarJogada(state, move);
    if (after === state) throw new Error(`Jogada ilegal em ${id}`);
    clockCuts += Number(stats.deadlineReached === true);
    maxMs = Math.max(maxMs, stats.elapsedMs);
    totalMs += stats.elapsedMs;
    decisions++;
    actions.push(code(move));
    state = after;
  }
  const winnerSeat = state.estado === 'vitoria-jogador1' ? 'jogador1' : 'jogador2';
  return {
    id, seed: gameSeed, actions, winnerSeat, winnerColor: state.cores[winnerSeat],
    placements: state.colocacoes, decisions, clockCuts, maxMs: Math.round(maxMs * 10) / 10, totalMs: Math.round(totalMs),
  };
}

const forcedStart = (opening: string) => ({ ...colocarPeca(criarEstadoInicial(), opening), podeTrocar: false });
if (mode === 'redo') {
  const file = countArg!;
  const rows = readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
  let repeated = 0;
  const fresh = rows.map(row => {
    if (row.mode === 'swap') {
      if (!row.clockCut) return row;
      repeated++;
      const { move, stats } = decide(colocarPeca(criarEstadoInicial(), row.opening), row.seed, 'redo');
      return { ...row, action: code(move), clockCut: stats.deadlineReached === true, ms: Math.round(stats.elapsedMs) };
    }
    if (!row.clockCuts) return row;
    repeated++;
    if (row.mode === 'prefix') {
      let start = criarEstadoInicial();
      for (const action of row.prefix) start = aplicarJogada(start, action === 'swap' ? { type: 'swap' } : { type: 'place', node: action });
      if (row.noswap) start = { ...start, podeTrocar: false };
      return { mode: row.mode, label: row.label, prefix: row.prefix, noswap: row.noswap, ...play(row.id, row.seed, start, row.prefix) };
    }
    return row.mode === 'natural'
      ? { mode: row.mode, ...play(row.id, row.seed, criarEstadoInicial(), []) }
      : { mode: row.mode, opening: row.opening, ...play(row.id, row.seed, forcedStart(row.opening), [row.opening]) };
  });
  writeFileSync(file, fresh.map(row => JSON.stringify(row)).join('\n') + '\n');
  console.log(file, 'repetidas', repeated, 'ainda com cortes', fresh.filter(row => row.clockCuts || row.clockCut).length);
  process.exit(0);
}
writeFileSync(output!, '');
const seeds = mulberry(baseSeed);
if (mode === 'natural') {
  for (let game = 0; game < count; game++) {
    const gameSeed = seeds();
    if (game % shards !== shard) continue;
    appendFileSync(output!, JSON.stringify({ mode, ...play(`natural-${game}`, gameSeed, criarEstadoInicial(), []) }) + '\n');
  }
} else if (mode === 'forced') {
  let index = 0;
  for (const node of NOS) {
    for (let replica = 0; replica < count; replica++, index++) {
      const gameSeed = seeds();
      if (index % shards !== shard) continue;
      // Sem direito de troca: mede-se o valor de ficar com a peça de abertura.
      const start = forcedStart(node.id);
      appendFileSync(output!, JSON.stringify({ mode, opening: node.id, ...play(`forced-${node.id}-${replica}`, gameSeed, start, [node.id]) }) + '\n');
    }
  }
} else if (mode === 'swap') {
  let index = 0;
  for (const node of NOS) {
    for (let replica = 0; replica < count; replica++, index++) {
      const seed = seeds();
      if (index % shards !== shard) continue;
      const state = colocarPeca(criarEstadoInicial(), node.id);
      const { move, stats } = decide(state, seed, `swap-${node.id}-${replica}`);
      appendFileSync(output!, JSON.stringify({ mode, opening: node.id, seed, action: code(move), clockCut: stats.deadlineReached === true, ms: Math.round(stats.elapsedMs) }) + '\n');
    }
  }
} else if (mode === 'prefix') {
  const [label, ...rest] = process.argv.slice(8);
  const noswap = rest.at(-1) === 'noswap';
  const prefix = noswap ? rest.slice(0, -1) : rest;
  let start = criarEstadoInicial();
  for (const action of prefix) {
    const after = aplicarJogada(start, action === 'swap' ? { type: 'swap' } : { type: 'place', node: action });
    if (after === start) throw new Error(`Prefixo ilegal em ${action}`);
    start = after;
  }
  if (noswap) start = { ...start, podeTrocar: false };
  for (let game = 0; game < count; game++) {
    const gameSeed = seeds();
    if (game % shards !== shard) continue;
    appendFileSync(output!, JSON.stringify({ mode, label, prefix, noswap, ...play(`${label}-${game}`, gameSeed, start, prefix) }) + '\n');
  }
} else throw new Error(`Modo desconhecido: ${mode}`);
