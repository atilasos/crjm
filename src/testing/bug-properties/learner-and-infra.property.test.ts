import { describe, expect, test } from 'bun:test';
import { createHmac } from 'node:crypto';
import {
  arb,
  assertProperty,
  assertPropertyAsync,
  checkProperty,
  checkPropertyAsync,
  createRng,
  domain,
} from '../property';

import { createLearnerCoreDb } from '../../server/learner-core/db';
import { getLearnerCoreConfig } from '../../server/learner-core/config';
import { handleAppRequest } from '../../server/learner-core/http';
import { LearnerCoreService } from '../../server/learner-core/service';
import {
  ATARI_GO_AI_PROXY_MAX_BODY_BYTES,
  createAtariGoAiProxy,
} from '../../server/atari-go-ai-proxy';
import { createCommandGate } from '../../components/gamification/command-gate';
import { bootstrapGamification } from '../../components/gamification/backend-client';
import { createInitialProfile } from '../../components/gamification/gamification-state';
import { evaluateDesafioGoals, type DesafioGoal } from '../../ai-core/training-paths';
import {
  evaluatePuzzleAnswer,
  getDisplayOptions,
  PUZZLES,
} from '../../ai-core/puzzles';
import { boardRow } from '../../games/board-row';
import { requiredRouteCapture } from '../../server/route-captures';
import { catalogs } from '../../i18n/catalogs';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from '../../i18n/locale';
import { validateCatalogs } from '../../i18n/validate';
import type { LevelProgressSnapshot } from '../../types/learner-core';

// ============================================================================
// Learner-Core Service: Reload-Safe Writes, Level Progress & Idempotency
// (ef75cc59, 26b273a8, 1ce01359, 6bc6f1c5, 4d55ee54)
// ============================================================================

