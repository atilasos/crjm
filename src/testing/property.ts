/**
 * Zero-dependency property-based testing engine for CRJM.
 *
 * Features:
 * - Deterministic seeded PRNG (SplitMix32 + Mulberry32) for 100% reproducible failures.
 * - Composable arbitraries with structural & delta-debugging shrinking.
 * - Domain generators for all 8 CRJM games, dynamic double-elimination tournaments,
 *   and learner-core command streams.
 */

import type { GameId } from '../games/catalog';
import type { PatternEvidence } from '../ai-core/learner-gamification';

// ============================================================================
// Deterministic Seeded PRNG (SplitMix32 + Mulberry32)
// ============================================================================

export interface Rng {
  /** Uniform float in [0, 1). */
  next(): number;
  /** Uniform uint32 in [0, 2^32 - 1]. */
  nextUint32(): number;
  /** Uniform integer in [min, max] inclusive. */
  nextInt(min: number, max: number): number;
  /** Bernoulli boolean with probability `trueProbability` (default 0.5). */
  nextBool(trueProbability?: number): boolean;
  /** Pick uniformly from a non-empty readonly array. */
  pick<T>(items: readonly T[]): T;
  /** Fork an independent child PRNG stream. */
  fork(): Rng;
}

export function mixSeed32(seed: number): number {
  let z = (seed + 0x9e3779b9) >>> 0;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
  return (z ^ (z >>> 16)) >>> 0;
}

export function createRng(seed: number): Rng {
  let state = (seed >>> 0) || 0x1337c0de;

  const nextUint32 = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };

  const next = (): number => nextUint32() / 0x1_0000_0000;

  const nextInt = (min: number, max: number): number => {
    const lo = Math.ceil(min);
    const hi = Math.floor(max);
    if (lo > hi) {
      throw new RangeError(`nextInt: invalid bounds [${min}, ${max}]`);
    }
    const span = hi - lo + 1;
    return lo + Math.floor(next() * span);
  };

  const nextBool = (trueProbability = 0.5): boolean => next() < trueProbability;

  const pick = <T>(items: readonly T[]): T => {
    if (items.length === 0) {
      throw new RangeError('pick: cannot pick from empty array');
    }
    const index = nextInt(0, items.length - 1);
    return items[index]!;
  };

  const fork = (): Rng => createRng(mixSeed32(nextUint32()));

  return { next, nextUint32, nextInt, nextBool, pick, fork };
}

/**
 * Temporarily overrides `Math.random` with a deterministic PRNG seeded by `seed`.
 * Useful when property-testing domain engines that call `Math.random()` internally.
 */
export function withSeededMathRandom<T>(seed: number, fn: () => T): T {
  const rng = createRng(seed);
  const original = Math.random;
  Math.random = () => rng.next();
  try {
    return fn();
  } finally {
    Math.random = original;
  }
}

// ============================================================================
// Core Arbitrary Interface & Shrinkers
// ============================================================================

export interface Arbitrary<T> {
  generate(rng: Rng, size: number): T;
  shrink(value: T): Iterable<T>;
}

function* shrinkIntToward(value: number, target: number): Iterable<number> {
  if (value === target) return;
  yield target;
  let diff = value - target;
  while (Math.abs(diff) > 1) {
    diff = Math.trunc(diff / 2);
    const candidate = value - diff;
    if (candidate !== value && candidate !== target) {
      yield candidate;
    }
  }
}

/**
 * Delta-debugging array shrinker:
 * 1. Try empty/minLength array immediately.
 * 2. Try removing halves / decreasing chunks (ddmin).
 * 3. Try removing single elements.
 * 4. Try shrinking individual elements in place.
 */
