import type { Server } from 'bun';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { GameId } from '../../ai-core/types';
import type { PatternEvidence } from '../../ai-core/learner-gamification';
import { getLearnerCoreConfig } from './config';
import { getLearnerCoreDb } from './db';
import { LearnerCoreService } from './service';
import { StrategyPracticeService } from './strategy-service';

const json = (data: unknown, init?: ResponseInit) => Response.json(data, init);
const errRes = (error: unknown, status = 400) => json({ error: error instanceof Error ? error.message : 'unexpected error' }, { status });

function safeDecodeURIComponent(value: string): string {
  try { return decodeURIComponent(value); } catch { return ''; }
}

function parseCookies(header: string | null): Record<string, string> {
  if (!header) return {};
  return Object.fromEntries(
    header.split(';').map(c => c.trim().split('=')).filter(([k, ...r]) => k && r.length).map(([k, ...r]) => [k!, safeDecodeURIComponent(r.join('='))]),
  );
}

const sign = (id: string, secret: string) => createHmac('sha256', secret).update(id).digest('base64url');

function decodeSessionCookie(raw: string | undefined, secret: string): string | null {
  if (!raw) return null;
  const sep = raw.lastIndexOf('.');
  if (sep <= 0 || sep === raw.length - 1) return null;
  const sessionId = raw.slice(0, sep);
  const sig = Buffer.from(raw.slice(sep + 1)), exp = Buffer.from(sign(sessionId, secret));
  return sig.byteLength === exp.byteLength && timingSafeEqual(sig, exp) ? sessionId : null;
}

function withSession(req: Request, config: ReturnType<typeof getLearnerCoreConfig>, service: LearnerCoreService) {
  const session = service.ensureSession(decodeSessionCookie(parseCookies(req.headers.get('cookie'))[config.sessionCookieName], config.sessionSecret));
  const value = encodeURIComponent(`${session.sessionId}.${sign(session.sessionId, config.sessionSecret)}`);
  const headers = new Headers({
    'Set-Cookie': `${config.sessionCookieName}=${value}; Path=/; HttpOnly; SameSite=Lax${config.sessionCookieSecure ? '; Secure' : ''}; Max-Age=${config.sessionCookieMaxAgeSeconds}`,
  });
  return { userId: session.userId, headers };
}

export async function handleAppRequest(req: Request, _server: Server<unknown>): Promise<Response> {
  const config = getLearnerCoreConfig();
  const db = getLearnerCoreDb(config);
  const service = new LearnerCoreService(db), strategy = new StrategyPracticeService(db);
  const { pathname } = new URL(req.url);

  if (pathname === '/api/health') return json({ ok: true, service: 'learner-core-v1' });
  if (req.method === 'GET') {
    const getRoutes: Record<string, (userId: string) => unknown> = {
      '/api/auth/session': userId => ({ userId }),
      '/api/learner/dashboard': userId => service.getDashboard(userId),
      '/api/learner/strategy-practice/progress': userId => ({ progress: strategy.progress(userId) }),
    };
    const handler = getRoutes[pathname];
    if (handler) {
      const { userId, headers } = withSession(req, config, service);
      return json(handler(userId), { headers });
    }
  }
  if (req.method === 'POST') {
    const postRoutes: Record<string, { errStatus?: number; run: (userId: string, body: any) => unknown }> = {
      '/api/learner/strategy-practice/start': { run: (u, b) => ({ practice: strategy.start(u, b.gameId as GameId) }) },
      '/api/learner/strategy-practice/hint': { run: (u, b) => ({ practice: strategy.hint(u, b.attemptId) }) },
      '/api/learner/strategy-practice/answer': { run: (u, b) => ({ practice: strategy.answer(u, b.attemptId, b.answer, b.prediction) }) },
      '/api/learner/import-local-profile': { errStatus: 409, run: (u, b) => service.importLocalProfile(u, b.profile) },
      '/api/learner/events/game-completed': { run: (u, b) => service.recordGameCompleted(u, b.gameId, b.won, b.difficultyLevel) },
      '/api/learner/events/review-completed': { run: (u, b) => service.recordReviewCompleted(u, b.gameId, b.contextId) },
      '/api/learner/events/puzzle-solved': { run: (u, b) => service.recordPuzzleSolved(u, b.gameId, { puzzleId: b.puzzleId, usedHint: Boolean(b.usedHint) }) },
      '/api/learner/events/pattern-progress': { run: (u, b) => service.recordPatternProgress(u, b as { gameId: GameId; patternId: string; evidence: PatternEvidence; contextId: string }) },
      '/api/learner/missions/claim': { run: (u, b) => service.claimMissionReward(u, b.missionId) },
    };
    const route = postRoutes[pathname];
    if (route) {
      try {
        const { userId, headers } = withSession(req, config, service);
        return json(route.run(userId, await req.json()), { headers });
      } catch (error) {
        return errRes(error, route.errStatus ?? 400);
      }
    }
  }
  return json({ error: 'not_found', path: pathname }, { status: 404 });
}