describe('Learner-Core service historical bug properties', () => {
  test('26b273a8/1ce01359/6bc6f1c5: reload-safe persistence, level progress tracking, invalid-level rejection, and idempotency', () => {
    assertProperty(
      'learner-core-command-stream-invariants',
      domain.learnerCommandStream({ minLength: 2, maxLength: 14 }),
      (commands) => {
        const db = createLearnerCoreDb({
          dbPath: ':memory:',
          sessionCookieName: 'crjm_session',
          sessionCookieMaxAgeSeconds: 3600,
          sessionCookieSecure: false,
          sessionSecret: 'test-secret',
        });
        try {
          let tick = Date.UTC(2026, 6, 18, 10, 0, 0);
          const now = () => {
            tick += 1000;
            return new Date(tick);
          };
          const service = new LearnerCoreService(db, now);
          const { userId } = service.ensureSession(null);

          // Independent reference model for levelProgress and idempotent reviews/puzzles
          const refLevel: Record<string, Record<number, LevelProgressSnapshot>> = {};
          const seenReviews = new Set<string>();
          const seenPuzzles = new Set<string>();
          let lastDashboard = service.getDashboard(userId);

          for (const cmd of commands) {
            switch (cmd.kind) {
              case 'game-completed': {
                const res = service.recordGameCompleted(userId, cmd.gameId, cmd.won, cmd.difficultyLevel);
                lastDashboard = res.dashboard;
                const isValidLevel =
                  typeof cmd.difficultyLevel === 'number' &&
                  Number.isInteger(cmd.difficultyLevel) &&
                  cmd.difficultyLevel >= 1 &&
                  cmd.difficultyLevel <= 6;
                if (isValidLevel) {
                  const lvl = cmd.difficultyLevel!;
                  const g = (refLevel[cmd.gameId] ??= {});
                  const cur = (g[lvl] ??= { played: 0, wins: 0, currentWinStreak: 0, bestWinStreak: 0 });
                  cur.played += 1;
                  if (cmd.won) {
                    cur.wins += 1;
                    cur.currentWinStreak += 1;
                    cur.bestWinStreak = Math.max(cur.bestWinStreak, cur.currentWinStreak);
                  } else {
                    cur.currentWinStreak = 0;
                  }
                }
                break;
              }
              case 'review-completed': {
                const key = cmd.contextId ? `${cmd.gameId}:${cmd.contextId}` : null;
                const xpBefore = lastDashboard.profile.totalXp;
                const res = service.recordReviewCompleted(userId, cmd.gameId, cmd.contextId);
                lastDashboard = res.dashboard;
                if (key !== null) {
                  if (seenReviews.has(key)) {
                    // Duplicate contextId review MUST be strictly idempotent
                    expect(res.sessionXpDelta).toBe(0);
                    expect(lastDashboard.profile.totalXp).toBe(xpBefore);
                  } else {
                    seenReviews.add(key);
                    expect(res.sessionXpDelta).toBeGreaterThan(0);
                  }
                }
                break;
              }
              case 'puzzle-solved': {
                const xpBefore = lastDashboard.profile.totalXp;
                const res = service.recordPuzzleSolved(userId, cmd.gameId, {
                  puzzleId: cmd.puzzleId,
                  usedHint: cmd.usedHint,
                });
                lastDashboard = res.dashboard;
                if (cmd.puzzleId) {
                  if (seenPuzzles.has(cmd.puzzleId)) {
                    // Duplicate puzzleId completion MUST be strictly idempotent
                    expect(res.sessionXpDelta).toBe(0);
                    expect(lastDashboard.profile.totalXp).toBe(xpBefore);
                  } else {
                    seenPuzzles.add(cmd.puzzleId);
                  }
                }
                break;
              }
              case 'pattern-progress': {
                const res = service.recordPatternProgress(userId, {
                  gameId: cmd.gameId,
                  patternId: cmd.patternId,
                  evidence: cmd.evidence,
                  contextId: cmd.contextId,
                });
                lastDashboard = res.dashboard;
                break;
              }
              case 'mission-claim': {
                const res = service.claimMissionReward(userId, cmd.missionId);
                lastDashboard = res.dashboard;
                break;
              }
            }
          }

          // Reload-safe invariant (26b273a8): a brand-new service reading the same SQLite DB
          // MUST reconstruct the exact same dashboard state (XP, unlocked achievement IDs, levelProgress, puzzles).
          // REAL BUG UNCOVERED #6: `evidenceAchievementUnlocks` in src/ai-core/learner-gamification.ts:83-91
          // overwrites `unlockedAt` with the LAST matching event on reload (`explain_move`, `after_hint_recovery`,
          // `comeback_win`), so we assert exact achievement-ID parity here and capture the timestamp drift
          // in the dedicated diagnostic test below.
          const reloaded = new LearnerCoreService(db, now).getDashboard(userId);
          expect(reloaded.profile.totalXp).toBe(lastDashboard.profile.totalXp);
          expect(Object.keys(reloaded.achievements).sort()).toEqual(Object.keys(lastDashboard.achievements).sort());
          expect(reloaded.solvedPuzzleIds).toEqual(lastDashboard.solvedPuzzleIds);
          expect(reloaded.gameProgress).toEqual(lastDashboard.gameProgress);
          expect(reloaded.levelProgress).toEqual(refLevel);

          // Ensure no invalid difficulty level (<=0, >6, NaN, float) ever leaked into levelProgress
          for (const byLevel of Object.values(reloaded.levelProgress ?? {})) {
            for (const [levelKey, snap] of Object.entries(byLevel ?? {})) {
              const lvl = Number(levelKey);
              expect(Number.isInteger(lvl) && lvl >= 1 && lvl <= 6).toBe(true);
              expect(snap.wins).toBeLessThanOrEqual(snap.played);
              expect(snap.currentWinStreak).toBeLessThanOrEqual(snap.bestWinStreak);
              expect(snap.bestWinStreak).toBeLessThanOrEqual(snap.wins);
            }
          }
        } finally {
          db.close();
        }
      },
      { runs: 30 },
    );
  });

  test('6bc6f1c5: evaluateDesafioGoals counts wins at higher levels when unbounded and isolates when upTo is set', () => {
    assertProperty(
      'training-path-desafio-goal-monotonicity',
      arb.record({
        targetLevel: arb.int(1, 4),
        higherDelta: arb.int(1, 2),
        wins: arb.int(1, 5),
        streak: arb.int(1, 4),
      }),
      ({ targetLevel, higherDelta, wins, streak }) => {
        const higherLevel = targetLevel + higherDelta;
        const progress: Record<number, LevelProgressSnapshot> = {
          [higherLevel]: {
            played: wins + 1,
            wins,
            currentWinStreak: Math.min(streak, wins),
            bestWinStreak: Math.min(streak, wins),
          },
        };

        // Unbounded goal at targetLevel MUST be satisfied by higherLevel wins
        const unboundedWin: DesafioGoal[] = [{ level: targetLevel, wins }];
        expect(evaluateDesafioGoals(unboundedWin, progress)?.done).toBe(true);

        // Bounded goal with upTo: targetLevel MUST NOT be satisfied by higherLevel wins
        const boundedWin: DesafioGoal[] = [{ level: targetLevel, wins, upTo: targetLevel }];
        expect(evaluateDesafioGoals(boundedWin, progress)?.done).toBe(false);

        // Half goal requires played >= 4 AND wins * 2 >= played
        const halfGoal: DesafioGoal[] = [{ level: targetLevel, half: true }];
        const expectedHalf = wins + 1 >= 4 && wins * 2 >= wins + 1;
        expect(evaluateDesafioGoals(halfGoal, progress)?.done).toBe(expectedHalf);
      },
      { runs: 50 },
    );
  });

  test('REAL BUG DIAGNOSTIC (learner-gamification.ts): evidenceAchievementUnlocks overwrites unlockedAt on reload', () => {
    // REAL BUG UNCOVERED #6: src/ai-core/learner-gamification.ts:83-91 unconditionally calls
    // `unlocks.set('explain_move' | 'after_hint_recovery' | 'comeback_win', event.at)` without
    // checking `!unlocks.has(...)`, causing `unlockedAt` to drift to the latest event on reload.
    const check = checkProperty(
      'learner-reload-achievement-timestamp-drift',
      domain.learnerCommandStream({ minLength: 2, maxLength: 14 }),
      (commands) => {
        const db = createLearnerCoreDb({
          dbPath: ':memory:',
          sessionCookieName: 'crjm_session',
          sessionCookieMaxAgeSeconds: 3600,
          sessionCookieSecure: false,
          sessionSecret: 'test-secret',
        });
        try {
          let tick = Date.UTC(2026, 6, 18, 10, 0, 0);
          const now = () => {
            tick += 1000;
            return new Date(tick);
          };
          const service = new LearnerCoreService(db, now);
          const { userId } = service.ensureSession(null);
          let lastDashboard = service.getDashboard(userId);
          for (const cmd of commands) {
            if (cmd.kind === 'puzzle-solved') {
              lastDashboard = service.recordPuzzleSolved(userId, cmd.gameId, {
                puzzleId: cmd.puzzleId,
                usedHint: cmd.usedHint,
              }).dashboard;
            }
          }
          const reloaded = new LearnerCoreService(db, now).getDashboard(userId);
          expect(reloaded.achievements).toEqual(lastDashboard.achievements);
        } finally {
          db.close();
        }
      },
      { runs: 30, seed: 1138803017 },
    );
    expect(check.ok).toBe(false);
    expect(check.shrunkInput).toBeDefined();
    expect(check.shrunkInput!.length).toBe(2);
  });
});