function* shrinkArray<T>(
  items: readonly T[],
  minLength: number,
  shrinkItem: (item: T) => Iterable<T>,
): Iterable<T[]> {
  if (items.length > minLength) {
    if (minLength === 0) {
      yield [];
    } else {
      yield items.slice(0, minLength);
    }

    // Delta-debugging chunk removal
    let chunkSize = Math.floor(items.length / 2);
    while (chunkSize >= 1) {
      for (let start = 0; start < items.length; start += chunkSize) {
        const end = Math.min(items.length, start + chunkSize);
        const remaining = items.length - (end - start);
        if (remaining >= minLength && remaining < items.length) {
          yield [...items.slice(0, start), ...items.slice(end)];
        }
      }
      chunkSize = Math.floor(chunkSize / 2);
    }
  }

  // Element-wise structural shrinking
  for (let i = 0; i < items.length; i++) {
    const current = items[i]!;
    for (const shrunk of shrinkItem(current)) {
      const next = items.slice();
      next[i] = shrunk;
      yield next;
    }
  }
}

// ============================================================================
// Composable Arbitraries (`arb`)
// ============================================================================

const DEFAULT_ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 _-';

export const arb = {
  constant<T>(value: T): Arbitrary<T> {
    return {
      generate: () => value,
      *shrink() {
        // No smaller value
      },
    };
  },

  bool(trueProbability = 0.5): Arbitrary<boolean> {
    return {
      generate: (rng) => rng.nextBool(trueProbability),
      *shrink(value) {
        if (value) yield false;
      },
    };
  },

  int(min: number, max: number): Arbitrary<number> {
    const lo = Math.ceil(min);
    const hi = Math.floor(max);
    if (lo > hi) {
      throw new RangeError(`arb.int: invalid bounds [${min}, ${max}]`);
    }
    const target = lo <= 0 && hi >= 0 ? 0 : lo > 0 ? lo : hi;
    return {
      generate: (rng) => rng.nextInt(lo, hi),
      shrink: (value) => shrinkIntToward(value, target),
    };
  },

  nat(max = 100): Arbitrary<number> {
    return arb.int(0, max);
  },

  float(min = 0, max = 1): Arbitrary<number> {
    if (min > max) {
      throw new RangeError(`arb.float: invalid bounds [${min}, ${max}]`);
    }
    const target = min <= 0 && max >= 0 ? 0 : min > 0 ? min : max;
    return {
      generate: (rng) => min + rng.next() * (max - min),
      *shrink(value) {
        if (value === target) return;
        yield target;
        const mid = (value + target) / 2;
        if (mid !== value && mid !== target) yield mid;
      },
    };
  },

  oneOf<T>(values: readonly T[]): Arbitrary<T> {
    if (values.length === 0) {
      throw new RangeError('arb.oneOf: values must not be empty');
    }
    return {
      generate: (rng) => rng.pick(values),
      *shrink(value) {
        const index = values.indexOf(value);
        if (index > 0) {
          yield values[0]!;
          if (index > 1) yield values[index - 1]!;
        }
      },
    };
  },

  union<T>(arbs: readonly Arbitrary<T>[]): Arbitrary<T> {
    if (arbs.length === 0) {
      throw new RangeError('arb.union: arbs must not be empty');
    }
    return {
      generate(rng, size) {
        return rng.pick(arbs).generate(rng, size);
      },
      *shrink(value) {
        for (const candidate of arbs) {
          for (const shrunk of candidate.shrink(value)) {
            yield shrunk;
            break;
          }
        }
      },
    };
  },

  string(options: { minLength?: number; maxLength?: number; alphabet?: string } = {}): Arbitrary<string> {
    const minLength = options.minLength ?? 0;
    const maxLength = options.maxLength ?? 24;
    const alphabet = options.alphabet ?? DEFAULT_ALPHABET;
    const chars = Array.from(alphabet);
    if (chars.length === 0) {
      throw new RangeError('arb.string: alphabet must not be empty');
    }
    const charArb = arb.oneOf(chars);
    return {
      generate(rng, size) {
        const effectiveMax = Math.max(minLength, Math.min(maxLength, minLength + Math.ceil((maxLength - minLength) * Math.min(1, (size + 5) / 20))));
        const len = rng.nextInt(minLength, effectiveMax);
        let out = '';
        for (let i = 0; i < len; i++) {
          out += rng.pick(chars);
        }
        return out;
      },
      *shrink(value) {
        const graphemes = Array.from(value);
        for (const shrunkChars of shrinkArray(graphemes, minLength, (c) => charArb.shrink(c))) {
          yield shrunkChars.join('');
        }
      },
    };
  },

  array<T>(
    item: Arbitrary<T>,
    options: { minLength?: number; maxLength?: number } = {},
  ): Arbitrary<T[]> {
    const minLength = options.minLength ?? 0;
    const maxLength = options.maxLength ?? 16;
    return {
      generate(rng, size) {
        const effectiveMax = Math.max(
          minLength,
          Math.min(maxLength, minLength + Math.ceil((maxLength - minLength) * Math.min(1, (size + 4) / 16))),
        );
        const len = rng.nextInt(minLength, effectiveMax);
        const out: T[] = [];
        for (let i = 0; i < len; i++) {
          out.push(item.generate(rng, size));
        }
        return out;
      },
      shrink: (value) => shrinkArray(value, minLength, (v) => item.shrink(v)),
    };
  },

  tuple<T extends readonly Arbitrary<unknown>[]>(
    ...arbs: T
  ): Arbitrary<{ [K in keyof T]: T[K] extends Arbitrary<infer U> ? U : never }> {
    type TupleVal = { [K in keyof T]: T[K] extends Arbitrary<infer U> ? U : never };
    return {
      generate(rng, size) {
        return arbs.map((a) => a.generate(rng, size)) as unknown as TupleVal;
      },
      *shrink(value) {
        for (let i = 0; i < arbs.length; i++) {
          const a = arbs[i]!;
          for (const shrunk of a.shrink(value[i])) {
            const next: unknown[] = [...value];
            next[i] = shrunk;
            yield next as unknown as TupleVal;
          }
        }
      },
    };
  },

  record<S extends Record<string, Arbitrary<unknown>>>(
    shape: S,
  ): Arbitrary<{ [K in keyof S]: S[K] extends Arbitrary<infer U> ? U : never }> {
    type RecVal = { [K in keyof S]: S[K] extends Arbitrary<infer U> ? U : never };
    const keys = Object.keys(shape) as Array<keyof S>;
    return {
      generate(rng, size) {
        const out = {} as RecVal;
        for (const key of keys) {
          out[key] = shape[key]!.generate(rng, size) as RecVal[typeof key];
        }
        return out;
      },
      *shrink(value) {
        for (const key of keys) {
          const fieldArb = shape[key]!;
          for (const shrunk of fieldArb.shrink(value[key])) {
            yield { ...value, [key]: shrunk };
          }
        }
      },
    };
  },

  map<A, B>(
    source: Arbitrary<A>,
    forward: (value: A) => B,
    shrinkMapped?: (value: B) => Iterable<B>,
  ): Arbitrary<B> {
    return {
      generate: (rng, size) => forward(source.generate(rng, size)),
      *shrink(value) {
        if (shrinkMapped) {
          yield* shrinkMapped(value);
        }
      },
    };
  },

  filter<T>(
    source: Arbitrary<T>,
    predicate: (value: T) => boolean,
    maxAttempts = 64,
  ): Arbitrary<T> {
    return {
      generate(rng, size) {
        for (let i = 0; i < maxAttempts; i++) {
          const candidate = source.generate(rng, size);
          if (predicate(candidate)) return candidate;
        }
        throw new Error(`arb.filter: failed to satisfy predicate after ${maxAttempts} attempts`);
      },
      *shrink(value) {
        for (const candidate of source.shrink(value)) {
          if (predicate(candidate)) yield candidate;
        }
      },
    };
  },

  chain<A, B>(
    source: Arbitrary<A>,
    fn: (value: A) => Arbitrary<B>,
  ): Arbitrary<B> {
    return {
      generate(rng, size) {
        const a = source.generate(rng, size);
        return fn(a).generate(rng, size);
      },
      *shrink() {
        // Structural shrinking for dependent values is handled at the caller or via record/tuple.
      },
    };
  },
};

