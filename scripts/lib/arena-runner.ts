import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { AIRequestV1, DifficultyLevel, GameId } from '../../src/ai-core';
import { DIFFICULTY_PROFILES } from '../../src/ai-core';
import type { Player } from '../../src/types';
import { readOptionalArg } from '../ai-benchmark-cli';
import { GatosCaesV1Adapter } from '../../src/games/gatos-caes/ai';
import { criarEstadoInicial as criarGatos, isJogadaValida as isGatosLegal, colocarPeca as jogarGatos } from '../../src/games/gatos-caes/logic';
import { DominorioV1Adapter } from '../../src/games/dominorio/ai';
import { criarEstadoInicial as criarDominorio, colocarDomino as jogarDominorio } from '../../src/games/dominorio/logic';
import { QuelhasV1Adapter } from '../../src/games/quelhas/ai';
import { criarEstadoInicial as criarQuelhas, colocarSegmento as jogarQuelhas, recusarTroca } from '../../src/games/quelhas/logic';
import { ProdutoV1Adapter } from '../../src/games/produto/ai/v1-adapter';
import { criarEstadoInicial as criarProduto, colocarPeca as jogarProduto } from '../../src/games/produto/logic';
import { posToKey as produtoKey } from '../../src/games/produto/types';
import { AtariGoV1Adapter } from '../../src/games/atari-go/ai/v1-adapter';
import { calcularJogadasValidas as calcularAtariMoves, criarEstadoInicial as criarAtari, isJogadaValida as isAtariLegal, colocarPedra as jogarAtari } from '../../src/games/atari-go/logic';
import { REGRAS_CRJM_2027, type AtariGoState } from '../../src/games/atari-go/types';
import { NexV1Adapter } from '../../src/games/nex/ai/v1-adapter';
import { criarEstadoInicial as criarNex, executarColocacao, executarSubstituicao, executarSwap, recusarSwap } from '../../src/games/nex/logic';
import { isValidAiAction, type NexAiAction } from '../../src/games/nex/ai/types';

export const LEVELS: DifficultyLevel[] = [1, 2, 3, 4, 5];
export const LADDER: Array<[DifficultyLevel, DifficultyLevel]> = [[2, 1], [3, 2], [4, 3], [5, 4]];
export const CLASSIC_GAME_IDS: GameId[] = ['gatos-caes', 'dominorio', 'quelhas', 'produto', 'atari-go', 'nex'];

export const parseFlag = (name: string): string | null => {
  const args = process.argv.slice(2), i = args.indexOf(`--${name}`);
  return i >= 0 && i + 1 < args.length ? args[i + 1]! : null;
};
export const positiveInt = (raw: string | number | null | undefined, fb: number) => { const v = Number(raw); return Number.isFinite(v) && v > 0 ? Math.trunc(v) : fb; };
export const positiveNum = (raw: string | number | null | undefined, fb: number) => { const v = Number(raw); return Number.isFinite(v) && v > 0 ? v : fb; };
export const parseOptionalSeed = (envName: string): number | null => {
  const raw = parseFlag('seed') ?? process.env[envName];
  if (raw === undefined || raw === null) return null;
  const v = Number(raw);
  return Number.isFinite(v) ? (Math.trunc(v) >>> 0) : null;
};
export const parseProfile = (): 'smoke' | 'classroom' => (parseFlag('profile') === 'classroom' ? 'classroom' : 'smoke');

export function fnv1a32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}
export function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export const createRandom = (seed: number | null) => (seed === null ? Math.random : mulberry32(seed));
export const deriveSeed = (base: number | null, key: string) => (base === null ? null : (base ^ fnv1a32(key)) >>> 0);

export function percentile(values: number[], p: number, mode: 'ceil' | 'floor' | 'floorLen' = 'ceil'): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const raw = mode === 'ceil' ? Math.ceil(p * s.length) - 1 : mode === 'floor' ? Math.floor(p * (s.length - 1)) : Math.floor(p * s.length);
  return Number(s[Math.min(s.length - 1, Math.max(0, raw))]!.toFixed(2));
}

export const winnerForPerspective = (estado: string, strongerAs: Player): 'stronger' | 'weaker' =>
  (estado === 'vitoria-jogador1' && strongerAs === 'jogador1') || (estado === 'vitoria-jogador2' && strongerAs === 'jogador2') ? 'stronger' : 'weaker';

export async function saveStampedArtifacts(baseDir: string, generatedAt: string, files: Record<string, string>) {
  const stamp = generatedAt.replace(/[:]/g, '-').replace(/\..+$/, '');
  const outputDir = join(baseDir, stamp), latestDir = join(baseDir, 'latest');
  await mkdir(outputDir, { recursive: true });
  await mkdir(latestDir, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(outputDir, name), content, 'utf8');
    await writeFile(join(latestDir, name), content, 'utf8');
  }
  return { outputDir, latestDir };
}