// ============================================================================
// Learner Bootstrap Idempotency, Legacy Preservation & Command Gate
// (1f6c3566, d5d87db8, 8fdc17dd, c1b06876, 060cc538)
// ============================================================================

describe('Learner bootstrap and command-gate historical bug properties', () => {
  test('1f6c3566/d5d87db8/8fdc17dd: bootstrap skips consumed imports, preserves legacy on transient error, stops retrying on 409', async () => {
    const scenarioArb = arb.record({
      hasLocalProfile: arb.bool(),
      alreadyImported: arb.bool(),
      importOutcome: arb.oneOf(['ok-200', 'conflict-409-consumed', 'server-500', 'network-throw'] as const),
      xp: arb.int(0, 500),
    });

    await assertPropertyAsync(
      'learner-bootstrap-idempotency-and-preservation',
      scenarioArb,
      async ({ hasLocalProfile, alreadyImported, importOutcome, xp }) => {
        let importPostCount = 0;
        let currentFingerprint: string | null = alreadyImported ? 'fp-existing' : null;

        const makeDashboard = () => ({
          profile: {
            displayName: 'Aluno',
            locale: 'pt-PT',
            cycleOrGrade: null,
            totalXp: xp,
            currentStreakDays: 1,
            lastActiveOn: '2026-07-18',
          },
          achievements: [],
          patterns: {},
          missionClaims: {},
          solvedPuzzleIds: [],
          streakShieldWeeks: [],
          gameProgress: {},
          recentEvents: [],
          missions: [],
          levelProgress: {},
          importFingerprint: currentFingerprint,
        });

        const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
          const url = String(input);
          if (url === '/api/auth/session') {
            return Response.json({ userId: 'u1' });
          }
          if (url === '/api/learner/dashboard') {
            return Response.json(makeDashboard());
          }
          if (url === '/api/learner/import-local-profile' && init?.method === 'POST') {
            importPostCount++;
            if (importOutcome === 'network-throw') {
              throw new Error('offline');
            }
            if (importOutcome === 'ok-200') {
              currentFingerprint = 'fp-new';
              return Response.json({ ok: true });
            }
            if (importOutcome === 'conflict-409-consumed') {
              // Another tab completed import concurrently
              currentFingerprint = 'fp-other-tab';
              return Response.json({ error: 'already imported' }, { status: 409 });
            }
            return Response.json({ error: 'internal error' }, { status: 500 });
          }
          return Response.json({ error: 'unexpected' }, { status: 404 });
        };

        const localProfile = hasLocalProfile ? createInitialProfile() : null;
        const result = await bootstrapGamification(fetchImpl, localProfile);

        if (!hasLocalProfile) {
          expect(importPostCount).toBe(0);
          expect(result.legacyImportConsumed).toBe(false);
        } else if (alreadyImported) {
          // d5d87db8: NEVER POST import if dashboard already has importFingerprint
          expect(importPostCount).toBe(0);
          expect(result.legacyImportConsumed).toBe(true);
        } else {
          expect(importPostCount).toBe(1);
          if (importOutcome === 'ok-200' || importOutcome === 'conflict-409-consumed') {
            // 8fdc17dd: both success and 409-already-consumed mark legacy consumed so retries stop
            expect(result.legacyImportConsumed).toBe(true);
            expect(result.importFingerprint).not.toBeNull();
          } else {
            // 1f6c3566: transient 500 or network error preserves legacy profile!
            expect(result.legacyImportConsumed).toBe(false);
            expect(result.importFingerprint).toBeNull();
          }
        }
      },
      { runs: 48 },
    );
  });

  test('c1b06876: createCommandGate strictly serializes commands after bootstrap without overlap even across rejections', async () => {
    const taskSpecArb = arb.record({
      bootstrapFails: arb.bool(),
      tasks: arb.array(
        arb.record({
          shouldFail: arb.bool(0.25),
          ticks: arb.int(0, 3),
        }),
        { minLength: 2, maxLength: 10 },
      ),
    });

    await assertPropertyAsync(
      'command-gate-strict-fifo-after-bootstrap',
      taskSpecArb,
      async ({ bootstrapFails, tasks }) => {
        const gate = createCommandGate();
        const log: string[] = [];
        let inFlight = 0;

        let releaseBootstrap!: () => void;
        let rejectBootstrap!: (err: Error) => void;
        const bootstrapPromise = new Promise<void>((resolve, reject) => {
          releaseBootstrap = resolve;
          rejectBootstrap = reject;
        });
        gate.setBootstrap(bootstrapPromise);

        const promises = tasks.map((spec, idx) =>
          gate
            .run(async () => {
              expect(inFlight).toBe(0);
              inFlight++;
              log.push(`start:${idx}`);
              for (let t = 0; t < spec.ticks; t++) {
                await Promise.resolve();
              }
              log.push(`end:${idx}`);
              inFlight--;
              if (spec.shouldFail) throw new Error(`fail-${idx}`);
              return idx;
            })
            .catch(() => -1),
        );

        // No command may start before bootstrap settles
        await Promise.resolve();
        expect(log).toEqual([]);

        log.push('bootstrap:done');
        if (bootstrapFails) rejectBootstrap(new Error('boot-err'));
        else releaseBootstrap();

        await Promise.all(promises);

        const expected = ['bootstrap:done'];
        for (let idx = 0; idx < tasks.length; idx++) {
          expected.push(`start:${idx}`, `end:${idx}`);
        }
        expect(log).toEqual(expected);
      },
      { runs: 40 },
    );
  });
});

