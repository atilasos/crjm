import { describe, expect, spyOn, test } from 'bun:test';
import { readdir, readFile } from 'node:fs/promises';
import { assertPairedGameCount, assertVerdictSample } from './benchmark-gate';

describe('amostra para veredictos de arena', () => {
  test('exige pelo menos 50 jogos', () => {
    expect(() => assertVerdictSample({ games: 49, seed: 1, argv: [] })).toThrow(/pelo menos 50 jogos/);
    expect(assertVerdictSample({ games: 50, seed: 1, argv: [] })).toEqual({ verdictEligible: true });
  });

  test.each([undefined, NaN, Infinity, 1.5])('exige uma seed inteira e finita (%s)', seed => {
    expect(() => assertVerdictSample({ games: 50, seed, argv: [] })).toThrow(/seed inteira e finita/);
  });

  test('--smoke marca a amostra como inelegível e emite um aviso', () => {
    const warning = spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(assertVerdictSample({ games: 2, seed: undefined, argv: ['--smoke'] })).toEqual({ verdictEligible: false });
      expect(assertVerdictSample({ games: 50, seed: 1, argv: ['--smoke'] })).toEqual({ verdictEligible: false });
      expect(warning).toHaveBeenCalledWith(expect.stringContaining('não constituem um veredicto'));
    } finally {
      warning.mockRestore();
    }
  });

  test('as aberturas exigem pares completos, mesmo num teste rápido', () => {
    expect(() => assertPairedGameCount(0)).toThrow(/positivo e par/);
    expect(() => assertPairedGameCount(51)).toThrow(/positivo e par/);
    expect(() => assertPairedGameCount(2)).not.toThrow();
  });
});

test('o gate toma os dois locks de máquina partilhados com os benchmarks legados', async () => {
  const { BENCHMARK_LOCK_PATHS } = await import('./benchmark-gate');
  expect(BENCHMARK_LOCK_PATHS[0] as string).toBe(`/tmp/crjm-atari-go-arena-${process.getuid?.()}.lock`);
  expect(BENCHMARK_LOCK_PATHS[1] as string).toBe('/tmp/crjm-y-benchmark.lock');
});

test('as arenas e o árbitro passam pelo bloqueio partilhado', async () => {
  const directory = new URL('.', import.meta.url);
  const entries = (await readdir(directory)).filter(file =>
    (/-arena(?:-.+)?\.ts$/.test(file) && !file.endsWith('.test.ts')) || file === 'quelhas-referee.ts');

  expect(entries.length).toBeGreaterThan(0);
  for (const file of entries) {
    const source = await readFile(new URL(file, directory), 'utf8');
    expect(source, file).toMatch(/import\s*\{[^}]*\brunUnderBenchmarkLock\b[^}]*\}\s*from\s*['"]\.\/benchmark-gate['"]/);
    expect(source, file).toMatch(/\bawait runUnderBenchmarkLock\(\)/);
    expect(source, file).not.toMatch(/\/tmp\/crjm-[^\r\n]*?\.lock\b/);
  }
});
