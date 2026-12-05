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

const arenaExemptions = {
  'y-arena-commit.ts': 'Gera compromissos de abertura sem executar partidas.',
  'y-arena-data.ts': 'Fornece funções de dados e geração de aberturas.',
  'y-arena-oracle.ts': 'Define e valida posições táticas.',
  'y-arena-runtime.ts': 'Fornece funções de execução e verificação chamadas pelas CLIs.',
  // y-arena.ts entra no hash dos congelamentos reservados do Y: não pode mudar. Toma ele
  // próprio o lock legado do Y, que o benchmark-gate também toma (BENCHMARK_LOCK_PATHS).
  'y-arena.ts': 'Hash congelado; serializa com o lock legado do Y.',
};

test('o gate toma os locks legados que os wrappers com hash congelado já usam', async () => {
  const { BENCHMARK_LOCK_PATHS } = await import('./benchmark-gate');
  const atariWrapper = await readFile(new URL('atari-go-matches/arena.sh', import.meta.url), 'utf8');
  const yArena = await readFile(new URL('y-arena.ts', import.meta.url), 'utf8');
  expect(atariWrapper).toContain('/tmp/crjm-atari-go-arena-$(id -u).lock');
  expect(BENCHMARK_LOCK_PATHS[0] as string).toBe(`/tmp/crjm-atari-go-arena-${process.getuid?.()}.lock`);
  expect(yArena).toContain(`'${BENCHMARK_LOCK_PATHS[1]}'`);
});

test('as arenas e o árbitro passam pelo bloqueio partilhado', async () => {
  const directory = new URL('.', import.meta.url);
  const entries = (await readdir(directory)).filter(file =>
    (/-arena(?:-.+)?\.ts$/.test(file) && !file.endsWith('.test.ts')) || file === 'quelhas-referee.ts');

  for (const file of entries) {
    if (Object.hasOwn(arenaExemptions, file)) continue;
    const source = await readFile(new URL(file, directory), 'utf8');
    expect(source, file).toMatch(/import\s*\{[^}]*\brunUnderBenchmarkLock\b[^}]*\}\s*from\s*['"]\.\/benchmark-gate['"]/);
    expect(source, file).toMatch(/\bawait runUnderBenchmarkLock\(\)/);
    expect(source, file).not.toMatch(/\/tmp\/crjm-[^\r\n]*?\.lock\b/);
  }
});
