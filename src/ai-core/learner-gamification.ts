import { GAME_IDS } from '../games/catalog';
import { PATTERN_CARDS, STARTER_ACHIEVEMENTS, STARTER_MISSIONS, type AchievementDefinition, type MissionDefinition } from './gamification';
import type { GameId } from './types';

export interface GameProgressSnapshot { played: number; wins: number; reviews: number; rules: number; strategy: number; mastery: number; }
export type PatternState = 'seen' | 'used_with_help' | 'used_alone' | 'mastered';
export type PatternEvidence = Exclude<PatternState, 'mastered'>;
export interface PatternProgress { state: PatternState; soloContextIds: string[]; updatedAt: string; }
export type GamificationEvent = { type: 'game_completed' | 'review_completed' | 'puzzle_solved'; gameId: GameId; at: string; won?: boolean; puzzleId?: string; usedHint?: boolean; };
export interface AchievementUnlock { unlockedAt: string; }
export interface GamificationProfile {
  totalXp: number; sessionXp: number; streakDays: number; streakShieldWeeks: string[]; lastActiveDate: string | null;
  achievements: Record<string, AchievementUnlock>; patterns: Record<string, PatternProgress>;
  missionClaims: Record<string, { claimedAt: string }>; solvedPuzzleIds: string[];
  gameProgress: Record<GameId, GameProgressSnapshot>; recentEvents: GamificationEvent[];
}
export interface MissionProgress extends MissionDefinition { progress: number; target: number; completed: boolean; claimed: boolean; }
export interface AchievementPopupState { achievement: AchievementDefinition; }

const PATTERN_STATE_RANK: Record<PatternState, number> = { seen: 1, used_with_help: 2, used_alone: 3, mastered: 4 };
const LEVEL_THRESHOLDS = [0, 50, 120, 220, 360, 550] as const;
const LEVEL_TITLES = ['Explorador', 'Aprendiz', 'Estratega', 'Desafiador', 'Campeão'] as const;
const PATTERN_ACHIEVEMENTS: Record<string, string> = {
  'gatos-caes:centro': 'center_keeper', 'gatos-caes:jogada-garantida': 'block_master',
  'dominorio:paridade': 'parity_guardian', 'dominorio:corredor': 'last_move_master', 'dominorio:espelhamento': 'opening_reader',
  'quelhas:misere-final': 'misere_mind', 'quelhas:isolamento-forcado': 'endgame_architect',
  'produto:equilibrio': 'balanced_builder', 'produto:fusao-adversaria': 'elegant_saboteur',
  'atari-go:atari': 'atari_hunter', 'atari-go:double-atari': 'double_atari', 'atari-go:ladder': 'ladder_spotter',
  'nex:ponte': 'bridge_builder', 'nex:tripla-ameaca': 'triple_threat',
};

const isIndependent = (p: PatternProgress | undefined) => Boolean(p && PATTERN_STATE_RANK[p.state] >= PATTERN_STATE_RANK.used_alone);
const zeroProgress = (): GameProgressSnapshot => ({ played: 0, wins: 0, reviews: 0, rules: 0, strategy: 0, mastery: 0 });
const uniqStrings = (v: unknown) => Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string'))] : [];
const objOrEmpty = <T>(v: unknown): Record<string, T> => (typeof v === 'object' && v ? v as Record<string, T> : {});

function evidenceAchievementUnlocks(events: readonly GamificationEvent[], patterns: Readonly<Record<string, PatternProgress>>): Map<string, string> {
  const unlocks = new Map<string, string>();
  const lostGames = new Set<GameId>();
  for (const e of events) {
    if (e.type === 'game_completed') {
      if (e.won && lostGames.has(e.gameId) && !unlocks.has('comeback_win')) unlocks.set('comeback_win', e.at);
      if (!e.won) lostGames.add(e.gameId);
    }
    if (e.type === 'puzzle_solved' && e.usedHint === false && !unlocks.has('explain_move')) unlocks.set('explain_move', e.at);
    if (e.type === 'puzzle_solved' && e.usedHint === true && !unlocks.has('after_hint_recovery')) unlocks.set('after_hint_recovery', e.at);
  }
  for (const p of Object.values(patterns)) {
    if (isIndependent(p)) unlocks.set('top3_move', p.updatedAt);
    if (p.state === 'mastered') unlocks.set('improvement_streak', p.updatedAt);
  }
  return unlocks;
}

