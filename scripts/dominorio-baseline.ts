import { join } from 'node:path';
import type { DifficultyLevel, AIResponseV1 } from '../src/ai-core';
import { DominorioV1Adapter } from '../src/games/dominorio/ai';
import { buildQuickReviewItems } from '../src/games/dominorio/ai/pedagogy-mvp';
import { criarEstadoInicial, isJogadaValida, colocarDomino } from '../src/games/dominorio/logic';
import type { DominorioState, Domino } from '../src/games/dominorio/types';
import { DIFFICULTY_PROFILES, LADDER, LEVELS, parseOptionalSeed, percentile, positiveInt, positiveNum, runMirrorRuns, saveStampedArtifacts, winnerForPerspective } from './lib/arena-runner';

const VERBS = ['prioriza', 'fecha', 'mantém', 'joga', 'protege', 'foca', 'tenta'];
const REASONS = ['ameaça', 'paridade', 'corredor', 'mobilidade', 'final', 'espaço', 'zona'];
const T1_MIN: Record<string, number> = { '2>1': 0.6, '3>2': 0.58, '4>3': 0.56, '5>4': 0.54 };

interface HarnessOptions { gamesPerMirror: number; t4ProbeEveryPly: number; maxPliesPerGame: number; budgetScale: number; seed: number | null; }
interface GameRun {
  gameId: string; strongerLevel: DifficultyLevel; weakerLevel: DifficultyLevel; strongerAs: 'jogador1' | 'jogador2';
  winner: 'stronger' | 'weaker' | 'draw-timeout'; plies: number; p6Passed: boolean;
  decisions: Array<{ level: DifficultyLevel; elapsedMs: number; legal: boolean; explainText: string; bestMoveExists: boolean; p1: boolean; p5: boolean; p7: boolean }>;
  t4Probes: Array<{ ply: number; level: DifficultyLevel; sameMove: boolean; primaryEngine: string; repeatEngine: string }>;
}

const sameDomino = (a: Domino | null, b: Domino | null) => !a || !b ? a === b : (
  `${a.pos1.linha}:${a.pos1.coluna}` === `${b.pos1.linha}:${b.pos1.coluna}` && `${a.pos2.linha}:${a.pos2.coluna}` === `${b.pos2.linha}:${b.pos2.coluna}`
) || (`${a.pos1.linha}:${a.pos1.coluna}` === `${b.pos2.linha}:${b.pos2.coluna}` && `${a.pos2.linha}:${a.pos2.coluna}` === `${b.pos1.linha}:${b.pos1.coluna}`);

const mkReq = (state: DominorioState, level: DifficultyLevel, requestId: string, o: HarnessOptions) => ({
  version: '1.0' as const, requestId, gameId: 'dominorio' as const, mode: 'tutor' as const, level, state,
  timeBudgetMs: Math.max(1, Math.round(DIFFICULTY_PROFILES[level].timeBudgetMs * o.budgetScale)), seed: o.seed ?? undefined, locale: 'pt-PT' as const,
});