export async function writeOptionalCliOutput(result: unknown): Promise<void> {
  const output = readOptionalArg(process.argv, '--output');
  if (!output) return;
  const path = resolve(process.cwd(), output);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
}

export function createAtariGoOpening(seed: number, maxPlies = 4): { state: AtariGoState; plies: number } {
  const rnd = mulberry32(seed);
  let state = criarAtari('vs-computador', REGRAS_CRJM_2027), plies = 0;
  while (plies < maxPlies && state.estado === 'a-jogar') {
    const nexts = calcularAtariMoves(state.tabuleiro, state.jogadorAtual).map(m => jogarAtari(state, m)).filter(n => n.estado === 'a-jogar');
    if (!nexts.length) break;
    state = nexts[Math.floor(rnd() * nexts.length)]!;
    plies++;
  }
  return { state, plies };
}

export async function runMirrorRuns<T>(gamesPerMirror: number, play: (s: DifficultyLevel, w: DifficultyLevel, as: Player, id: string) => Promise<T> | T): Promise<T[]> {
  const runs: T[] = [];
  for (const [s, w] of LADDER) {
    for (let i = 0; i < gamesPerMirror; i++) {
      runs.push(await play(s, w, 'jogador1', `${s}v${w}-A-${i + 1}`));
      runs.push(await play(s, w, 'jogador2', `${s}v${w}-B-${i + 1}`));
    }
  }
  return runs;
}

export interface ClassicGameRunner {
  gameId: GameId;
  initial(): any;
  normalize(state: any): any;
  compute(state: any, level: DifficultyLevel, budgetMs: number, seed: number, tag?: string): Promise<any>;
  apply(state: any, move: any): { state: any; legal: boolean };
  terminate(): void;
}

const sameGrid = (a: { linha: number; coluna: number }, b: { linha: number; coluna: number }) => a.linha === b.linha && a.coluna === b.coluna;

export function createClassicGameRunners(): ClassicGameRunner[] {
  const mk = (adapter: { compute(r: any): Promise<any> }, gameId: GameId) =>
    (state: any, level: DifficultyLevel, budgetMs: number, seed: number, tag = 'ladder') => adapter.compute({
      version: '1.0', requestId: `${tag}-${gameId}-n${level}-${seed}`, gameId, mode: 'competitive', level, state, timeBudgetMs: budgetMs, seed, locale: 'pt-PT',
    } satisfies AIRequestV1<any, any>);
  const gatos = new GatosCaesV1Adapter(), dominorio = new DominorioV1Adapter(), quelhas = new QuelhasV1Adapter();
  const produto = new ProdutoV1Adapter(), atari = new AtariGoV1Adapter(), nex = new NexV1Adapter();
  return [
    { gameId: 'gatos-caes', initial: () => criarGatos('vs-computador'), normalize: s => s, compute: mk(gatos, 'gatos-caes'), terminate: () => gatos.terminate(),
      apply: (s, m) => { const legal = !!m && isGatosLegal(s, m); return { state: legal ? jogarGatos(s, m) : s, legal }; } },
    { gameId: 'dominorio', initial: () => criarDominorio('vs-computador'), normalize: s => s, compute: mk(dominorio, 'dominorio'), terminate: () => dominorio.terminate(),
      apply: (s, m) => { const legal = !!m && s.jogadasValidas.some((c: any) => (sameGrid(c.pos1, m.pos1) && sameGrid(c.pos2, m.pos2)) || (sameGrid(c.pos1, m.pos2) && sameGrid(c.pos2, m.pos1))); return { state: legal ? jogarDominorio(s, m) : s, legal }; } },
    { gameId: 'quelhas', initial: () => criarQuelhas('vs-computador'), normalize: s => s.trocaDisponivel ? recusarTroca(s) : s, compute: mk(quelhas, 'quelhas'), terminate: () => quelhas.terminate(),
      apply: (s, m) => { const legal = !!m && s.jogadasValidas.some((c: any) => sameGrid(c.inicio, m.inicio) && c.orientacao === m.orientacao && c.comprimento === m.comprimento); return { state: legal ? jogarQuelhas(s, m) : s, legal }; } },
    { gameId: 'produto', initial: () => criarProduto('vs-computador'), normalize: s => s, compute: mk(produto, 'produto'), terminate: () => produto.terminate(),
      apply: (s, m) => {
        const ok = !!m && s.tabuleiro[produtoKey(m.pos1)] === 'vazia' && (s.primeiraJogada ? m.pos2 === null : !!m.pos2 && produtoKey(m.pos1) !== produtoKey(m.pos2) && s.tabuleiro[produtoKey(m.pos2)] === 'vazia');
        if (!ok) return { state: s, legal: false };
        let next = jogarProduto(s, m.pos1, m.cor1);
        if (m.pos2 && m.cor2) next = jogarProduto(next, m.pos2, m.cor2);
        return { state: next, legal: true };
      } },
    { gameId: 'atari-go', initial: () => criarAtari('vs-computador'), normalize: s => s, compute: mk(atari, 'atari-go'), terminate: () => atari.terminate(),
      apply: (s, m) => { const legal = !!m && isAtariLegal(s, m); return { state: legal ? jogarAtari(s, m) : s, legal }; } },
    { gameId: 'nex', initial: () => criarNex('vs-computador'), normalize: s => s, compute: mk(nex, 'nex'), terminate: () => nex.terminate(),
      apply: (s, m: NexAiAction | null) => {
        if (!isValidAiAction(s, m) || !m) return { state: s, legal: false };
        if (m.type === 'swap') return { state: executarSwap(s), legal: true };
        if (m.type === 'recusar_swap') return { state: recusarSwap(s), legal: true };
        if (m.type === 'colocar') return { state: executarColocacao(s, { tipo: 'colocacao', posPropria: m.own, posNeutra: m.neutral }), legal: true };
        return { state: executarSubstituicao(s, { tipo: 'substituicao', neutrasParaProprias: [m.n1, m.n2], propriaParaNeutra: m.sacrifice }), legal: true };
      } },
  ];
}