export function createInitialProfile(): GamificationProfile {
  return {
    totalXp: 0, sessionXp: 0, streakDays: 0, streakShieldWeeks: [], lastActiveDate: null,
    achievements: {}, patterns: {}, missionClaims: {}, solvedPuzzleIds: [],
    gameProgress: Object.fromEntries(GAME_IDS.map(id => [id, zeroProgress()])) as Record<GameId, GameProgressSnapshot>,
    recentEvents: [],
  };
}

export function sanitizeProfile(input: unknown): GamificationProfile {
  if (!input || typeof input !== 'object') return createInitialProfile();
  const p = input as Partial<GamificationProfile>;
  return {
    totalXp: typeof p.totalXp === 'number' ? p.totalXp : 0,
    sessionXp: typeof p.sessionXp === 'number' ? p.sessionXp : 0,
    streakDays: typeof p.streakDays === 'number' ? p.streakDays : 0,
    streakShieldWeeks: uniqStrings(p.streakShieldWeeks).slice(-52),
    lastActiveDate: typeof p.lastActiveDate === 'string' ? p.lastActiveDate : null,
    achievements: objOrEmpty(p.achievements),
    patterns: objOrEmpty(p.patterns),
    missionClaims: objOrEmpty(p.missionClaims),
    solvedPuzzleIds: uniqStrings(p.solvedPuzzleIds),
    gameProgress: Object.fromEntries(GAME_IDS.map(id => [id, { ...zeroProgress(), ...(p.gameProgress?.[id] ?? {}) }])) as Record<GameId, GameProgressSnapshot>,
    recentEvents: Array.isArray(p.recentEvents) ? p.recentEvents.slice(-500) : [],
  };
}

export function getLevelFromXp(totalXp: number): number {
  for (let i = 1; i < LEVEL_THRESHOLDS.length; i++) if (totalXp < LEVEL_THRESHOLDS[i]!) return i;
  return 6 + Math.floor((totalXp - 550) / 250);
}

export const getLevelTitle = (level: number): string => LEVEL_TITLES[Math.max(1, level) - 1] ?? 'Mestre em Formação';

export function getXpWindow(totalXp: number): { current: number; next: number } {
  const level = getLevelFromXp(totalXp);
  if (level <= 5) return { current: LEVEL_THRESHOLDS[level - 1]!, next: LEVEL_THRESHOLDS[level]! };
  const extra = level - 6;
  return { current: 550 + extra * 250, next: 550 + (extra + 1) * 250 };
}

export function hydrateProfileFromSnapshot(
  input: Pick<GamificationProfile, 'totalXp' | 'streakDays' | 'lastActiveDate' | 'gameProgress' | 'recentEvents'> &
    Partial<Pick<GamificationProfile, 'patterns' | 'missionClaims' | 'solvedPuzzleIds' | 'streakShieldWeeks'>>,
): GamificationProfile {
  const profile = sanitizeProfile({ ...input, sessionXp: 0 });
  profile.achievements = deriveAchievementUnlocks(profile);
  return profile;
}

