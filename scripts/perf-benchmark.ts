import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { AIRequestV1, GameId } from '../src/ai-core/types';
import * as atari from '../src/games/atari-go/logic';
import { chooseFallbackMoveIndex } from '../src/games/atari-go/ai/fallback-engine';
import * as dominorio from '../src/games/dominorio/logic';
import { boardToBitboard, evaluateAdvanced } from '../src/games/dominorio/ai/bitboard';
import * as faisca from '../src/games/faisca/logic';
import { computeFaisca } from '../src/games/faisca/ai/engine';
import * as gatos from '../src/games/gatos-caes/logic';
import { computeBestMove, toCompactBoard } from '../src/games/gatos-caes/ai/engine';
import * as nex from '../src/games/nex/logic';
import { chooseFallbackActionFromState } from '../src/games/nex/ai/fallback-engine';
import * as produto from '../src/games/produto/logic';
import { chooseFallbackMoveFromState } from '../src/games/produto/ai/fallback-engine';
import * as quelhas from '../src/games/quelhas/logic';
import { analyzeTurnCounts, searchBestMove } from '../src/games/quelhas/ai/engine';
import * as y from '../src/games/y/logic';
import { computeY } from '../src/games/y/ai/engine';
import { PlayoutBoard } from '../src/games/y/ai/bridge-playouts';
import { Connections, indexedPosition } from '../src/games/y/ai/indexed-board';
import { solveTactics } from '../src/games/y/ai/tactics';
import { createLearnerCoreDb } from '../src/server/learner-core/db';
import { getLearnerCoreConfig } from '../src/server/learner-core/config';
import * as tournament from '../src/server/tournament-engine';

const mode = 'vs-computador';
const seed = 41;

function rng() {
  let value = seed;
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 2 ** 32;
  };
}

function request<State, Move>(gameId: GameId, state: State, level: 2 | 3): AIRequestV1<State, Move> {
  return { version: '1.0', requestId: 'perf', gameId, mode: 'competitive', level, state, seed, timeBudgetMs: 200 };
}

function bracket() {
  const result = tournament.createTournament('atari-go');
  for (let i = 0; i < 128; i++) tournament.addPlayer(result, `Player ${i}`);
  return result;
}

function fixtures() {
  const go = atari.criarEstadoInicial(mode);
  for (let i = 0; i < 26; i++) {
    go.tabuleiro[Math.floor(i / 6) + 2]![i % 6 + 1] = i % 6 < 3 ? 'preta' : 'branca';
  }
  go.jogadasValidas = atari.calcularJogadasValidas(go.tabuleiro, go.jogadorAtual);

  const multiplication = produto.criarEstadoInicial(mode);
  Object.keys(multiplication.tabuleiro).forEach((key, index) => {
    if (index % 7 < 5) multiplication.tabuleiro[key] = index % 4 < 2 ? 'preta' : 'branca';
  });
  multiplication.casasVazias = produto.getCasasVazias(multiplication.tabuleiro);
  multiplication.primeiraJogada = false;

  const connection = nex.criarEstadoInicial(mode);
  for (let x = 0; x < 11; x++) {
    for (let y = 0; y < 11; y++) {
      if ((x + y * 3) % 7 < 5) connection.tabuleiro[x]![y] = (['neutra', 'preta', 'branca'] as const)[(x * 3 + y) % 3]!;
    }
  }
  for (let y = 0; y < 5; y++) connection.tabuleiro[5]![y] = 'preta';
  connection.primeiraJogada = false;

  const dom = dominorio.criarEstadoInicial(mode).tabuleiro;
  for (let i = 0; i < 12; i++) {
    const next = dominorio.calcularJogadasValidas(dom, 'jogador1')[i * 3];
    if (next) {
      dom[next.pos1.linha]![next.pos1.coluna] = 'ocupada-vertical';
      dom[next.pos2.linha]![next.pos2.coluna] = 'ocupada-vertical';
    }
  }

  let animals = gatos.criarEstadoInicial(mode);
  for (let i = 0; i < 12 && animals.jogadasValidas.length; i++) {
    animals = gatos.colocarPeca(animals, animals.jogadasValidas[(i * 7) % animals.jogadasValidas.length]!);
  }
  let spark = faisca.criarEstadoInicial();
  for (let i = 0; i < 6; i++) {
    const moves = faisca.getJogadasValidas(spark);
    if (!moves.length) break;
    spark = faisca.colocarPeca(spark, moves[(i * 17) % moves.length]!);
  }
  const lines = quelhas.criarEstadoInicial(mode).tabuleiro;
  for (let i = 0; i < 38; i++) lines[Math.floor(i * 19 % 100 / 10)]![i * 19 % 10] = 'ocupada';

  let triangle = y.criarEstadoInicial();
  for (let i = 0; i < 28; i++) {
    const moves = y.getJogadasValidas(triangle);
    if (!moves.length) break;
    triangle = y.aplicarJogada(triangle, moves[(i * 13 + 19) % moves.length]!);
  }
  return { go, multiplication, connection, dom, animals, spark, lines, triangle };
}