export interface CheckResult { id: string; command: string; durationMs: number; status: 'pass' | 'fail'; exitCode: number; stdoutTail: string; stderrTail: string; }

export function runCheck(id: string, command: string, args: string[], env: Record<string, string> = {}): CheckResult {
  const t0 = Date.now();
  const res = spawnSync(command, args, { cwd: join(import.meta.dir, '..', '..'), env: { ...process.env, ...env }, encoding: 'utf8' });
  const code = res.status ?? 1, tail = (s: string) => (s.length <= 800 ? s : s.slice(-800));
  return { id, command: [command, ...args].join(' '), durationMs: Date.now() - t0, status: code === 0 ? 'pass' : 'fail', exitCode: code, stdoutTail: tail(res.stdout ?? ''), stderrTail: tail(res.stderr ?? '') };
}

export async function readBaselineDigest(kind: 'dominorio' | 'atari-go') {
  try {
    const d = JSON.parse(await readFile(join(import.meta.dir, '..', '..', 'artifacts', `${kind}-baseline`, 'latest', 'baseline.json'), 'utf8'));
    const failedPairs = d.ladder.filter((r: any) => !r.t1Pass).map((r: any) => `N${r.strongerLevel}>N${r.weakerLevel}`);
    const failedLevels = Object.entries(d.t2ByLevel).filter(([, v]: any) => !v.t2Pass).map(([l]) => Number(l)).sort((a, b) => a - b);
    const base = { generatedAt: d.generatedAt, games: d.totals.games, decisions: d.totals.decisions, t1: { failedPairs, passAll: !failedPairs.length }, t2: { failedLevels, passAll: !failedLevels.length } };
    if (kind === 'dominorio') return { ...base, t3Pass: d.t3.t3Pass, t4Pass: d.t4.t4Pass, pedagogy: { p1Pass: d.pedagogy.p1Pass, p5Pass: d.pedagogy.p5Pass, p6Pass: d.pedagogy.p6Pass, p7Pass: d.pedagogy.p7Pass } };
    const failedSteps = d.nC3.monotonicSteps.filter((s: any) => !s.pass).map((s: any) => `N${s.toLevel}>=N${s.fromLevel}`);
    return { ...base, t2Monotonic: { failedSteps, passCount: d.nC3.monotonicPassCount, passRequired: d.nC3.monotonicPassRequired, passAll: d.nC3.passAll } };
  } catch { return null; }
}

export async function runHardeningPhase(phase: 'F3.1' | 'F3.2', checks: CheckResult[], includeAtariGo: boolean): Promise<void> {
  const passed = checks.filter(c => c.status === 'pass').length, failed = checks.length - passed, generatedAt = new Date().toISOString();
  const summary: Record<string, unknown> = { phase, generatedAt, checks, aggregate: { total: checks.length, passed, failed, ok: !failed }, dominorioBaseline: await readBaselineDigest('dominorio') };
  if (includeAtariGo) summary.atariGoBaseline = await readBaselineDigest('atari-go');
  await saveStampedArtifacts(join(import.meta.dir, '..', '..', 'artifacts', 'hardening', phase.toLowerCase()), generatedAt, { 'summary.json': `${JSON.stringify(summary, null, 2)}\n` });
  console.log(JSON.stringify(summary, null, 2));
  if (failed > 0) process.exit(1);
}

export { DIFFICULTY_PROFILES };