// ============================================================================
// Domain Generators (Games, Tournaments, Learner-Core)
// ============================================================================

export interface MoveScript {
  gameId: GameId;
  /** Deterministic index choices at each ply (modulo legal move count). */
  moveChoices: number[];
  /** Whether player 2 accepts swap/pie rule when available (Quelhas, Nex, Y). */
  acceptSwap: boolean;
}

export type TournamentAction =
  | { kind: 'finish-match'; matchPick: number; winnerSide: 1 | 2 }
  | { kind: 'disconnect'; playerPick: number }
  | { kind: 'reconnect'; playerPick: number }
  | { kind: 'eliminate'; playerPick: number }
  | { kind: 'pause'; matchPick: number; bySide: 1 | 2 }
  | { kind: 'resume'; matchPick: number }
  | { kind: 'restart-game'; matchPick: number }
  | { kind: 'restart-match'; matchPick: number }
  | { kind: 'export-import' }
  | { kind: 'ready-toggle'; matchPick: number; side: 1 | 2 };

export interface TournamentScript {
  gameId: GameId;
  playerCount: number;
  rngSeed: number;
  actions: TournamentAction[];
}

export type LearnerCommand =
  | { kind: 'game-completed'; gameId: GameId; won: boolean; difficultyLevel?: number }
  | { kind: 'review-completed'; gameId: GameId; contextId?: string }
  | { kind: 'puzzle-solved'; gameId: GameId; puzzleId?: string; usedHint: boolean }
  | { kind: 'pattern-progress'; gameId: GameId; patternId: string; evidence: PatternEvidence; contextId: string }
  | { kind: 'mission-claim'; missionId: string };