interface Measurement {
  name: string;
  sampleIterations: number;
  sampleCount: number;
  nsPerOp: number;
  opsPerSec: number;
  nodesPerOp?: number;
  nodesPerSec?: number;
}

type BenchmarkCase =
  | [name: string, operation: () => unknown]
  | [name: string, operation: () => number, unit: 'nodes'];

let sink: unknown;
function measure(bench: BenchmarkCase): Measurement {
  const [name, operation, unit] = bench;
  const targetNs = 120_000_000;
  let sampleIterations = 1;
  function sample() {
    const start = Bun.nanoseconds();
    let nodes = 0;
    if (bench.length === 3) {
      for (let i = 0; i < sampleIterations; i++) nodes += bench[1]();
    } else {
      for (let i = 0; i < sampleIterations; i++) sink = operation();
    }
    return { duration: Bun.nanoseconds() - start, nodes };
  }

  // Warm up and size each batch before measuring five independent samples.
  let { duration } = sample();
  while (duration < targetNs / 4) {
    sampleIterations *= 2;
    ({ duration } = sample());
  }
  sampleIterations = Math.max(1, Math.round(sampleIterations * targetNs / duration));
  const samples = Array.from({ length: 5 }, sample).sort((a, b) => a.duration - b.duration);
  const median = samples[2]!;
  const nsPerOp = median.duration / sampleIterations;
  return {
    name, sampleIterations, sampleCount: samples.length, nsPerOp, opsPerSec: 1e9 / nsPerOp,
    ...(unit ? { nodesPerOp: median.nodes / sampleIterations, nodesPerSec: median.nodes * 1e9 / median.duration } : {}),
  };
}