export function deriveAchievementUnlocks(
  input: Pick<GamificationProfile, 'gameProgress' | 'recentEvents' | 'lastActiveDate'> &
    Partial<Pick<GamificationProfile, 'patterns' | 'streakDays'>>,
): Record<string, AchievementUnlock> {
  const gameEvents = input.recentEvents.filter(e => e.type === 'game_completed');
  const reviewEvents = input.recentEvents.filter(e => e.type === 'review_completed');
  const puzzleEvents = input.recentEvents.filter(e => e.type === 'puzzle_solved');
  const vals = Object.values(input.gameProgress);
  const sum = (k: 'played' | 'wins' | 'reviews') => vals.reduce((s, g) => s + g[k], 0);
  const fallback = input.lastActiveDate ? `${input.lastActiveDate}T00:00:00.000Z` : new Date(0).toISOString();
  const map: Record<string, AchievementUnlock> = {};
  const unlock = (id: string, at?: string | null) => { if (!map[id]) map[id] = { unlockedAt: at ?? fallback }; };

  if (sum('played') > 0 || gameEvents.length > 0) unlock('first_game', gameEvents[0]?.at);
  if (sum('wins') > 0 || gameEvents.some(e => e.won)) unlock('first_win', gameEvents.find(e => e.won)?.at);
  if (sum('reviews') > 0 || reviewEvents.length > 0) unlock('first_review', reviewEvents[0]?.at);
  if (sum('reviews') >= 3 || reviewEvents.length >= 3) unlock('review_streak_3', reviewEvents[2]?.at ?? reviewEvents.at(-1)?.at);
  if (puzzleEvents.length > 0) unlock('first_puzzle', puzzleEvents[0]?.at);
  if (sum('played') >= 3) unlock('three_clean_games', gameEvents[2]?.at ?? gameEvents.at(-1)?.at);
  if ((input.streakDays ?? 0) >= 3) unlock('daily_streak_3');
  if ((input.streakDays ?? 0) >= 7) unlock('daily_streak_7');
  const patterns = input.patterns ?? {};
  if (Object.keys(patterns).length >= 5) unlock('pattern_collector_5');
  for (const [id, at] of evidenceAchievementUnlocks(input.recentEvents, patterns)) unlock(id, at);
  for (const [pat, id] of Object.entries(PATTERN_ACHIEVEMENTS)) if (isIndependent(patterns[pat])) unlock(id);
  return map;
}

function addEventAndFinalize(profile: GamificationProfile, xp: number, now: Date, event: GamificationEvent | null, mutate: (next: GamificationProfile) => void) {
  const next = structuredClone(profile) as GamificationProfile;
  next.totalXp += xp; next.sessionXp += xp;
  if (event) next.recentEvents = [...next.recentEvents, event].slice(-500);
  updateStreak(next, now);
  mutate(next);
  return { profile: next, popups: unlockAchievements(next, now) };
}

export function recordGameCompletion(profile: GamificationProfile, gameId: GameId, opts: { won: boolean; now: Date }): { profile: GamificationProfile; popups: AchievementPopupState[] } {
  return addEventAndFinalize(profile, 10 + (opts.won ? 8 : 0), opts.now, { type: 'game_completed', gameId, at: opts.now.toISOString(), won: opts.won }, next => {
    const g = next.gameProgress[gameId];
    g.played += 1; if (opts.won) g.wins += 1;
    g.rules = Math.min(5, Math.max(g.rules, Math.ceil(g.played / 2)));
    g.strategy = Math.min(5, Math.max(g.strategy, Math.ceil(g.wins / 2)));
  });
}

export function recordReviewCompletion(profile: GamificationProfile, gameId: GameId, now: Date): { profile: GamificationProfile; popups: AchievementPopupState[] } {
  return addEventAndFinalize(profile, 10, now, { type: 'review_completed', gameId, at: now.toISOString() }, next => {
    const g = next.gameProgress[gameId];
    g.reviews += 1;
    g.mastery = Math.min(5, Math.max(g.mastery, Math.ceil(g.reviews / 2)));
  });
}

export function recordPuzzleSolved(profile: GamificationProfile, gameId: GameId, now: Date, evidence: { puzzleId?: string; usedHint?: boolean } = {}): { profile: GamificationProfile; popups: AchievementPopupState[]; awarded: boolean } {
  if (evidence.puzzleId && profile.solvedPuzzleIds.includes(evidence.puzzleId)) return { profile, popups: [], awarded: false };
  const res = addEventAndFinalize(profile, 6, now, { type: 'puzzle_solved', gameId, at: now.toISOString(), puzzleId: evidence.puzzleId, usedHint: evidence.usedHint }, next => {
    if (evidence.puzzleId) next.solvedPuzzleIds.push(evidence.puzzleId);
    const solved = next.recentEvents.filter(e => e.type === 'puzzle_solved' && e.gameId === gameId).length;
    next.gameProgress[gameId].strategy = Math.min(5, Math.max(next.gameProgress[gameId].strategy, Math.ceil(solved / 2)));
  });
  return { ...res, awarded: true };
}