const ALL_GAME_IDS: readonly GameId[] = [
  'atari-go',
  'nex',
  'quelhas',
  'dominorio',
  'produto',
  'gatos-caes',
  'faisca',
  'y',
];

const DIFFICULTY_LEVEL_SAMPLES: readonly (number | undefined)[] = [
  undefined, 1, 2, 3, 4, 5, 6, 0, -1, 7, 2.5, Number.NaN,
];

const MISSION_IDS = ['daily-2-games', 'weekly-2-reviews', 'weekly-3-games'] as const;

export const domain = {
  gameId(): Arbitrary<GameId> {
    return arb.oneOf(ALL_GAME_IDS);
  },

  /**
   * Generates a reproducible legal-move play script for any of the 8 CRJM games.
   * Shrinks by shortening `moveChoices` to the minimal failing prefix!
   */
  gamePlayScript(gameId: GameId, options: { minPlies?: number; maxPlies?: number } = {}): Arbitrary<MoveScript> {
    const minPlies = options.minPlies ?? 1;
    const maxPlies = options.maxPlies ?? 24;
    return arb.record({
      gameId: arb.constant(gameId),
      moveChoices: arb.array(arb.int(0, 10_000), { minLength: minPlies, maxLength: maxPlies }),
      acceptSwap: arb.bool(0.35),
    });
  },

  /**
   * Generates a random dynamic double-elimination tournament action script
   * covering match outcomes, disconnects, reconnects, forfeits/eliminations,
   * pause/resume, restart-game/restart-match, ready toggles, and export/import cycles.
   */
  tournamentScript(
    options: {
      minPlayers?: number;
      maxPlayers?: number;
      minActions?: number;
      maxActions?: number;
      allowEliminate?: boolean;
    } = {},
  ): Arbitrary<TournamentScript> {
    const minPlayers = options.minPlayers ?? 2;
    const maxPlayers = options.maxPlayers ?? 12;
    const minActions = options.minActions ?? 4;
    const maxActions = options.maxActions ?? 32;
    const allowEliminate = options.allowEliminate ?? true;

    const actionArb: Arbitrary<TournamentAction> = {
      generate(rng) {
        const roll = rng.nextInt(0, 99);
        if (roll < 42) {
          return { kind: 'finish-match', matchPick: rng.nextInt(0, 31), winnerSide: rng.nextBool() ? 1 : 2 };
        }
        if (roll < 54) {
          return { kind: 'disconnect', playerPick: rng.nextInt(0, 31) };
        }
        if (roll < 68) {
          return { kind: 'reconnect', playerPick: rng.nextInt(0, 31) };
        }
        if (roll < 74 && allowEliminate) {
          return { kind: 'eliminate', playerPick: rng.nextInt(0, 31) };
        }
        if (roll < 80) {
          return { kind: 'pause', matchPick: rng.nextInt(0, 31), bySide: rng.nextBool() ? 1 : 2 };
        }
        if (roll < 85) {
          return { kind: 'resume', matchPick: rng.nextInt(0, 31) };
        }
        if (roll < 89) {
          return { kind: 'restart-game', matchPick: rng.nextInt(0, 31) };
        }
        if (roll < 92) {
          return { kind: 'restart-match', matchPick: rng.nextInt(0, 31) };
        }
        if (roll < 96) {
          return { kind: 'export-import' };
        }
        return { kind: 'ready-toggle', matchPick: rng.nextInt(0, 31), side: rng.nextBool() ? 1 : 2 };
      },
      *shrink(action) {
        if (action.kind === 'finish-match' && action.winnerSide === 2) {
          yield { ...action, winnerSide: 1 };
        }
      },
    };

    return arb.record({
      gameId: arb.oneOf(ALL_GAME_IDS),
      playerCount: arb.int(minPlayers, maxPlayers),
      rngSeed: arb.int(1, 0x7fffffff),
      actions: arb.array(actionArb, { minLength: minActions, maxLength: maxActions }),
    });
  },

  /**
   * Generates a random learner-core command stream including valid & invalid
   * difficulty levels, duplicate & fresh contextIds/puzzleIds, pattern progress,
   * and mission claims.
   */
  learnerCommandStream(
    options: { minLength?: number; maxLength?: number } = {},
  ): Arbitrary<LearnerCommand[]> {
    const contextPool = ['ctx-1', 'ctx-2', 'ctx-3', 'ctx-4'] as const;
    const puzzlePool = ['gc-centro-1', 'do-paridade-1', 'qu-misere-1', 'ag-atari-1', undefined] as const;
    const patternPool = ['gatos-caes:centro', 'dominorio:paridade', 'atari-go:atari', 'nex:ponte'] as const;

    const cmdArb: Arbitrary<LearnerCommand> = {
      generate(rng) {
        const roll = rng.nextInt(0, 99);
        const gameId = rng.pick(ALL_GAME_IDS);
        if (roll < 40) {
          return {
            kind: 'game-completed',
            gameId,
            won: rng.nextBool(),
            difficultyLevel: rng.pick(DIFFICULTY_LEVEL_SAMPLES),
          };
        }
        if (roll < 58) {
          return {
            kind: 'review-completed',
            gameId,
            contextId: rng.nextBool(0.75) ? rng.pick(contextPool) : undefined,
          };
        }
        if (roll < 76) {
          return {
            kind: 'puzzle-solved',
            gameId,
            puzzleId: rng.pick(puzzlePool),
            usedHint: rng.nextBool(0.3),
          };
        }
        if (roll < 90) {
          return {
            kind: 'pattern-progress',
            gameId,
            patternId: rng.pick(patternPool),
            evidence: rng.pick(['seen', 'used_with_help', 'used_alone'] as const),
            contextId: rng.pick(contextPool),
          };
        }
        return {
          kind: 'mission-claim',
          missionId: rng.pick(MISSION_IDS),
        };
      },
      *shrink() {
        // Array shrinker removes redundant commands directly.
      },
    };

    return arb.array(cmdArb, {
      minLength: options.minLength ?? 1,
      maxLength: options.maxLength ?? 14,
    });
  },
};

