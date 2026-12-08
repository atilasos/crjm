import { Database } from 'bun:sqlite';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LearnerCoreConfig } from './config';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.join(__dirname, 'migrations');

function ensureParentDir(dbPath: string): void {
  if (dbPath === ':memory:') return;
  mkdirSync(path.dirname(path.resolve(process.cwd(), dbPath)), { recursive: true });
}

function applyMigrations(db: Database): void {
  const files = readdirSync(migrationsDir).filter(file => file.endsWith('.sql')).sort();
  db.transaction(() => {
    db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)');
    const applied = new Set(db.query<{ version: string }, []>(
      'SELECT version FROM schema_migrations',
    ).values().map(([version]) => version));
    const record = db.query('INSERT INTO schema_migrations (version) VALUES (?)');
    for (const file of files) {
      if (applied.has(file)) continue;
      db.exec(readFileSync(path.join(migrationsDir, file), 'utf8'));
      record.run(file);
    }
    db.exec(`
      CREATE INDEX IF NOT EXISTS learner_activity_by_user_date ON learner_activity_events (user_id, occurred_at, id);
      CREATE INDEX IF NOT EXISTS auth_sessions_by_user ON auth_sessions (user_id);
    `);
  }).immediate();
}

let cachedPath: string | null = null;
let cachedDb: Database | null = null;

export function createLearnerCoreDb(config: LearnerCoreConfig): Database {
  ensureParentDir(config.dbPath);
  const db = new Database(config.dbPath);
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    db.exec('PRAGMA foreign_keys = ON');
    // Test callers remove their temporary database before closing the handle.
    if (config.dbPath !== ':memory:' && process.env.NODE_ENV !== 'test') db.exec('PRAGMA journal_mode = WAL');
    applyMigrations(db);
    return db;
  } catch (error) {
    db.close(false);
    throw error;
  }
}

export function getLearnerCoreDb(config: LearnerCoreConfig): Database {
  if (!cachedDb || cachedPath !== config.dbPath) {
    const next = createLearnerCoreDb(config);
    cachedDb?.close(false);
    cachedDb = next;
    cachedPath = config.dbPath;
  }
  return cachedDb;
}
