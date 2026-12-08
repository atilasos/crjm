import { GAME_IDS } from '../../games/catalog';
import { DEFAULT_LOCALE, localeOrDefault } from '../../i18n/locale';
import { Database } from 'bun:sqlite';
import type { GameId } from '../../ai-core/types';
import { STARTER_MISSIONS } from '../../ai-core/gamification';
import {
  claimMissionReward, createInitialProfile, getMissionProgress, hydrateProfileFromSnapshot,
  recordGameCompletion, recordPatternProgress, recordPuzzleSolved, recordReviewCompletion,
  sanitizeProfile, type GamificationEvent, type GamificationProfile, type PatternEvidence, type PatternProgress,
} from '../../ai-core/learner-gamification';
import type { LearnerCommandResponse, LearnerDashboardPayload } from '../../types/learner-core';

type EventRow = { id: string; game_id: GameId; event_type: 'game_completed' | 'review_completed'; occurred_at: string; won: number | null; xp_delta: number; difficulty_level?: number | null };
type ProfileRow = { display_name: string; locale: string; cycle_or_grade: string | null; total_xp: number; current_streak_days: number; last_active_on: string | null; created_at: string; updated_at: string };
const PROFILE_SQL = 'SELECT display_name, locale, cycle_or_grade, total_xp, current_streak_days, last_active_on, created_at, updated_at FROM learner_profiles WHERE user_id = ?';

export class LearnerCoreService {
  constructor(private readonly db: Database, private readonly now: () => Date = () => new Date()) {}

  private runInTransaction<T>(work: () => T): T {
    const sp = `learner_core_${crypto.randomUUID().replace(/-/g, '_')}`;
    this.db.exec(`SAVEPOINT ${sp}`);
    try { const res = work(); this.db.exec(`RELEASE SAVEPOINT ${sp}`); return res; }
    catch (err) { this.db.exec(`ROLLBACK TO SAVEPOINT ${sp}`); this.db.exec(`RELEASE SAVEPOINT ${sp}`); throw err; }
  }