// ============================================================================
// Property Runner & Automatic Shrinker
// ============================================================================

export interface PropertyOptions {
  /** Number of test iterations to run (default 50). */
  runs?: number;
  /** Deterministic PRNG seed (default derived from property name). */
  seed?: number;
  /** Maximum shrinking steps when a failure occurs (default 200). */
  maxShrinkSteps?: number;
}

export interface PropertyCheckResult<T> {
  ok: boolean;
  name: string;
  seed: number;
  iterations: number;
  shrinkSteps: number;
  originalInput?: T;
  shrunkInput?: T;
  error?: unknown;
}

export class PropertyFailureError<T = unknown> extends Error {
  readonly propertyName: string;
  readonly seed: number;
  readonly iterations: number;
  readonly shrinkSteps: number;
  readonly originalInput: T;
  readonly shrunkInput: T;
  readonly failureCause: unknown;

  constructor(result: Required<Pick<PropertyCheckResult<T>, 'name' | 'seed' | 'iterations' | 'shrinkSteps' | 'originalInput' | 'shrunkInput' | 'error'>>) {
    const causeMsg = result.error instanceof Error ? result.error.message : String(result.error);
    const formatted = [
      `Property failed: "${result.name}"`,
      `  seed: ${result.seed}`,
      `  iterations: ${result.iterations}`,
      `  shrinkSteps: ${result.shrinkSteps}`,
      `  shrunkInput: ${safeStringify(result.shrunkInput)}`,
      `  cause: ${causeMsg}`,
    ].join('\n');
    super(formatted);
    this.name = 'PropertyFailureError';
    this.propertyName = result.name;
    this.seed = result.seed;
    this.iterations = result.iterations;
    this.shrinkSteps = result.shrinkSteps;
    this.originalInput = result.originalInput;
    this.shrunkInput = result.shrunkInput;
    this.failureCause = result.error;
  }
}

