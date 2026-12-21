// Database tables (Drizzle). The SQL that creates them is in db.ts (MIGRATIONS); a test checks
// that the two agree. Phase 1 has only what the job engine needs; the other tables in
// BUILD_SPEC.md section 5 arrive with the phases that use them.
import { sqliteTable, text, integer, real, uniqueIndex } from "drizzle-orm/sqlite-core";

export const games = sqliteTable("games", {
  slug: text("slug").primaryKey(),
  name: text("name").notNull(),
  genre: text("genre").notNull(),
  ownership: text("ownership").notNull(),
  profile_json: text("profile_json").notNull(),
  file: text("file").notNull(),
  updated_at: text("updated_at").notNull(),
});

export const jobs = sqliteTable("jobs", {
  id: text("id").primaryKey(),
  game_slug: text("game_slug").notNull(),
  kind: text("kind").notNull(),
  format: text("format").notNull(),
  title: text("title").notNull(),
  status: text("status").notNull(),
  input_json: text("input_json").notNull(),
  folder: text("folder").notNull(),
  created_at: text("created_at").notNull(),
  started_at: text("started_at"),
  finished_at: text("finished_at"),
  error_json: text("error_json"),
  // Phase 3: your decision on the finished video, and the quality checks' re-runs
  review_status: text("review_status").notNull().default("none"),
  review_notes: text("review_notes").notNull().default(""),
  reviewed_at: text("reviewed_at"),
  rework_json: text("rework_json"),
  // Phase 8: 1 = made by the daily plan; its GPU stages wait for the night window
  night: integer("night").notNull().default(0),
});

export const jobStages = sqliteTable("job_stages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  job_id: text("job_id").notNull(),
  idx: integer("idx").notNull(),
  name: text("name").notNull(),
  title: text("title").notNull(),
  pool: text("pool").notNull(),
  status: text("status").notNull(),
  attempts: integer("attempts").notNull().default(0),
  max_attempts: integer("max_attempts").notNull(),
  resumes: integer("resumes").notNull().default(0),
  progress: real("progress").notNull().default(0),
  note: text("note").notNull().default(""),
  available_at: integer("available_at"),        // ms; a retry waits until then
  lease_owner: text("lease_owner"),
  lease_until: integer("lease_until"),          // ms
  heartbeat_at: integer("heartbeat_at"),        // ms
  started_at: text("started_at"),
  finished_at: text("finished_at"),
  error_json: text("error_json"),
  output_json: text("output_json"),
}, (t) => [uniqueIndex("job_stages_job_idx").on(t.job_id, t.idx)]);

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value_json: text("value_json").notNull(),
});

export const auditLog = sqliteTable("audit_log", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  at: text("at").notNull(),
  actor: text("actor").notNull(),
  action: text("action").notNull(),
  detail_json: text("detail_json").notNull(),
});
