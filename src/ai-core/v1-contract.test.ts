import { expect, test } from 'bun:test';
import type { AIResponseV1 } from './types';
import {
  AI_RESPONSE_V1_LIMITS,
  aiResponseV1Violations,
  normalizeAIResponseV1,
} from './v1-contract';

const limits = AI_RESPONSE_V1_LIMITS;

function makeResponse(overrides: Partial<AIResponseV1<number>> = {}): AIResponseV1<number> {
  return {
    version: '1.0',
    requestId: 'contract-test',
    gameId: 'atari-go',
    mode: 'tutor',
    bestMove: 1,
    topMoves: [{ move: 1, rank: 1 }],
    explainText: 'Observa as respostas do adversário.',
    criticalThreats: [],
    stats: { elapsedMs: 1, usedWasm: false, engine: 'ts-fallback' },
    ...overrides,
  };
}

test('clamps over-limit fields without mutating the response or losing extra fields', () => {
  const completeWords = 'jogada '.repeat(22).trimEnd();
  const input = {
    ...makeResponse({
      topMoves: Array.from({ length: 4 }, (_, move) => ({ move, rank: 1 })),
      explainText: completeWords + ' alternativa segura.',
      criticalThreats: Array.from({ length: 3 }, (_, i) => ({
        id: `threat-${i}`, severity: 'low', title: 'Ameaça', description: 'Verifica a jogada.',
      })),
      turningPoints: Array.from({ length: 4 }, (_, ply) => ({
        ply, playedMove: ply, explanation: 'Revê a jogada.',
      })),
    }),
    hintEngine: { assisted: true },
  };

  const before = structuredClone(input);
  expect(aiResponseV1Violations(input)).toEqual([
    'topMoves must contain at most 3 entries',
    'explainText must contain at most 160 characters',
    'criticalThreats must contain at most 2 entries',
    'turningPoints must contain at most 3 entries',
  ]);
  const normalized = normalizeAIResponseV1(input);

  expect(normalized.topMoves).toEqual(input.topMoves.slice(0, limits.topMoves));
  expect(normalized.explainText).toBe(completeWords + '…');
  expect(normalized.criticalThreats).toEqual(input.criticalThreats?.slice(0, limits.criticalThreats));
  expect(normalized.turningPoints).toEqual(input.turningPoints?.slice(0, limits.turningPoints));
  expect(normalized.hintEngine).toBe(input.hintEngine);
  expect(normalized.stats).toBe(input.stats);
  expect(input).toEqual(before);
  expect(aiResponseV1Violations(normalized)).toEqual([]);
  expect(normalizeAIResponseV1(normalized)).toBe(normalized);
});

test('keeps a valid response and its contents by reference', () => {
  const input = makeResponse({
    explainText: 'a'.repeat(limits.explainText),
    stats: { elapsedMs: 1, usedWasm: true, engine: 'rust-wasm' },
  });

  expect(aiResponseV1Violations(input)).toEqual([]);
  expect(normalizeAIResponseV1(input)).toBe(input);
});

test('clears top moves without a best move and corrects fallback stats', () => {
  const input = makeResponse({
    bestMove: null,
    stats: { elapsedMs: 2, usedWasm: true, engine: 'ts-fallback' },
  });

  expect(aiResponseV1Violations(input)).toEqual([
    'topMoves must be empty when bestMove is null',
    'stats.usedWasm must be false when stats.engine is ts-fallback',
  ]);
  const normalized = normalizeAIResponseV1(input);

  expect(normalized.topMoves).toEqual([]);
  expect(normalized.criticalThreats).toBe(input.criticalThreats);
  expect(normalized).not.toHaveProperty('turningPoints');
  expect(normalized.stats).toEqual({ elapsedMs: 2, usedWasm: false, engine: 'ts-fallback' });
  expect(input.stats.usedWasm).toBe(true);
  expect(aiResponseV1Violations(normalized)).toEqual([]);
});

test.each(['', ' \t\n'])('keeps blank explanation %j so the UI can show its localised fallback', (explainText) => {
  const input = makeResponse({ explainText });

  expect(aiResponseV1Violations(input)).toEqual([]);
  expect(normalizeAIResponseV1(input)).toBe(input);
});


test('ends a long unbroken word with an ellipsis without splitting a surrogate pair', () => {
  const character = '🌱';
  const input = makeResponse({ explainText: character.repeat(limits.explainText) });

  const normalized = normalizeAIResponseV1(input);

  expect(normalized.explainText).toBe(character.repeat(Math.floor((limits.explainText - 1) / 2)) + '…');
  expect(aiResponseV1Violations(normalized)).toEqual([]);
});

test('game AI files with a v1 version literal reference the response normalizer', async () => {
  const gamesDir = new URL('../games/', import.meta.url);
  const files = new Bun.Glob('*/ai/*.ts').scan({ cwd: gamesDir.pathname });
  const missingNormalizer: string[] = [];

  for await (const path of files) {
    if (/\.(test|spec)\.ts$/.test(path)) continue;
    const source = await Bun.file(new URL(path, gamesDir)).text();
    // Every response literal needs its own normalizer call, not just one per file.
    const literals = source.match(/\bversion\s*:\s*['"]1\.0['"]/g)?.length ?? 0;
    const calls = source.match(/\bnormalizeAIResponseV1\(/g)?.length ?? 0;
    if (literals > calls) missingNormalizer.push(`${path} (${literals} literals, ${calls} calls)`);
  }

  expect(missingNormalizer.sort()).toEqual([]);
});