export function hashNameToSeed(name: string): number {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) || 1;
}

export function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value, (_key, v) => {
      if (typeof v === 'bigint') return `${v.toString()}n`;
      if (typeof v === 'number' && Number.isNaN(v)) return 'NaN';
      return v;
    });
  } catch {
    return String(value);
  }
}

function runSyncPredicate<T>(predicate: (input: T) => boolean | void, input: T): { ok: true } | { ok: false; error: unknown } {
  try {
    const res = predicate(input);
    if (res === false) {
      return { ok: false, error: new Error('Predicate returned false') };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error };
  }
}

async function runAsyncPredicate<T>(
  predicate: (input: T) => Promise<boolean | void> | boolean | void,
  input: T,
): Promise<{ ok: true } | { ok: false; error: unknown }> {
  try {
    const res = await predicate(input);
    if (res === false) {
      return { ok: false, error: new Error('Predicate returned false') };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error };
  }
}

/**
 * Checks a synchronous property without throwing, returning full diagnostic metadata
 * including `{ ok, seed, iterations, shrinkSteps, shrunkInput, error }`.
 */
export function checkProperty<T>(
  name: string,
  arbitrary: Arbitrary<T>,
  predicate: (input: T) => boolean | void,
  options: PropertyOptions = {},
): PropertyCheckResult<T> {
  const runs = options.runs ?? 50;
  const seed = options.seed ?? hashNameToSeed(name);
  const maxShrinkSteps = options.maxShrinkSteps ?? 200;
  const rng = createRng(seed);

  for (let i = 1; i <= runs; i++) {
    const input = arbitrary.generate(rng, i);
    const outcome = runSyncPredicate(predicate, input);
    if (!outcome.ok) {
      let best = input;
      let bestError = outcome.error;
      let shrinkSteps = 0;

      while (shrinkSteps < maxShrinkSteps) {
        let improved = false;
        for (const candidate of arbitrary.shrink(best)) {
          if (shrinkSteps >= maxShrinkSteps) break;
          shrinkSteps++;
          const check = runSyncPredicate(predicate, candidate);
          if (!check.ok) {
            best = candidate;
            bestError = check.error;
            improved = true;
            break;
          }
        }
        if (!improved) break;
      }

      return {
        ok: false,
        name,
        seed,
        iterations: i,
        shrinkSteps,
        originalInput: input,
        shrunkInput: best,
        error: bestError,
      };
    }
  }

  return { ok: true, name, seed, iterations: runs, shrinkSteps: 0 };
}

