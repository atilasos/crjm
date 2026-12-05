import { readdir, readlink } from 'node:fs/promises';

// Reuses the two pre-existing machine locks instead of a new path: the Atari Go
// wrappers (arena.sh, evaluate.sh, study.mjs…) and the Y arena/self-play take these
// files themselves, and those scripts are part of frozen study hashes, so they must
// not change. Every gated benchmark takes both, which excludes it from all of them.
const uid = process.getuid?.() ?? 'user';
export const BENCHMARK_LOCK_PATHS = [`/tmp/crjm-atari-go-arena-${uid}.lock`, '/tmp/crjm-y-benchmark.lock'] as const;
export const MIN_VERDICT_GAMES = 50;

export async function runUnderBenchmarkLock(): Promise<boolean> {
  // flock passes its lock descriptor to the re-executed benchmark. Only take the locks
  // this process does not already inherit: re-locking an inherited one would deadlock.
  // Bun.spawn does not pass descriptors above 2 to the child, so the re-executed
  // process learns about locks held by its ancestors from CRJM_BENCHMARK_LOCKS_HELD.
  const descriptors = await readdir('/proc/self/fd');
  const held = await Promise.all(descriptors.map(fd => readlink(`/proc/self/fd/${fd}`).catch(() => '')));
  held.push(...(process.env.CRJM_BENCHMARK_LOCKS_HELD ?? '').split(':'));
  const missing = BENCHMARK_LOCK_PATHS.filter(path => !held.includes(path));
  if (missing.length === 0) return false;

  const child = Bun.spawn([...missing.flatMap(path => ['flock', path]), process.execPath, ...process.argv.slice(1)], {
    stdin: 'inherit', stdout: 'inherit', stderr: 'inherit',
    env: { ...process.env, CRJM_BENCHMARK_LOCKS_HELD: BENCHMARK_LOCK_PATHS.join(':') },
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