  ensureSession(sessionId: string | null): { sessionId: string; userId: string; created: boolean } {
    const nowIso = this.now().toISOString();
    if (sessionId) {
      const existing = this.db.query<{ id: string; user_id: string }, [string]>('SELECT id, user_id FROM auth_sessions WHERE id = ?').get(sessionId);
      if (existing) {
        this.db.query('UPDATE auth_sessions SET last_seen_at = ? WHERE id = ?').run(nowIso, sessionId);
        this.db.query('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso, existing.user_id);
        return { sessionId, userId: existing.user_id, created: false };
      }
    }
    const userId = crypto.randomUUID(), nextSessionId = crypto.randomUUID();
    this.runInTransaction(() => {
      this.db.query('INSERT INTO users (id, auth_provider, auth_subject, role, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?)').run(userId, 'dev-session', userId, 'learner', nowIso, nowIso);
      this.db.query('INSERT INTO learner_profiles (user_id, display_name, locale, cycle_or_grade, total_xp, current_streak_days, last_active_on, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 0, NULL, ?, ?)').run(userId, `Aluno ${userId.slice(0, 8)}`, DEFAULT_LOCALE, null, nowIso, nowIso);
      this.db.query('INSERT INTO auth_sessions (id, user_id, created_at, last_seen_at) VALUES (?, ?, ?, ?)').run(nextSessionId, userId, nowIso, nowIso);
    });
    return { sessionId: nextSessionId, userId, created: true };
  }

  getDashboard(userId: string): LearnerDashboardPayload { return this.toDashboardPayload(userId, this.reconstructProfile(userId)); }

  private commit(userId: string, before: GamificationProfile, after: GamificationProfile, write: () => void): LearnerCommandResponse {
    this.runInTransaction(() => { write(); this.syncSnapshotTables(userId, after); });
    return this.buildCommandResponse(userId, before, after);
  }

  recordGameCompleted(userId: string, gameId: GameId, won: boolean, difficultyLevel?: number): LearnerCommandResponse {
    const before = this.reconstructProfile(userId), now = this.now(), nowIso = now.toISOString();
    const { profile: after } = recordGameCompletion(before, gameId, { won, now });
    const level = Number.isInteger(difficultyLevel) && difficultyLevel! >= 1 && difficultyLevel! <= 6 ? difficultyLevel! : null;
    return this.commit(userId, before, after, () => {
      this.insertEvent(userId, { id: crypto.randomUUID(), game_id: gameId, event_type: 'game_completed', occurred_at: nowIso, won: won ? 1 : 0, xp_delta: 10 + (won ? 8 : 0), difficulty_level: level });
      if (level !== null) {
        const w = won ? 1 : 0;
        this.db.query(`INSERT INTO learner_level_progress (user_id, game_id, difficulty_level, played_count, win_count, current_win_streak, best_win_streak, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?, ?) ON CONFLICT (user_id, game_id, difficulty_level) DO UPDATE SET played_count = played_count + 1, win_count = win_count + excluded.win_count, current_win_streak = CASE WHEN excluded.win_count = 1 THEN current_win_streak + 1 ELSE 0 END, best_win_streak = MAX(best_win_streak, CASE WHEN excluded.win_count = 1 THEN current_win_streak + 1 ELSE 0 END), updated_at = excluded.updated_at`).run(userId, gameId, level, w, w, w, nowIso);
      }
    });
  }

  recordReviewCompleted(userId: string, gameId: GameId, contextId?: string): LearnerCommandResponse {
    if (contextId !== undefined && (typeof contextId !== 'string' || !contextId.trim() || contextId.length > 200)) throw new Error('invalid review context');
    const eventId = contextId === undefined ? crypto.randomUUID() : JSON.stringify([userId, gameId, 'review', contextId]);
    const before = this.reconstructProfile(userId);
    if (this.db.query('SELECT id FROM learner_activity_events WHERE id = ?').get(eventId)) return this.buildCommandResponse(userId, before, before);
    const now = this.now(), { profile: after } = recordReviewCompletion(before, gameId, now);
    return this.commit(userId, before, after, () => this.insertEvent(userId, { id: eventId, game_id: gameId, event_type: 'review_completed', occurred_at: now.toISOString(), won: null, xp_delta: 10 }));
  }

  recordPuzzleSolved(userId: string, gameId: GameId, evidence: { puzzleId?: string; usedHint?: boolean } = {}): LearnerCommandResponse {
    const before = this.reconstructProfile(userId);
    if (evidence.puzzleId && before.solvedPuzzleIds.includes(evidence.puzzleId)) return this.buildCommandResponse(userId, before, before);
    const now = this.now(), res = recordPuzzleSolved(before, gameId, now, evidence);
    return res.awarded ? this.commit(userId, before, res.profile, () => this.insertPuzzleRow(userId, gameId, now.toISOString(), evidence.puzzleId, evidence.usedHint, false)) : this.buildCommandResponse(userId, before, before);
  }

  recordPatternProgress(userId: string, input: { gameId: GameId; patternId: string; evidence: PatternEvidence; contextId: string }): LearnerCommandResponse {
    const before = this.reconstructProfile(userId), { profile: after } = recordPatternProgress(before, { ...input, now: this.now() });
    if (after === before) return this.buildCommandResponse(userId, before, after);
    const progress = after.patterns[input.patternId];
    return this.commit(userId, before, after, () => {
      if (!progress) throw new TypeError('Changed pattern profile is missing its progress.');
      this.upsertPatternRow(userId, input.patternId, input.gameId, progress);
    });
  }

  claimMissionReward(userId: string, missionId: string): LearnerCommandResponse {
    const before = this.reconstructProfile(userId), now = this.now(), res = claimMissionReward(before, missionId, now);
    const claimKey = res.claimed ? Object.keys(res.profile.missionClaims).find(k => !before.missionClaims[k]) : undefined;
    const mission = claimKey ? getMissionProgress(before, now).find(m => m.id === missionId) : undefined;
    if (!claimKey || !mission) return this.buildCommandResponse(userId, before, before);
    return this.commit(userId, before, res.profile, () => {
      this.db.query('INSERT INTO learner_mission_claims (user_id, mission_id, period_key, reward_xp, claimed_at) VALUES (?, ?, ?, ?, ?)').run(userId, missionId, claimKey.slice(missionId.length + 1), mission.rewardXp, now.toISOString());
    });
  }

  importLocalProfile(userId: string, rawProfile: unknown): LearnerDashboardPayload {
    const sanitized = sanitizeProfile(rawProfile);
    sanitized.sessionXp = 0;
    const fingerprint = new Bun.CryptoHasher('sha256').update(JSON.stringify(sanitized)).digest('hex');
    const existing = this.db.query<{ fingerprint: string }, [string]>('SELECT fingerprint FROM learner_import_markers WHERE user_id = ?').get(userId);
    if (existing && existing.fingerprint !== fingerprint) throw new Error('different import payload already recorded for this learner');
    if (!existing) {
      this.runInTransaction(() => {
        this.db.query('INSERT INTO learner_import_markers (user_id, fingerprint, imported_at) VALUES (?, ?, ?)').run(userId, fingerprint, this.now().toISOString());
        for (const t of ['learner_activity_events', 'learner_puzzle_events', 'learner_puzzle_completions', 'learner_streak_shields', 'learner_pattern_progress', 'learner_mission_claims']) {
          this.db.query(`DELETE FROM ${t} WHERE user_id = ?`).run(userId);
        }
        for (const e of sanitized.recentEvents) {
          if (e.type === 'puzzle_solved') this.insertPuzzleRow(userId, e.gameId, e.at, e.puzzleId, e.usedHint, true);
          else this.insertEvent(userId, { id: crypto.randomUUID(), game_id: e.gameId, event_type: e.type, occurred_at: e.at, won: e.type === 'game_completed' ? (e.won ? 1 : 0) : null, xp_delta: e.type === 'review_completed' ? 10 : 10 + (e.won ? 8 : 0) });
        }
        for (const [patternId, p] of Object.entries(sanitized.patterns)) this.upsertPatternRow(userId, patternId, patternId.split(':')[0] as GameId, p);
        for (const [key, claim] of Object.entries(sanitized.missionClaims)) {
          const sep = key.lastIndexOf(':');
          if (sep <= 0) continue;
          const missionId = key.slice(0, sep);
          this.db.query('INSERT INTO learner_mission_claims (user_id, mission_id, period_key, reward_xp, claimed_at) VALUES (?, ?, ?, ?, ?)').run(userId, missionId, key.slice(sep + 1), STARTER_MISSIONS.find(m => m.id === missionId)?.rewardXp ?? 0, claim.claimedAt);
        }
        this.syncSnapshotTables(userId, sanitized);
      });
    }
    return this.getDashboard(userId);
  }

  private buildCommandResponse(userId: string, before: GamificationProfile, after: GamificationProfile): LearnerCommandResponse {
    const beforeIds = new Set(Object.keys(before.achievements));
    return { dashboard: this.toDashboardPayload(userId, after), sessionXpDelta: after.totalXp - before.totalXp, unlockedAchievementIds: Object.keys(after.achievements).filter(id => !beforeIds.has(id)) };
  }

  private toDashboardPayload(userId: string, profile: GamificationProfile): LearnerDashboardPayload {
    const rec = this.db.query<ProfileRow, [string]>(PROFILE_SQL).get(userId);
    if (!rec) throw new Error(`learner profile missing for ${userId}`);
    const importRow = this.db.query<{ fingerprint: string }, [string]>('SELECT fingerprint FROM learner_import_markers WHERE user_id = ?').get(userId);
    const levelProgress: LearnerDashboardPayload['levelProgress'] = {};
    for (const r of this.db.query<{ game_id: GameId; difficulty_level: number; played_count: number; win_count: number; current_win_streak: number; best_win_streak: number }, [string]>('SELECT game_id, difficulty_level, played_count, win_count, current_win_streak, best_win_streak FROM learner_level_progress WHERE user_id = ?').all(userId)) {
      (levelProgress[r.game_id] ??= {})[r.difficulty_level] = { played: r.played_count, wins: r.win_count, currentWinStreak: r.current_win_streak, bestWinStreak: r.best_win_streak };
    }
    return {
      profile: { userId, displayName: rec.display_name, locale: localeOrDefault(rec.locale), cycleOrGrade: rec.cycle_or_grade, totalXp: profile.totalXp, currentStreakDays: profile.streakDays, lastActiveOn: profile.lastActiveDate, createdAt: rec.created_at, updatedAt: rec.updated_at },
      gameProgress: profile.gameProgress, levelProgress, achievements: profile.achievements, patterns: profile.patterns, missionClaims: profile.missionClaims,
      solvedPuzzleIds: profile.solvedPuzzleIds, streakShieldWeeks: profile.streakShieldWeeks, missions: getMissionProgress(profile, this.now()), recentEvents: profile.recentEvents, importFingerprint: importRow?.fingerprint ?? null,
    };
  }

  private reconstructProfile(userId: string): GamificationProfile {
    const profileRow = this.db.query<ProfileRow, [string]>(PROFILE_SQL).get(userId);
    if (!profileRow) return createInitialProfile();
    const progRows = this.db.query<{ game_id: GameId; played_count: number; win_count: number; review_count: number; rules_level: number; strategy_level: number; mastery_level: number }, [string]>('SELECT game_id, played_count, win_count, review_count, rules_level, strategy_level, mastery_level FROM learner_game_progress WHERE user_id = ?').all(userId);
    const gameProgress = Object.fromEntries(GAME_IDS.map(g => {
      const r = progRows.find(e => e.game_id === g);
      return [g, { played: r?.played_count ?? 0, wins: r?.win_count ?? 0, reviews: r?.review_count ?? 0, rules: r?.rules_level ?? 0, strategy: r?.strategy_level ?? 0, mastery: r?.mastery_level ?? 0 }];
    })) as GamificationProfile['gameProgress'];
    const activityEvents: GamificationEvent[] = this.db.query<EventRow, [string]>('SELECT id, game_id, event_type, occurred_at, won, xp_delta FROM learner_activity_events WHERE user_id = ? ORDER BY occurred_at ASC, id ASC').all(userId)
      .map(r => ({ type: r.event_type, gameId: r.game_id, at: r.occurred_at, won: r.event_type === 'game_completed' ? Boolean(r.won) : undefined }));
    const puzzleEvents: GamificationEvent[] = this.db.query<{ game_id: GameId; occurred_at: string }, [string]>('SELECT game_id, occurred_at FROM learner_puzzle_events WHERE user_id = ? ORDER BY occurred_at ASC, id ASC').all(userId)
      .map(r => ({ type: 'puzzle_solved', gameId: r.game_id, at: r.occurred_at }));
    const puzzleCompletions: GamificationEvent[] = this.db.query<{ puzzle_id: string; game_id: GameId; used_hint: number; occurred_at: string }, [string]>('SELECT puzzle_id, game_id, used_hint, occurred_at FROM learner_puzzle_completions WHERE user_id = ? ORDER BY occurred_at ASC, puzzle_id ASC').all(userId)
      .map(r => ({ type: 'puzzle_solved', gameId: r.game_id, at: r.occurred_at, puzzleId: r.puzzle_id, usedHint: Boolean(r.used_hint) }));
    const patterns = Object.fromEntries(
      this.db.query<{ pattern_id: string; state: PatternProgress['state']; solo_context_ids_json: string; updated_at: string }, [string]>('SELECT pattern_id, state, solo_context_ids_json, updated_at FROM learner_pattern_progress WHERE user_id = ?').all(userId).map(r => {
        let soloContextIds: string[] = [];
        try { const p = JSON.parse(r.solo_context_ids_json); if (Array.isArray(p)) soloContextIds = p.filter((v): v is string => typeof v === 'string'); } catch {}
        return [r.pattern_id, { state: r.state, soloContextIds, updatedAt: r.updated_at }];
      }),
    );
    const missionClaims = Object.fromEntries(this.db.query<{ mission_id: string; period_key: string; claimed_at: string }, [string]>('SELECT mission_id, period_key, claimed_at FROM learner_mission_claims WHERE user_id = ?').all(userId).map(r => [`${r.mission_id}:${r.period_key}`, { claimedAt: r.claimed_at }]));
    const streakShieldWeeks = this.db.query<{ week_key: string }, [string]>('SELECT week_key FROM learner_streak_shields WHERE user_id = ? ORDER BY week_key ASC').all(userId).map(r => r.week_key);
    return hydrateProfileFromSnapshot({
      totalXp: profileRow.total_xp, streakDays: profileRow.current_streak_days, lastActiveDate: profileRow.last_active_on, gameProgress, patterns, missionClaims, streakShieldWeeks,
      recentEvents: [...activityEvents, ...puzzleEvents, ...puzzleCompletions].sort((a, b) => a.at.localeCompare(b.at)).slice(-500),
      solvedPuzzleIds: puzzleCompletions.map(e => e.puzzleId!).filter(Boolean),
    });
  }

  private syncSnapshotTables(userId: string, profile: GamificationProfile): void {
    const nowIso = this.now().toISOString();
    this.db.query('UPDATE learner_profiles SET total_xp = ?, current_streak_days = ?, last_active_on = ?, updated_at = ? WHERE user_id = ?').run(profile.totalXp, profile.streakDays, profile.lastActiveDate, nowIso, userId);
    for (const wk of profile.streakShieldWeeks) this.db.query('INSERT OR IGNORE INTO learner_streak_shields (user_id, week_key, used_at) VALUES (?, ?, ?)').run(userId, wk, nowIso);
    for (const gameId of GAME_IDS) {
      const p = profile.gameProgress[gameId];
      const lastPlayedAt = [...profile.recentEvents].reverse().find(e => e.gameId === gameId && e.type === 'game_completed')?.at ?? null;
      this.db.query(`INSERT INTO learner_game_progress (user_id, game_id, played_count, win_count, review_count, rules_level, strategy_level, mastery_level, last_played_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, game_id) DO UPDATE SET played_count = excluded.played_count, win_count = excluded.win_count, review_count = excluded.review_count, rules_level = excluded.rules_level, strategy_level = excluded.strategy_level, mastery_level = excluded.mastery_level, last_played_at = excluded.last_played_at, updated_at = excluded.updated_at`).run(userId, gameId, p.played, p.wins, p.reviews, p.rules, p.strategy, p.mastery, lastPlayedAt, nowIso);
    }
  }

  private insertPuzzleRow(userId: string, gameId: GameId, at: string, puzzleId?: string, usedHint?: boolean, ignoreConflict = false): void {
    if (puzzleId) this.db.query(`INSERT ${ignoreConflict ? 'OR IGNORE ' : ''}INTO learner_puzzle_completions (user_id, puzzle_id, game_id, used_hint, occurred_at, xp_delta) VALUES (?, ?, ?, ?, ?, ?)`).run(userId, puzzleId, gameId, usedHint ? 1 : 0, at, 6);
    else this.db.query('INSERT INTO learner_puzzle_events (id, user_id, game_id, occurred_at, xp_delta) VALUES (?, ?, ?, ?, ?)').run(crypto.randomUUID(), userId, gameId, at, 6);
  }

  private upsertPatternRow(userId: string, patternId: string, gameId: GameId, p: PatternProgress): void {
    this.db.query(`INSERT INTO learner_pattern_progress (user_id, pattern_id, game_id, state, solo_context_ids_json, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, pattern_id) DO UPDATE SET game_id = excluded.game_id, state = excluded.state, solo_context_ids_json = excluded.solo_context_ids_json, updated_at = excluded.updated_at`).run(userId, patternId, gameId, p.state, JSON.stringify(p.soloContextIds), p.updatedAt);
  }

  private insertEvent(userId: string, e: EventRow): void {
    this.db.query('INSERT INTO learner_activity_events (id, user_id, game_id, event_type, occurred_at, won, xp_delta, difficulty_level) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(e.id, userId, e.game_id, e.event_type, e.occurred_at, e.won, e.xp_delta, e.difficulty_level ?? null);
  }
}