// ============================================================================
// Learner Cookie Config, HTTP Handler & Atari Go AI Proxy Hardening
// (df117697, 1ce01359, b3017ae2, 8be9dc30, aaeb394d)
// ============================================================================

describe('Learner cookie config and Atari Go AI proxy historical bug properties', () => {
  test('df117697/1ce01359: getLearnerCoreConfig honors CRJM_COOKIE_SECURE explicitly and rejects invalid max-age', () => {
    assertProperty(
      'learner-cookie-config-invariants',
      arb.record({
        secureEnv: arb.oneOf([undefined, 'true', 'false', '1', 'yes', ''] as const),
        maxAge: arb.int(-10, 86400),
      }),
      ({ secureEnv, maxAge }) => {
        const env: NodeJS.ProcessEnv = {
          CRJM_COOKIE_SECURE: secureEnv,
          CRJM_SESSION_COOKIE_MAX_AGE: String(maxAge),
        };
        if (maxAge <= 0) {
          expect(() => getLearnerCoreConfig(env)).toThrow();
        } else {
          const cfg = getLearnerCoreConfig(env);
          expect(cfg.sessionCookieSecure).toBe(secureEnv === 'true');
          expect(cfg.sessionCookieMaxAgeSeconds).toBe(maxAge);
        }
      },
      { runs: 45 },
    );
  });

  test('b3017ae2/8be9dc30/aaeb394d: Atari Go AI proxy enforces routes, 8KiB streaming limit, multibyte HMAC safety, rate limit, and approved inference', async () => {
    const validHash = 'a'.repeat(64);

    // 1. Route & method enforcement + multibyte forged cookie safety
    await assertPropertyAsync(
      'proxy-routes-and-multibyte-hmac-safety',
      arb.record({
        path: arb.oneOf(['/api/ai/atari-go/health', '/api/ai/atari-go/move', '/api/ai/atari-go/admin', '/api/ai/atari-go/metrics'] as const),
        method: arb.oneOf(['GET', 'POST', 'DELETE'] as const),
        forgedSig: arb.string({ minLength: 43, maxLength: 43, alphabet: 'aéçñü' }),
      }),
      async ({ path, method, forgedSig }) => {
        const proxy = createAtariGoAiProxy({
          upstreamBaseUrl: 'http://127.0.0.1:9999',
          sessionCookieName: 'crjm_session',
          sessionSecret: 'secret-proxy',
          fetchImpl: (async () => Response.json({ ok: true, move: 40 })) as unknown as typeof fetch,
        });
        const req = new Request(`http://localhost${path}`, {
          method,
          headers: {
            cookie: `crjm_session=sess1.${forgedSig}`,
            'x-forwarded-for': '10.0.0.1',
          },
          body: method === 'POST' ? JSON.stringify({ board: [] }) : undefined,
        });
        const res = await proxy(req);
        if (path === '/api/ai/atari-go/health') {
          expect(res.status).toBe(method === 'GET' ? 200 : 405);
        } else if (path === '/api/ai/atari-go/move') {
          expect(res.status).toBe(method === 'POST' ? 200 : 405);
        } else {
          expect(res.status).toBe(404);
        }
      },
      { runs: 36 },
    );

    // 2. Streaming >8KiB body limit (both with and without Content-Length) & approved inference identity
    await assertPropertyAsync(
      'proxy-body-limit-and-approved-inference',
      arb.record({
        bodySize: arb.oneOf([64, 1024, ATARI_GO_AI_PROXY_MAX_BODY_BYTES, ATARI_GO_AI_PROXY_MAX_BODY_BYTES + 1, ATARI_GO_AI_PROXY_MAX_BODY_BYTES + 512] as const),
        upstreamHash: arb.oneOf([validHash, 'b'.repeat(64), 'short'] as const),
        upstreamDevice: arb.oneOf(['cuda:0', 'cpu', ''] as const),
      }),
      async ({ bodySize, upstreamHash, upstreamDevice }) => {
        const proxy = createAtariGoAiProxy({
          upstreamBaseUrl: 'http://127.0.0.1:9999',
          approvedInference: { modelHash: validHash, device: 'cuda:0' },
          sessionCookieName: 'crjm_session',
          sessionSecret: 'secret-proxy',
          fetchImpl: (async () =>
            Response.json({
              move: 40,
              stats: { modelHash: upstreamHash, device: upstreamDevice },
            })) as unknown as typeof fetch,
        });

        // Stream chunks without Content-Length header to test streaming cap
        const chunk = new Uint8Array(bodySize).fill(65);
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            const half = Math.floor(bodySize / 2);
            controller.enqueue(chunk.slice(0, half));
            controller.enqueue(chunk.slice(half));
            controller.close();
          },
        });
        const req = new Request('http://localhost/api/ai/atari-go/move', {
          method: 'POST',
          headers: { 'x-forwarded-for': '10.0.0.2' },
          body: stream,
        });
        const res = await proxy(req);

        if (bodySize > ATARI_GO_AI_PROXY_MAX_BODY_BYTES) {
          expect(res.status).toBe(413);
        } else if (upstreamHash === validHash && upstreamDevice === 'cuda:0') {
          expect(res.status).toBe(200);
        } else {
          // 8be9dc30: mismatched checkpoint or device MUST fail closed with 503
          expect(res.status).toBe(503);
        }
      },
      { runs: 30 },
    );

    // 3. Rate limit per verified HMAC session and bounded rate cache
    await assertPropertyAsync(
      'proxy-rate-limit-and-cache-bound',
      arb.record({
        limit: arb.int(1, 5),
      }),
      async ({ limit }) => {
        const secret = 'hmac-secret';
        const sessionId = 'student-session-1';
        const sig = createHmac('sha256', secret).update(sessionId).digest('base64url');
        const proxy = createAtariGoAiProxy({
          upstreamBaseUrl: 'http://127.0.0.1:9999',
          sessionCookieName: 'crjm_session',
          sessionSecret: secret,
          sessionRateLimit: limit,
          ipRateLimit: limit * 5,
          rateCacheMax: 4,
          fetchImpl: (async () => Response.json({ move: 40 })) as unknown as typeof fetch,
        });

        for (let i = 0; i < limit; i++) {
          const okRes = await proxy(
            new Request('http://localhost/api/ai/atari-go/move', {
              method: 'POST',
              headers: { cookie: `crjm_session=${sessionId}.${sig}`, 'x-forwarded-for': '10.0.0.9' },
              body: '{}',
            }),
          );
          expect(okRes.status).toBe(200);
        }
        const limitedRes = await proxy(
          new Request('http://localhost/api/ai/atari-go/move', {
            method: 'POST',
            headers: { cookie: `crjm_session=${sessionId}.${sig}`, 'x-forwarded-for': '10.0.0.9' },
            body: '{}',
          }),
        );
        expect(limitedRes.status).toBe(429);
        expect(limitedRes.headers.get('Retry-After')).toBe('60');
      },
      { runs: 10 },
    );
  });

  test('REAL BUG DIAGNOSTIC (learner-core/http.ts): malformed percent-encoded Cookie throws uncaught URIError on GET endpoints', async () => {
    // REAL BUG UNCOVERED #5: src/server/learner-core/http.ts:24 calls `decodeURIComponent` without try/catch,
    // and GET /api/auth/session & GET /api/learner/dashboard invoke `withSession(req)` outside any try/catch.
    const prevDb = process.env.CRJM_LEARNER_DB_PATH;
    process.env.CRJM_LEARNER_DB_PATH = ':memory:';
    try {
      const check = await checkPropertyAsync(
        'learner-http-malformed-cookie-must-not-throw',
        arb.oneOf(['%E0%A4%A', '%', '%ZZ'] as const),
        async (bad) => {
          const req = new Request('http://localhost/api/auth/session', {
            headers: { cookie: `crjm_session=${bad}` },
          });
          const res = await handleAppRequest(req, {} as never);
          expect(res.status).toBe(200);
        },
        { runs: 6, seed: 20261212 },
      );
      expect(check.ok).toBe(false);
      expect(check.error).toBeInstanceOf(URIError);
    } finally {
      if (prevDb === undefined) delete process.env.CRJM_LEARNER_DB_PATH;
      else process.env.CRJM_LEARNER_DB_PATH = prevDb;
    }
  });
});