export function recordPatternProgress(profile: GamificationProfile, input: { gameId: GameId; patternId: string; evidence: PatternEvidence; contextId: string; now: Date }): { profile: GamificationProfile; popups: AchievementPopupState[] } {
  if (!PATTERN_CARDS.some(p => p.id === input.patternId && p.gameId === input.gameId)) return { profile, popups: [] };
  const cur = profile.patterns[input.patternId];
  const soloContextIds = [...new Set(cur?.soloContextIds ?? [])];
  if (input.evidence === 'used_alone' && !soloContextIds.includes(input.contextId)) soloContextIds.push(input.contextId);
  const candidate = soloContextIds.length >= 3 ? 'mastered' : input.evidence;
  const curRank = cur ? PATTERN_STATE_RANK[cur.state] : 0;
  const nextState = PATTERN_STATE_RANK[candidate] > curRank ? candidate : cur?.state ?? candidate;
  const xp = PATTERN_STATE_RANK[nextState] > curRank ? 3 : 0;
  return addEventAndFinalize(profile, xp, input.now, null, next => {
    next.patterns[input.patternId] = { state: nextState, soloContextIds, updatedAt: input.now.toISOString() };
    next.gameProgress[input.gameId].strategy = Math.min(5, Math.max(next.gameProgress[input.gameId].strategy, PATTERN_STATE_RANK[nextState]));
  });
}

export function claimMissionReward(profile: GamificationProfile, missionId: string, now: Date): { profile: GamificationProfile; popups: AchievementPopupState[]; claimed: boolean } {
  const mission = getMissionProgress(profile, now).find(m => m.id === missionId);
  if (!mission?.completed) return { profile, popups: [], claimed: false };
  const key = `${mission.id}:${missionPeriodKey(mission.frequency, now)}`;
  if (profile.missionClaims[key]) return { profile, popups: [], claimed: false };
  const next = structuredClone(profile) as GamificationProfile;
  next.missionClaims[key] = { claimedAt: now.toISOString() };
  next.totalXp += mission.rewardXp; next.sessionXp += mission.rewardXp;
  return { profile: next, popups: mission.frequency === 'weekly' ? unlockAchievementIds(next, now, ['weekly_mission']) : [], claimed: true };
}

export function rebuildProfileFromEvents(events: readonly GamificationEvent[]): GamificationProfile {
  return events.reduce((p, e) =>
    e.type === 'game_completed' ? recordGameCompletion(p, e.gameId, { won: Boolean(e.won), now: new Date(e.at) }).profile
      : e.type === 'review_completed' ? recordReviewCompletion(p, e.gameId, new Date(e.at)).profile
        : recordPuzzleSolved(p, e.gameId, new Date(e.at), { puzzleId: e.puzzleId, usedHint: e.usedHint }).profile,
  createInitialProfile());
}

