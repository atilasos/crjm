import type { Database } from 'bun:sqlite';
import type { GameId } from '../../ai-core/types';
import { getStrategyProgress, RETENTION_DELAY_MS } from '../../ai-core/strategy-progress';
import type { StrategyEvidence, StrategyPracticeView, StrategyProgress } from '../../types/strategy-practice';
import { getStrategyChallengeCount, STRATEGY_GAMES, getStrategyChallenge } from './strategy-challenges';

type AttemptRow = { id: string; game_id: GameId; variant: number; hint_used: number; answer: string | null; prediction: string | null; correct: number | null; created_at: string; completed_at: string | null };

export class StrategyPracticeService {
  constructor(private readonly db: Database, private readonly now: () => Date = () => new Date()) {}

  private history(userId: string, gameId: GameId): AttemptRow[] {
    return this.db.query<AttemptRow, [string, string]>('SELECT * FROM learner_strategy_attempts WHERE user_id = ? AND game_id = ? ORDER BY rowid').all(userId, gameId);
  }

  private evidence(rows: AttemptRow[]): StrategyEvidence[] {
    return rows.filter(r => r.completed_at !== null).map(r => {
      const { id, familyId } = getStrategyChallenge(r.game_id, r.variant).challenge;
      return { contextId: id, familyId, completedAt: r.completed_at!, correct: r.correct === 1, assisted: r.hint_used === 1 };
    });
  }

  progress(userId: string): Record<GameId, StrategyProgress> {
    return Object.fromEntries(STRATEGY_GAMES.map(g => [g, getStrategyProgress(this.evidence(this.history(userId, g)))])) as Record<GameId, StrategyProgress>;
  }

  private ownedAttempt(userId: string, id: string): AttemptRow {
    if (typeof id !== 'string' || id.length > 100) throw new Error('invalid attempt');
    const row = this.db.query<AttemptRow, [string, string]>('SELECT * FROM learner_strategy_attempts WHERE id = ? AND user_id = ?').get(id, userId);
    if (!row) throw new Error('attempt not found');
    return row;
  }

  private view(userId: string, row: AttemptRow): StrategyPracticeView {
    const sol = getStrategyChallenge(row.game_id, row.variant);
    const rows = this.history(userId, row.game_id);
    const prev = rows.slice(0, rows.findIndex(p => p.id === row.id)).filter(p => p.variant === row.variant).at(-1);
    const retrieved = !prev || Date.parse(row.completed_at ?? row.created_at) - Date.parse(prev.completed_at ?? prev.created_at) >= RETENTION_DELAY_MS;
    return {
      attemptId: row.id, challenge: sol.challenge, hint: row.hint_used ? sol.hint : null,
      feedback: row.completed_at ? { correct: row.correct === 1, independent: row.correct === 1 && !row.hint_used && retrieved, explanation: sol.explanation } : null,
      progress: getStrategyProgress(this.evidence(rows)),
    };
  }

  start(userId: string, gameId: GameId): StrategyPracticeView {
    if (!STRATEGY_GAMES.includes(gameId)) throw new Error('invalid game');
    return this.db.transaction(() => {
      const rows = this.history(userId, gameId);
      const active = rows.find(r => r.completed_at === null);
      if (active) return this.view(userId, active);
      const id = crypto.randomUUID();
      this.db.query('INSERT INTO learner_strategy_attempts (id, user_id, game_id, variant, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(id, userId, gameId, rows.length % getStrategyChallengeCount(gameId), this.now().toISOString());
      return this.view(userId, this.ownedAttempt(userId, id));
    })();
  }

  hint(userId: string, id: string): StrategyPracticeView {
    const row = this.ownedAttempt(userId, id);
    if (!row.completed_at) this.db.query('UPDATE learner_strategy_attempts SET hint_used = 1 WHERE id = ?').run(id);
    return this.view(userId, this.ownedAttempt(userId, id));
  }

  answer(userId: string, id: string, answer: string, prediction: string): StrategyPracticeView {
    return this.db.transaction(() => {
      const row = this.ownedAttempt(userId, id);
      if (row.completed_at) return this.view(userId, row);
      const sol = getStrategyChallenge(row.game_id, row.variant);
      if (!sol.challenge.options.some(o => o.id === answer) || !sol.challenge.predictions.some(o => o.id === prediction)) throw new Error('invalid answer');
      const ok = answer === sol.answer && prediction === sol.prediction ? 1 : 0;
      this.db.query('UPDATE learner_strategy_attempts SET answer = ?, prediction = ?, correct = ?, completed_at = ? WHERE id = ? AND completed_at IS NULL')
        .run(answer, prediction, ok, this.now().toISOString(), id);
      return this.view(userId, this.ownedAttempt(userId, id));
    })();
  }
}
