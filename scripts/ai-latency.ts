import {
  createClassicGameRunners, DIFFICULTY_PROFILES, LEVELS, parseProfile,
  percentile as sharedPercentile, writeOptionalCliOutput,
} from './lib/arena-runner';

export interface LevelLatencySummary {
  budgetMs: number; p50Ms: number; p95Ms: number; illegalMoves: number; limitMs: number; pass: boolean;
}

export const percentile = (values: number[], p: number): number => sharedPercentile(values, p, 'ceil');

export function summarizeLevel(budgetMs: number, samples: number[], illegalMoves: number): LevelLatencySummary {
  const p50Ms = percentile(samples, 0.5);
  const p95Ms = percentile(samples, 0.95);
  const limitMs = budgetMs * 2 + 100;
  return { budgetMs, p50Ms, p95Ms, illegalMoves, limitMs, pass: illegalMoves === 0 && p95Ms <= limitMs };
}

export async function runLatencyHarness(profile = parseProfile()) {
  const samplesPerLevel = profile === 'classroom' ? 3 : 1;
  const runners = createClassicGameRunners();
  const games: Record<string, Record<string, LevelLatencySummary & { engines: string[] }>> = {};
  try {
    for (const runner of runners) {
      const gameLevels: Record<string, LevelLatencySummary & { engines: string[] }> = {};
      games[runner.gameId] = gameLevels;
      for (const level of LEVELS) {
        const samples: number[] = [];
        let illegalMoves = 0;
        const engines = new Set<string>();
        const budgetMs = DIFFICULTY_PROFILES[level].timeBudgetMs;
        for (let sample = 0; sample < samplesPerLevel; sample++) {
          const state = runner.initial();
          const started = performance.now();
          const response = await runner.compute(state, level, budgetMs, 20260710 + level * 100 + sample, 'latency');
          samples.push(performance.now() - started);
          if (!runner.apply(state, response.bestMove).legal) illegalMoves += 1;
          engines.add(response.stats.engine);
        }
        gameLevels[`N${level}`] = { ...summarizeLevel(budgetMs, samples, illegalMoves), engines: [...engines] };
      }
    }
  } finally { for (const r of runners) r.terminate(); }

  const failed = Object.entries(games).flatMap(([g, lvls]) => Object.entries(lvls).filter(([, s]) => !s.pass).map(([l]) => `${g}:${l}`));
  return {
    generatedAt: new Date().toISOString(), profile, samplesPerLevel,
    gate: '0 jogadas ilegais; p95 <= 2 × budget + 100 ms', pass: failed.length === 0, failed, games,
  };
}

if (import.meta.main) {
  runLatencyHarness().then(async result => {
    await writeOptionalCliOutput(result);
    console.log(JSON.stringify(result, null, 2));
    if (!result.pass) process.exitCode = 1;
  }).catch(e => { console.error('[ai-latency] fatal', e); process.exitCode = 1; });
}