function updateStreak(profile: GamificationProfile, now: Date): void {
  const today = now.toISOString().slice(0, 10);
  if (!profile.lastActiveDate) { profile.lastActiveDate = today; profile.streakDays = 1; return; }
  if (profile.lastActiveDate === today) return;
  const diffDays = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${profile.lastActiveDate}T00:00:00Z`)) / 86_400_000);
  const weekKey = missionPeriodKey('weekly', now);
  if (diffDays === 1) profile.streakDays += 1;
  else if (diffDays === 2 && !profile.streakShieldWeeks.includes(weekKey)) {
    profile.streakDays += 1;
    profile.streakShieldWeeks = [...profile.streakShieldWeeks, weekKey].slice(-52);
  } else profile.streakDays = 1;
  profile.lastActiveDate = today;
}

function unlockAchievementIds(profile: GamificationProfile, now: Date, ids: readonly string[]): AchievementPopupState[] {
  const unlocked: AchievementPopupState[] = [];
  for (const id of ids) {
    if (profile.achievements[id]) continue;
    const achievement = STARTER_ACHIEVEMENTS.find(a => a.id === id);
    if (!achievement) continue;
    profile.achievements[id] = { unlockedAt: now.toISOString() };
    profile.totalXp += achievement.xp; profile.sessionXp += achievement.xp;
    unlocked.push({ achievement });
  }
  return unlocked;
}

function missionPeriodKey(frequency: MissionDefinition['frequency'], now: Date): string {
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (frequency === 'daily') return date.toISOString().slice(0, 10);
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() || 7) + 1);
  return date.toISOString().slice(0, 10);
}

function unlockAchievements(profile: GamificationProfile, now: Date): AchievementPopupState[] {
  const games = profile.recentEvents.filter(e => e.type === 'game_completed');
  const reviews = profile.recentEvents.filter(e => e.type === 'review_completed');
  const puzzles = profile.recentEvents.filter(e => e.type === 'puzzle_solved');
  const ids: string[] = [];
  if (games.length >= 1) ids.push('first_game');
  if (games.some(e => e.won)) ids.push('first_win');
  if (reviews.length >= 1) ids.push('first_review');
  if (reviews.length >= 3) ids.push('review_streak_3');
  if (puzzles.length >= 1) ids.push('first_puzzle');
  if (games.length >= 3) ids.push('three_clean_games');
  if (profile.streakDays >= 3) ids.push('daily_streak_3');
  if (profile.streakDays >= 7) ids.push('daily_streak_7');
  if (Object.keys(profile.patterns).length >= 5) ids.push('pattern_collector_5');
  ids.push(...evidenceAchievementUnlocks(profile.recentEvents, profile.patterns).keys());
  for (const [pat, id] of Object.entries(PATTERN_ACHIEVEMENTS)) if (isIndependent(profile.patterns[pat])) ids.push(id);
  return unlockAchievementIds(profile, now, ids);
}

export function getMissionProgress(profile: GamificationProfile, now: Date): MissionProgress[] {
  const today = now.toISOString().slice(0, 10);
  const weekStart = new Date(`${missionPeriodKey('weekly', now)}T00:00:00.000Z`);
  const todayEv = profile.recentEvents.filter(e => e.at.slice(0, 10) === today);
  const weekEv = profile.recentEvents.filter(e => new Date(e.at) >= weekStart);
  const weekWins = new Set(weekEv.filter(e => e.type === 'game_completed' && e.won).map(e => e.gameId)).size;
  const weekPats = Object.values(profile.patterns).filter(p => new Date(p.updatedAt) >= weekStart).length;
  const count = (arr: GamificationEvent[], type: GamificationEvent['type']) => arr.filter(e => e.type === type).length;
  const activity = todayEv.filter(e => e.type === 'game_completed' || e.type === 'puzzle_solved').length;
  const hints = todayEv.filter(e => e.type === 'puzzle_solved' && e.usedHint).length;

  const evals: Record<string, [number, number]> = {
    'daily-play-2': [count(todayEv, 'game_completed'), 2],
    'daily-review-1': [count(todayEv, 'review_completed'), 1],
    'daily-puzzle-2': [count(todayEv, 'puzzle_solved'), 2],
    'daily-hints-2': [activity > 0 && hints <= 2 ? 1 : 0, 1],
    'weekly-review-5': [count(weekEv, 'review_completed'), 5],
    'weekly-two-game-wins': [weekWins, 2],
    'weekly-three-patterns': [weekPats, 3],
    'weekly-strategy-up': [weekPats > 0 ? 1 : 0, 1],
  };

  return STARTER_MISSIONS.map(m => {
    const [progress, target] = evals[m.id] ?? [0, 1];
    return { ...m, progress, target, completed: progress >= target, claimed: Boolean(profile.missionClaims[`${m.id}:${missionPeriodKey(m.frequency, now)}`]) };
  });
}