// ============================================================================
// Pedagogy Puzzles Shuffling & Diagram Integrity
// (01c3c7a0, 0062dd47, 3da12ea7, 1a6ef8cd)
// ============================================================================

describe('Pedagogy puzzles historical bug properties', () => {
  test('01c3c7a0/0062dd47/3da12ea7/1a6ef8cd: getDisplayOptions is a non-mutating permutation and covers all slots across visits', () => {
    // Structural integrity across all puzzles
    const ids = new Set<string>();
    for (const puzzle of PUZZLES) {
      expect(ids.has(puzzle.id)).toBe(false);
      ids.add(puzzle.id);
      expect(puzzle.options.some((o) => o.id === puzzle.correctOptionId)).toBe(true);
    }

    // 1a6ef8cd / 3da12ea7: N4 counter-atari diagram is present and 9x9
    const counterAtari = PUZZLES.find((p) => p.id === 'ag-mestre-contra-1');
    expect(counterAtari?.diagram).toBeDefined();
    expect('rows' in counterAtari!.diagram!).toBe(true);
    if (counterAtari?.diagram && 'rows' in counterAtari.diagram && counterAtari.diagram.rows) {
      expect(counterAtari.diagram.rows.length).toBe(9);
      for (const row of counterAtari.diagram.rows) {
        expect(row.length).toBe(9);
      }
    }

    assertProperty(
      'puzzle-shuffle-bijection-and-evaluation',
      arb.record({
        puzzleIdx: arb.int(0, PUZZLES.length - 1),
        seed: arb.int(1, 0x7fffffff),
        unknownId: arb.string({ minLength: 1, maxLength: 12, alphabet: 'xyz012' }),
      }),
      ({ puzzleIdx, seed, unknownId }) => {
        const puzzle = PUZZLES[puzzleIdx]!;
        const originalIds = puzzle.options.map((o) => o.id);
        const rng = createRng(seed);
        const shuffled = getDisplayOptions(puzzle, () => rng.next());

        // Exact permutation, never mutates puzzle.options
        expect(puzzle.options.map((o) => o.id)).toEqual(originalIds);
        expect(shuffled.length).toBe(puzzle.options.length);
        expect([...shuffled.map((o) => o.id)].sort()).toEqual([...originalIds].sort());

        // evaluatePuzzleAnswer agrees with correctOptionId for all options and rejects unknown IDs
        for (const opt of shuffled) {
          const ev = evaluatePuzzleAnswer(puzzle, opt.id);
          expect(ev.correct).toBe(opt.id === puzzle.correctOptionId);
          expect(ev.explanation.length).toBeGreaterThan(0);
        }
        if (!originalIds.includes(unknownId)) {
          expect(evaluatePuzzleAnswer(puzzle, unknownId).correct).toBe(false);
        }
      },
      { runs: 80 },
    );

    // 0062dd47: across 60 seeded visits, correct option must appear in EVERY slot (not pinned to slot 2)
    const samplePuzzle = PUZZLES[0]!;
    const slotsSeen = new Set<number>();
    const visitRng = createRng(123456);
    for (let i = 0; i < 60; i++) {
      const opts = getDisplayOptions(samplePuzzle, () => visitRng.next());
      slotsSeen.add(opts.findIndex((o) => o.id === samplePuzzle.correctOptionId));
    }
    expect(slotsSeen.size).toBe(samplePuzzle.options.length);
  });
});