function benchmark() {
  const { go, multiplication, connection, dom, animals, spark, lines, triangle } = fixtures();
  const indexed = indexedPosition(triangle);
  const free = Array.from(indexed.keys()).filter(index => !indexed[index]);
  const playout = new PlayoutBoard(indexed, free);
  const connections = new Connections();
  const sparkRequest: Parameters<typeof computeFaisca>[0] = request('faisca', spark, 2);
  const triangleRequest: Parameters<typeof computeY>[0] = request('y', triangle, 3);

  const previousRandom = Math.random;
  Math.random = rng();
  let fixture: tournament.Tournament;
  try {
    fixture = bracket();
    tournament.startTournament(fixture);
  } finally {
    Math.random = previousRandom;
  }
  const player = fixture.players.at(-1)!;
  const cases: BenchmarkCase[] = [
    ['Atari Go encontrarGrupo', () => atari.encontrarGrupo(go.tabuleiro, { linha: 2, coluna: 2 })],
    ['Atari Go encontrarGruposEmAtari', () => atari.encontrarGruposEmAtari(go.tabuleiro, 'preta')],
    ['Atari Go calcularJogadasValidas', () => atari.calcularJogadasValidas(go.tabuleiro, 'jogador1')],
    ['Atari Go colocarPedra', () => atari.colocarPedra(go, go.jogadasValidas[20]!)],
    ['Atari Go fallback', () => chooseFallbackMoveIndex(go, { level: 3, seed, timeBudgetMs: 200 })],
    ['Produto encontrarGrupos', () => produto.encontrarGrupos(multiplication.tabuleiro, 'preta')],
    ['Produto calcularPontuacao', () => produto.calcularPontuacao(multiplication.tabuleiro, 'preta')],
    ['Produto getCasasVazias', () => produto.getCasasVazias(multiplication.tabuleiro)],
    ['Produto fallback', () => chooseFallbackMoveFromState(multiplication, 'easy', seed, 200)],
    ['Nex verificarVitoria', () => nex.verificarVitoria(connection.tabuleiro, 'preta')],
    ['Nex calcularDistanciaMinima', () => nex.calcularDistanciaMinima(connection.tabuleiro, 'preta')],
    ['Nex podeColocar', () => nex.podeColocar(connection.tabuleiro)],
    ['Nex podeSubstituir', () => nex.podeSubstituir(connection.tabuleiro, 'jogador1')],
    ['Nex jogadaComputador', () => nex.jogadaComputador(connection)],
    ['Nex fallback', () => chooseFallbackActionFromState(connection, 'easy', { seed, timeBudgetMs: 200 })],
    ['Quelhas extrairBlocos', () => quelhas.extrairBlocos(lines, 'horizontal')],
    ['Quelhas calcularJogadasValidas', () => quelhas.calcularJogadasValidas(lines, 'horizontal')],
    ['Quelhas analyzeTurnCounts', () => analyzeTurnCounts(lines)],
    ['Quelhas searchBestMove', () => searchBestMove(lines, 'horizontal', {
      maxDepth: 3, timeBudgetMs: 200, topN: 3, scoreDelta: 0,
    }).nodesSearched, 'nodes'],
    ['Quelhas searchBestMove (200 ms budget)', () => searchBestMove(lines, 'horizontal', {
      maxDepth: 18, timeBudgetMs: 200, topN: 0, scoreDelta: 0,
    }).nodesSearched, 'nodes'],
    ['Dominório calcularJogadasValidas', () => dominorio.calcularJogadasValidas(dom, 'jogador1')],
    ['Dominório boardToBitboard/eval', () => evaluateAdvanced(...boardToBitboard(dom), 0)],
    ['Gatos & Cães calcularJogadasValidas', () => gatos.calcularJogadasValidas(
      animals.tabuleiro, animals.jogadorAtual, animals.primeiroGatoColocado, animals.primeiroCaoColocado,
    )],
    ['Gatos & Cães toCompactBoard', () => toCompactBoard(animals)],
    ['Gatos & Cães search', () => computeBestMove(animals, 3, { maxDepth: 2, timeLimit: 500, ttSize: 4096 })],
    ['Faísca getJogadasValidas', () => faisca.getJogadasValidas(spark)],
    ['Faísca computeFaisca', () => computeFaisca(sparkRequest).stats.nodes ?? 0, 'nodes'],
    ['Faísca computeFaisca (depth 6)', () => computeFaisca(sparkRequest, { maxDepth: 6 }).stats.nodes ?? 0, 'nodes'],
    ['Y PlayoutBoard', () => { playout.reset(); return playout.finish(1, -1, rng(), true); }],
    ['Y solveTactics', () => solveTactics({
      board: indexed, color: 1, free, connections, available: () => true, complete: () => {},
    })],
    ['Y computeY', () => computeY(triangleRequest, { workLimit: 200 }).stats.nodes ?? 0, 'nodes'],
    ['Y computeY (200 ms budget)', () => computeY(triangleRequest).stats.nodes ?? 0, 'nodes'],
    ['Tournament active match lookup', () => tournament.findActiveMatchForPlayer(fixture, player.id)],
    ['Tournament player code lookup', () => tournament.findPlayerByCode(fixture, player.reconnectionCode)],
    ['Tournament scheduleMatches', () => tournament.scheduleMatches(fixture)],
    ['Tournament computeStandings', () => tournament.computeStandings(fixture)],
  ];

  const dir = mkdtempSync(join(tmpdir(), 'crjm-perf-'));
  try {
    const db = createLearnerCoreDb(getLearnerCoreConfig({ CRJM_LEARNER_DB_PATH: join(dir, 'learner.sqlite') }));
    try {
      const insert = db.query('INSERT INTO users (id, auth_provider, auth_subject, created_at, last_login_at) VALUES (?, ?, ?, ?, ?)');
      const timestamp = '2026-01-01T00:00:00Z';
      db.transaction(() => {
        for (const value of fixture.players) insert.run(value.name, 'benchmark', value.name, timestamp, timestamp);
      })();
      cases.push(['Learner SQLite user lookup', () => db.query('SELECT id FROM users WHERE auth_subject = ?').get(player.name)]);
      let alternate = false;
      cases.push(['Learner SQLite login update', () => {
        alternate = !alternate;
        return db.query('UPDATE users SET last_login_at = ? WHERE id = ?')
          .run(alternate ? '2026-01-02T00:00:00Z' : timestamp, player.name);
      }]);
      return cases.map(measure);
    } finally {
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function benchmarkRust(): Measurement[] {
  const workspaces = ['atari_go_ai', 'dominorio_ai', 'nex_ai', 'produto_ai', 'quelhas'];
  return workspaces.map(workspace => {
    const manifest = join(import.meta.dir, '..', 'wasm', workspace, 'Cargo.toml');
    const child = Bun.spawnSync([
      'cargo', 'test', '--release', '--manifest-path', manifest,
      'bench_release_throughput', '--', '--ignored', '--show-output',
    ], { stdout: 'pipe', stderr: 'inherit' });
    const output = child.stdout.toString();
    const match = /^throughput\t([^\t]+)\t(\d+)\t(\d+)\t(\d+)$/m.exec(output);
    if (child.exitCode !== 0 || !match) throw new Error(`Rust benchmark failed for ${workspace}\n${output}`);
    const [, name, nodesText, durationText, iterationsText] = match;
    const nodes = Number(nodesText);
    const duration = Number(durationText);
    const sampleIterations = Number(iterationsText);
    const nsPerOp = duration / sampleIterations;
    return {
      name: name!, sampleIterations, sampleCount: 1, nsPerOp, opsPerSec: 1e9 / nsPerOp,
      nodesPerOp: nodes / sampleIterations, nodesPerSec: nodes * 1e9 / duration,
    };
  });
}

if (import.meta.main) {
  const { values } = parseArgs({
    args: Bun.argv.slice(2), options: { out: { type: 'string' }, 'skip-rust': { type: 'boolean' } },
  });
  const results = benchmark();
  const rust = values['skip-rust'] ? [] : benchmarkRust();
  console.table([...results, ...rust].map(({ name, nsPerOp, opsPerSec, nodesPerOp, nodesPerSec }) => ({
    operation: name, 'ns/op': nsPerOp.toFixed(1), 'ops/sec': opsPerSec.toFixed(1),
    'nodes/op': nodesPerOp?.toFixed(0) ?? '', 'nodes/sec': nodesPerSec?.toFixed(0) ?? '',
  })));
  if (values.out) await Bun.write(values.out, JSON.stringify({ seed, bun: Bun.version, results, rust }, null, 2) + '\n');
  void sink;
}