/**
 * Asserts a synchronous property; on failure shrinks to a minimal counterexample
 * and throws `PropertyFailureError` containing `{ seed, iterations, shrunkInput }`.
 */
export function assertProperty<T>(
  name: string,
  arbitrary: Arbitrary<T>,
  predicate: (input: T) => boolean | void,
  options: PropertyOptions = {},
): PropertyCheckResult<T> {
  const result = checkProperty(name, arbitrary, predicate, options);
  if (!result.ok) {
    throw new PropertyFailureError({
      name: result.name,
      seed: result.seed,
      iterations: result.iterations,
      shrinkSteps: result.shrinkSteps,
      originalInput: result.originalInput as T,
      shrunkInput: result.shrunkInput as T,
      error: result.error,
    });
  }
  return result;
}

/**
 * Checks an asynchronous property without throwing, returning full diagnostic metadata.
 */
export async function checkPropertyAsync<T>(
  name: string,
  arbitrary: Arbitrary<T>,
  predicate: (input: T) => Promise<boolean | void> | boolean | void,
  options: PropertyOptions = {},
): Promise<PropertyCheckResult<T>> {
  const runs = options.runs ?? 35;
  const seed = options.seed ?? hashNameToSeed(name);
  const maxShrinkSteps = options.maxShrinkSteps ?? 120;
  const rng = createRng(seed);

  for (let i = 1; i <= runs; i++) {
    const input = arbitrary.generate(rng, i);
    const outcome = await runAsyncPredicate(predicate, input);
    if (!outcome.ok) {
      let best = input;
      let bestError = outcome.error;
      let shrinkSteps = 0;

      while (shrinkSteps < maxShrinkSteps) {
        let improved = false;
        for (const candidate of arbitrary.shrink(best)) {
          if (shrinkSteps >= maxShrinkSteps) break;
          shrinkSteps++;
          const check = await runAsyncPredicate(predicate, candidate);
          if (!check.ok) {
            best = candidate;
            bestError = check.error;
            improved = true;
            break;
          }
        }
        if (!improved) break;
      }

      return {
        ok: false,
        name,
        seed,
        iterations: i,
        shrinkSteps,
        originalInput: input,
        shrunkInput: best,
        error: bestError,
      };
    }
  }

  return { ok: true, name, seed, iterations: runs, shrinkSteps: 0 };
}

/**
 * Asserts an asynchronous property; on failure shrinks to a minimal counterexample
 * and throws `PropertyFailureError` containing `{ seed, iterations, shrunkInput }`.
 */
export async function assertPropertyAsync<T>(
  name: string,
  arbitrary: Arbitrary<T>,
  predicate: (input: T) => Promise<boolean | void> | boolean | void,
  options: PropertyOptions = {},
): Promise<PropertyCheckResult<T>> {
  const result = await checkPropertyAsync(name, arbitrary, predicate, options);
  if (!result.ok) {
    throw new PropertyFailureError({
      name: result.name,
      seed: result.seed,
      iterations: result.iterations,
      shrinkSteps: result.shrinkSteps,
      originalInput: result.originalInput as T,
      shrunkInput: result.shrunkInput as T,
      error: result.error,
    });
  }
  return result;
}