async function runGame(adapter: DominorioV1Adapter, sLvl: DifficultyLevel, wLvl: DifficultyLevel, strongerAs: 'jogador1' | 'jogador2', gameId: string, o: HarnessOptions): Promise<GameRun> {
  let state = criarEstadoInicial('dois-jogadores'), ply = 0;
  const decisions: GameRun['decisions'] = [], t4Probes: GameRun['t4Probes'] = [], history: Array<AIResponseV1<Domino, DominorioState>> = [];
  while (state.estado === 'a-jogar' && ply < o.maxPliesPerGame) {
    const level = state.jogadorAtual === strongerAs ? sLvl : wLvl;
    const res = await adapter.compute(mkReq(state, level, `dom-f14-${gameId}-p${ply}`, o));
    history.push(res);
    const bestMove = res.bestMove, legal = bestMove ? isJogadaValida(state, bestMove) : !state.jogadasValidas.length, low = res.explainText.toLowerCase();
    decisions.push({
      level, elapsedMs: res.stats.elapsedMs, legal, explainText: res.explainText, bestMoveExists: bestMove !== null,
      p1: res.explainText.length > 0 && res.explainText.length <= 160 && VERBS.some(v => low.includes(v)),
      p5: REASONS.some(k => low.includes(k)), p7: Boolean(bestMove && res.topMoves.length && res.explainText.length),
    });
    if (o.t4ProbeEveryPly > 0 && ply % o.t4ProbeEveryPly === 0) {
      const rep = await adapter.compute(mkReq(state, level, '-repeat', o));
      t4Probes.push({ ply, level, sameMove: sameDomino(bestMove, rep.bestMove), primaryEngine: res.stats.engine, repeatEngine: rep.stats.engine });
    }
    if (!legal || !bestMove) break;
    state = colocarDomino(state, bestMove);
    ply++;
  }
  const rev = buildQuickReviewItems(history);
  return { gameId, strongerLevel: sLvl, weakerLevel: wLvl, strongerAs, plies: ply, decisions, t4Probes, p6Passed: rev.length >= 1 && rev.length <= 3, winner: state.estado === 'a-jogar' ? 'draw-timeout' : winnerForPerspective(state.estado, strongerAs) };
}

