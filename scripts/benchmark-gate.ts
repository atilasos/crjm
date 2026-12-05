import { readdir, readlink } from 'node:fs/promises';

export const BENCHMARK_LOCK_PATH = `/tmp/crjm-benchmark-${process.getuid?.() ?? 'user'}.lock`;
export const MIN_VERDICT_GAMES = 50;

export async function runUnderBenchmarkLock(): Promise<boolean> {
  // flock passes its lock descriptor to the re-executed benchmark.
  const descriptors = await readdir('/proc/self/fd');
  const paths = await Promise.all(descriptors.map(fd => readlink(`/proc/self/fd/${fd}`).catch(() => '')));
  if (paths.includes(BENCHMARK_LOCK_PATH)) return false;

  const child = Bun.spawn(['flock', BENCHMARK_LOCK_PATH, process.execPath, ...process.argv.slice(1)], {
    stdin: 'inherit', stdout: 'inherit', stderr: 'inherit',
  });
  process.exitCode = await child.exited;
  return true;
}

export function assertVerdictSample({ games, seed, argv = process.argv.slice(2) }: {
  games: number;
  seed: number | undefined;
  argv?: string[];
}): { verdictEligible: boolean } {
  if (argv.includes('--smoke')) {
    console.error('Aviso: os resultados de --smoke não constituem um veredicto.');
    return { verdictEligible: false };
  }
  if (!Number.isInteger(games) || games < MIN_VERDICT_GAMES) {
    throw new Error(`Um veredicto exige pelo menos ${MIN_VERDICT_GAMES} jogos. Para um teste rápido, usa --smoke.`);
  }
  if (!Number.isInteger(seed)) {
    throw new Error('Um veredicto exige uma seed inteira e finita. Para um teste rápido, usa --smoke.');
  }
  return { verdictEligible: true };
}

export function assertPairedGameCount(games: number): void {
  if (!Number.isInteger(games) || games < 2 || games % 2 !== 0) {
    throw new Error('O número de jogos tem de ser um inteiro positivo e par para emparelhar as aberturas.');
  }
}