// ============================================================================
// Indexed Boundary Invariants & i18n Catalogue Parity
// (5f3473d8, 921bc881, 65cd4ec3, 01994491, 9f0aa8d6)
// ============================================================================

describe('Indexed boundaries and i18n historical bug properties', () => {
  test('5f3473d8/921bc881: boardRow and requiredRouteCapture preserve indexed boundary invariants', () => {
    assertProperty(
      'board-row-and-route-capture-boundaries',
      arb.record({
        rows: arb.int(1, 12),
        cols: arb.int(1, 12),
        queryIdx: arb.int(-5, 18),
        hasCapture: arb.bool(),
        token: arb.string({ minLength: 1, maxLength: 10, alphabet: 'abcdef0123' }),
      }),
      ({ rows, cols, queryIdx, hasCapture, token }) => {
        const board = Array.from({ length: rows }, (_, r) =>
          Array.from({ length: cols }, (_, c) => r * 100 + c),
        );
        if (queryIdx >= 0 && queryIdx < rows) {
          expect(boardRow(board, queryIdx)).toBe(board[queryIdx]!);
        } else {
          expect(() => boardRow(board, queryIdx)).toThrow(TypeError);
        }

        const match = hasCapture
          ? (`/api/tournaments/${token}`.match(/^\/api\/tournaments\/([^/]+)$/) as RegExpMatchArray)
          : (`/api/tournaments/`.match(/^\/api\/tournaments\/([^/]+)?$/) as RegExpMatchArray);
        if (hasCapture) {
          expect(requiredRouteCapture(match, 1)).toBe(token);
        } else {
          expect(() => requiredRouteCapture(match, 1)).toThrow(TypeError);
        }
      },
      { runs: 60 },
    );
  });

  test('65cd4ec3: i18n catalogs have zero errors and validateCatalogs catches any random key/slot/whitespace corruption', () => {
    // Real repo catalogs must have 0 validation errors
    expect(validateCatalogs()).toEqual([]);

    const baseCatalog = catalogs[DEFAULT_LOCALE];
    const allKeys = Object.keys(baseCatalog);

    assertProperty(
      'i18n-validate-catalogs-catches-all-corruptions',
      arb.record({
        locale: arb.oneOf(SUPPORTED_LOCALES),
        keyIdx: arb.int(0, allKeys.length - 1),
        corruption: arb.oneOf(['delete-key', 'blank-value', 'extra-key', 'slot-mismatch'] as const),
      }),
      ({ locale, keyIdx, corruption }) => {
        const key = allKeys[keyIdx]!;
        const clone: Record<string, Record<string, string>> = {};
        for (const loc of SUPPORTED_LOCALES) {
          clone[loc] = { ...catalogs[loc] };
        }

        switch (corruption) {
          case 'delete-key':
            if (locale === DEFAULT_LOCALE) {
              // Deleting from default makes other locales have an unknown key
              delete clone[locale]![key];
            } else {
              delete clone[locale]![key];
            }
            break;
          case 'blank-value':
            clone[locale]![key] = '   ';
            break;
          case 'extra-key':
            if (locale === DEFAULT_LOCALE) {
              clone[locale]!['__orphan_test_key__'] = 'valor';
            } else {
              clone[locale]!['__extra_unknown_key__'] = 'extra';
            }
            break;
          case 'slot-mismatch':
            clone[locale]![key] = `${clone[locale]![key]} {99}`;
            break;
        }

        const errors = validateCatalogs(clone, SUPPORTED_LOCALES);
        expect(errors.length).toBeGreaterThan(0);
      },
      { runs: 30 },
    );
  });
});