async function main() {
  const options: HarnessOptions = {
    gamesPerMirror: positiveInt(process.env.DOMINORIO_GAMES_PER_MIRROR, 10), t4ProbeEveryPly: positiveInt(process.env.DOMINORIO_T4_PROBE_EVERY_PLY, 6),
    maxPliesPerGame: positiveInt(process.env.DOMINORIO_MAX_PLIES, 64), budgetScale: positiveNum(process.env.DOMINORIO_BUDGET_SCALE, 1), seed: parseOptionalSeed('DOMINORIO_SEED'),
  };
  console.log('[dominorio-baseline] starting', options);
  const adapter = new DominorioV1Adapter();
  const results = await runMirrorRuns(options.gamesPerMirror, (s, w, as, id) => runGame(adapter, s, w, as, id, options)).finally(() => adapter.terminate());
  const elapsed: Record<DifficultyLevel, number[]> = { 1: [], 2: [], 3: [], 4: [], 5: [] };
  let invalidMoves = 0, totalDecisions = 0, p1Ok = 0, p5Ok = 0, p7Ok = 0, p6Ok = 0, t4Probes = 0, t4Divergences = 0;
  for (const r of results) {
    if (r.p6Passed) p6Ok++;
    for (const p of r.t4Probes) { t4Probes++; if (!p.sameMove) t4Divergences++; }
    for (const d of r.decisions) { totalDecisions++; elapsed[d.level].push(d.elapsedMs); if (!d.legal) invalidMoves++; if (d.p1) p1Ok++; if (d.p5) p5Ok++; if (d.p7) p7Ok++; }
  }
  const rate = (n: number, d: number) => (d ? Number((n / d).toFixed(4)) : 0);
  const ladder = LADDER.map(([strongerLevel, weakerLevel]) => {
    const sub = results.filter(r => r.strongerLevel === strongerLevel && r.weakerLevel === weakerLevel);
    const strongerWins = sub.filter(r => r.winner === 'stronger').length, weakerWins = sub.filter(r => r.winner === 'weaker').length;
    const s1 = sub.filter(r => r.strongerAs === 'jogador1'), s2 = sub.filter(r => r.strongerAs === 'jogador2');
    const wr = sub.length ? strongerWins / sub.length : 0;
    return {
      strongerLevel, weakerLevel, games: sub.length, strongerWins, weakerWins, draws: sub.length - strongerWins - weakerWins,
      strongerWinrate: Number(wr.toFixed(4)), strongerWinrateWhenStarts: rate(s1.filter(r => r.winner === 'stronger').length, s1.length),
      strongerWinrateWhenSecond: rate(s2.filter(r => r.winner === 'stronger').length, s2.length), t1Pass: wr >= (T1_MIN[`${strongerLevel}>${weakerLevel}`] ?? 0.6),
    };
  });
  const t2ByLevel = Object.fromEntries(LEVELS.map(l => {
    const p50 = percentile(elapsed[l], 0.5, 'ceil'), p95 = percentile(elapsed[l], 0.95, 'ceil'), budgetMs = DIFFICULTY_PROFILES[l].timeBudgetMs;
    return [l, { p50, p95, budgetMs, t2Pass: p50 <= budgetMs && p95 <= p50 * 2 }];
  })) as Record<DifficultyLevel, { p50: number; p95: number; budgetMs: number; t2Pass: boolean }>;
  const invalidRate = rate(invalidMoves, totalDecisions), divergenceRate = rate(t4Divergences, t4Probes);
  const [p1Rate, p5Rate, p6Rate, p7Rate] = [rate(p1Ok, totalDecisions), rate(p5Ok, totalDecisions), rate(p6Ok, results.length), rate(p7Ok, totalDecisions)];
  const r = {
    generatedAt: new Date().toISOString(), options,
    definitions: {
      technical: {
        T1: 'Winrate espelhado em ladder N+1 vs N por par da família busca clássica: N2>N1>=60%, N3>N2>=58%, N4>N3>=56%, N5>N4>=54%.',
        T2: 'Tempo por decisão por nível em p50/p95; target p50 <= budget N e p95 <= 2x p50.',
        T3: 'Taxa de legalidade da jogada escolhida (isJogadaValida); target 0% inválidas.',
        T4: 'Proxy de estabilidade (TS vs TS repetido): mesma posição + mesmo nível + dois pedidos consecutivos; target divergência <= 15%.',
      },
      pedagogical: {
        P1: 'Feedback curto e acionável: explainText <= 160 chars e com verbo de ação.',
        P5: 'Transparência mínima: explainText contém marcador de causa (ameaça/paridade/corredor/mobilidade/final/espaço/zona).',
        P6: 'Turning points proxy: buildQuickReviewItems(history) retorna 1..3 itens.',
        P7: 'Próximo passo claro proxy: bestMove presente + topMoves não vazio + explainText não vazio.',
      },
    },
    totals: { games: results.length, decisions: totalDecisions }, ladder, t2ByLevel,
    t3: { invalidMoves, totalDecisions, invalidRate, t3Pass: invalidMoves === 0 },
    t4: { mode: 'ts-repeatability-proxy' as const, notes: 'WASM ainda não está ativo no adapter V1 do piloto; T4 mede divergência em repetição TS para manter cobertura até ativação WASM.', probes: t4Probes, divergences: t4Divergences, divergenceRate, t4Pass: divergenceRate <= 0.15 },
    pedagogy: { p1Rate, p5Rate, p6Rate, p7Rate, p1Pass: p1Rate >= 0.9, p5Pass: p5Rate >= 0.85, p6Pass: p6Rate >= 0.9, p7Pass: p7Rate >= 0.9 },
    gameRuns: results,
  };
  const csv = [
    'section,metric,key,value',
    ...r.ladder.flatMap(x => [`T1,stronger_winrate,N${x.strongerLevel}_vs_N${x.weakerLevel},${x.strongerWinrate}`, `T1,stronger_winrate_starts,N${x.strongerLevel}_vs_N${x.weakerLevel},${x.strongerWinrateWhenStarts}`, `T1,stronger_winrate_second,N${x.strongerLevel}_vs_N${x.weakerLevel},${x.strongerWinrateWhenSecond}`, `T1,pass,N${x.strongerLevel}_vs_N${x.weakerLevel},${x.t1Pass}`]),
    ...LEVELS.flatMap(l => { const t = r.t2ByLevel[l]; return [`T2,p50_ms,N${l},${t.p50}`, `T2,p95_ms,N${l},${t.p95}`, `T2,budget_ms,N${l},${t.budgetMs}`, `T2,pass,N${l},${t.t2Pass}`]; }),
    `T3,invalid_rate,global,${invalidRate}`, `T3,pass,global,${r.t3.t3Pass}`, `T4,divergence_rate,global,${divergenceRate}`, `T4,pass,global,${r.t4.t4Pass}`,
    `P,p1_rate,global,${p1Rate}`, `P,p5_rate,global,${p5Rate}`, `P,p6_rate,global,${p6Rate}`, `P,p7_rate,global,${p7Rate}`,
    `P,p1_pass,global,${r.pedagogy.p1Pass}`, `P,p5_pass,global,${r.pedagogy.p5Pass}`, `P,p6_pass,global,${r.pedagogy.p6Pass}`, `P,p7_pass,global,${r.pedagogy.p7Pass}`,
  ].join('\n') + '\n';
  const pf = (ok: boolean) => (ok ? 'PASS' : 'FAIL');
  const md = [
    '# Dominorio F1.4 Baseline (AI vs AI)', '', `- Generated at: ${r.generatedAt}`, `- Games: ${r.totals.games}`, `- Decisions: ${totalDecisions}`, `- Harness mode: ${r.t4.mode}`, '',
    '## Technical Metrics', '', '| Metric | Value | Target | Status |', '| --- | ---: | --- | --- |',
    ...r.ladder.map(x => `| T1 N${x.strongerLevel} vs N${x.weakerLevel} | ${(x.strongerWinrate * 100).toFixed(1)}% | >= ${((T1_MIN[`${x.strongerLevel}>${x.weakerLevel}`] ?? 0.6) * 100).toFixed(0)}% | ${pf(x.t1Pass)} |`),
    ...LEVELS.map(l => { const t = r.t2ByLevel[l]; return `| T2 N${l} p50/p95 | ${t.p50.toFixed(1)}ms / ${t.p95.toFixed(1)}ms | p50 <= ${t.budgetMs}ms; p95 <= 2x p50 | ${pf(t.t2Pass)} |`; }),
    `| T3 legalidade | ${(1 - invalidRate) * 100}% legal | 100% legal | ${pf(r.t3.t3Pass)} |`,
    `| T4 estabilidade | ${(divergenceRate * 100).toFixed(2)}% divergência | <= 15% | ${pf(r.t4.t4Pass)} |`, '',
    '## Pedagogical Proxies', '', '| Metric | Value | Target | Status |', '| --- | ---: | --- | --- |',
    `| P1 (feedback curto + acionável) | ${(p1Rate * 100).toFixed(1)}% | >= 90% | ${pf(r.pedagogy.p1Pass)} |`,
    `| P5 (transparência mínima) | ${(p5Rate * 100).toFixed(1)}% | >= 85% | ${pf(r.pedagogy.p5Pass)} |`,
    `| P6 (turning points 1-3) | ${(p6Rate * 100).toFixed(1)}% | >= 90% | ${pf(r.pedagogy.p6Pass)} |`,
    `| P7 (próximo passo claro) | ${(p7Rate * 100).toFixed(1)}% | >= 90% | ${pf(r.pedagogy.p7Pass)} |`, '',
    '## Notes', '', `- T4 proxy note: ${r.t4.notes}`,
  ].join('\n') + '\n';
  const { outputDir, latestDir } = await saveStampedArtifacts(join(import.meta.dir, '..', 'artifacts', 'dominorio-baseline'), r.generatedAt, { 'baseline.json': JSON.stringify(r, null, 2), 'baseline.csv': csv, 'baseline.md': md });
  console.log(`[dominorio-baseline] artifacts written to ${outputDir}\n[dominorio-baseline] latest snapshot updated at ${latestDir}`);
  console.log(`[dominorio-baseline] done: games=${r.totals.games}, decisions=${totalDecisions}, t1Fails=${r.ladder.filter(x => !x.t1Pass).length}, t2Fails=${LEVELS.filter(l => !r.t2ByLevel[l].t2Pass).length}, t3Pass=${r.t3.t3Pass}, t4Pass=${r.t4.t4Pass}`);
}
main().catch(e => { console.error('[dominorio-baseline] fatal', e); process.exit(1); });
