// SQLite: one file, data/beera.db. Opened with WAL so the UI's reads never block the workers.
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema.ts";
import { now } from "./config.ts";

export const MIGRATIONS: string[] = [
  // 1: the job engine
  `
  CREATE TABLE games (
    slug TEXT PRIMARY KEY, name TEXT NOT NULL, genre TEXT NOT NULL, ownership TEXT NOT NULL,
    profile_json TEXT NOT NULL, file TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE jobs (
    id TEXT PRIMARY KEY, game_slug TEXT NOT NULL, kind TEXT NOT NULL, format TEXT NOT NULL,
    title TEXT NOT NULL, status TEXT NOT NULL, input_json TEXT NOT NULL, folder TEXT NOT NULL,
    created_at TEXT NOT NULL, started_at TEXT, finished_at TEXT, error_json TEXT
  );
  CREATE INDEX jobs_status ON jobs(status);
  CREATE INDEX jobs_game ON jobs(game_slug, created_at);
  CREATE TABLE job_stages (
    id INTEGER PRIMARY KEY AUTOINCREMENT, job_id TEXT NOT NULL REFERENCES jobs(id),
    idx INTEGER NOT NULL, name TEXT NOT NULL, title TEXT NOT NULL, pool TEXT NOT NULL,
    status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL,
    resumes INTEGER NOT NULL DEFAULT 0, progress REAL NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '',
    available_at INTEGER, lease_owner TEXT, lease_until INTEGER, heartbeat_at INTEGER,
    started_at TEXT, finished_at TEXT, error_json TEXT, output_json TEXT
  );
  CREATE UNIQUE INDEX job_stages_job_idx ON job_stages(job_id, idx);
  CREATE INDEX job_stages_claim ON job_stages(status, pool);
  CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
  CREATE TABLE audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor TEXT NOT NULL,
    action TEXT NOT NULL, detail_json TEXT NOT NULL
  );
  `,
  // 2: Phase 3, the approval queue and quality-check re-runs
  `
  ALTER TABLE jobs ADD COLUMN review_status TEXT NOT NULL DEFAULT 'none';
  ALTER TABLE jobs ADD COLUMN review_notes TEXT NOT NULL DEFAULT '';
  ALTER TABLE jobs ADD COLUMN reviewed_at TEXT;
  ALTER TABLE jobs ADD COLUMN rework_json TEXT;
  CREATE INDEX jobs_review ON jobs(review_status, game_slug);
  `,
  // 3: Phase 4, ideas from the language model and a log of every model call
  `
  CREATE TABLE ideas (
    id TEXT PRIMARY KEY,
    game_slug TEXT NOT NULL,
    batch_job TEXT NOT NULL,
    format TEXT NOT NULL,
    status TEXT NOT NULL,
    draft_json TEXT NOT NULL,
    reasons_json TEXT NOT NULL DEFAULT '[]',
    similarity REAL,
    embedding_json TEXT,
    video_job TEXT,
    prompt TEXT NOT NULL,
    model TEXT NOT NULL,
    created_at TEXT NOT NULL,
    decided_at TEXT
  );
  CREATE INDEX ideas_game ON ideas(game_slug, status, created_at);
  CREATE TABLE llm_calls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    job_id TEXT,
    stage TEXT,
    prompt TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cost_usd REAL NOT NULL DEFAULT 0,
    ms INTEGER NOT NULL DEFAULT 0,
    ok INTEGER NOT NULL,
    error TEXT
  );
  CREATE INDEX llm_calls_at ON llm_calls(at);
  `,
  // 4: Phase 6, the numbers of published videos (CSV imports now, platform APIs from Phase 5)
  `
  CREATE TABLE metrics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id TEXT NOT NULL REFERENCES jobs(id),
    platform TEXT NOT NULL,
    age TEXT NOT NULL,
    at TEXT NOT NULL,
    source TEXT NOT NULL,
    totals_json TEXT NOT NULL,
    retention_json TEXT,
    UNIQUE (job_id, platform, age)
  );
  `,
  // 5: Phase 7, improvement proposals from the weekly review, each with its own branch once approved
  `
  CREATE TABLE proposals (
    id TEXT PRIMARY KEY,
    report TEXT NOT NULL,
    rank INTEGER NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    why TEXT NOT NULL,
    evidence_json TEXT NOT NULL,
    impact INTEGER NOT NULL,
    effort INTEGER NOT NULL,
    files_json TEXT NOT NULL,
    slug TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    decided_at TEXT,
    notes TEXT NOT NULL DEFAULT '',
    branch TEXT,
    worktree TEXT,
    base TEXT,
    check_json TEXT
  );
  `,
  // 6: Phase 8, the daily plan: jobs made by it wait for the night to use the GPU; what each day planned
  `
  ALTER TABLE jobs ADD COLUMN night INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE plan_days (
    day TEXT NOT NULL,
    game_slug TEXT NOT NULL,
    format TEXT NOT NULL,
    wanted INTEGER NOT NULL,
    made_json TEXT NOT NULL,
    notes_json TEXT NOT NULL,
    at TEXT NOT NULL,
    PRIMARY KEY (day, game_slug, format)
  );
  `,
];

export type Db = BetterSQLite3Database<typeof schema> & { $client: Database.Database };

export function openDb(file: string): Db {
  const sqlite = new Database(file);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("synchronous = NORMAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");
  sqlite.exec("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL, applied_at TEXT NOT NULL)");
  const row = sqlite.prepare("SELECT MAX(version) AS v FROM schema_version").get() as { v: number | null };
  const have = row.v ?? 0;
  for (let v = have + 1; v <= MIGRATIONS.length; v++) {
    sqlite.transaction(() => {
      sqlite.exec(MIGRATIONS[v - 1]!);
      sqlite.prepare("INSERT INTO schema_version (version, applied_at) VALUES (?, ?)").run(v, now());
    })();
  }
  return drizzle(sqlite, { schema }) as Db;
}

// every outside action is written here (secrets never are)
export function audit(db: Db, actor: string, action: string, detail: unknown = {}) {
  db.insert(schema.auditLog).values({ at: now(), actor, action, detail_json: JSON.stringify(detail) }).run();
}
