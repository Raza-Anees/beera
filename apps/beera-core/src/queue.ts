// The durable job queue, built on SQLite tables (no Redis).
//
// A job is a list of stages that run in order. The next stage of a job is "queued"; the rest wait.
// A worker claims a queued stage with a lease (lease_owner + lease_until) and keeps it alive with
// heartbeats. If the core dies, the lease runs out and the stage is queued again, so the job resumes
// from that stage; the stages before it are never redone. Every change happens in one SQLite
// transaction, so two workers can never take the same stage.
import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, lte, lt, or, sql } from "drizzle-orm";
import type { Job, NewJob, Pool, Rework, Review, Stage, StageError, StageDef } from "@beera/shared";
import { MAX_REWORK, NewJob as NewJobSchema, PIPELINE, problems } from "@beera/shared";
import { jobs, jobStages } from "./schema.ts";
import type { Db } from "./db.ts";
import type { Events } from "./events.ts";
import { now } from "./config.ts";

type StageRow = typeof jobStages.$inferSelect;
type JobRow = typeof jobs.$inferSelect;

const parse = <T>(s: string | null): T | null => (s ? (JSON.parse(s) as T) : null);

export function toStage(r: StageRow): Stage {
  return {
    id: r.id, job_id: r.job_id, idx: r.idx, name: r.name, title: r.title, pool: r.pool as Pool,
    status: r.status as Stage["status"], attempts: r.attempts, max_attempts: r.max_attempts,
    resumes: r.resumes, progress: r.progress, note: r.note, started_at: r.started_at,
    finished_at: r.finished_at, error: parse<StageError>(r.error_json),
  };
}

export function toJob(r: JobRow, stages: StageRow[] = []): Job {
  return {
    id: r.id, game_slug: r.game_slug, kind: r.kind as Job["kind"], format: r.format as Job["format"],
    title: r.title, status: r.status as Job["status"], created_at: r.created_at, started_at: r.started_at,
    finished_at: r.finished_at, error: parse<StageError>(r.error_json), folder: r.folder,
    stages: stages.sort((a, b) => a.idx - b.idx).map(toStage),
    review: { status: r.review_status as Review["status"], notes: r.review_notes, at: r.reviewed_at },
    rework: parse<Rework>(r.rework_json) ?? { rounds: 0, history: [] },
    night: r.night === 1,
  };
}

export const newJobId = () => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${randomBytes(2).toString("hex")}`;
};

// wait before retry number n (1-based): 5 s, 20 s, 60 s
export const backoffMs = (attempt: number) => [5000, 20000, 60000][Math.min(attempt, 3) - 1] ?? 60000;

export type Claimed = { stage: Stage; job: Job; input: NewJob };

export class Queue {
  db: Db;
  events: Events;
  leaseMs: number;
  clock: () => number;

  constructor(db: Db, events: Events, opts: { leaseMs?: number; clock?: () => number } = {}) {
    this.db = db;
    this.events = events;
    this.leaseMs = opts.leaseMs ?? 15000;
    this.clock = opts.clock ?? Date.now;
  }

  // ---------------------------------------------------------------- reading
  job(id: string): Job | null {
    const j = this.db.select().from(jobs).where(eq(jobs.id, id)).get();
    if (!j) return null;
    return toJob(j, this.db.select().from(jobStages).where(eq(jobStages.job_id, id)).all());
  }

  jobs(opts: { game?: string; limit?: number } = {}): Job[] {
    const rows = this.db.select().from(jobs)
      .where(opts.game ? eq(jobs.game_slug, opts.game) : undefined)
      .orderBy(desc(jobs.created_at)).limit(opts.limit ?? 100).all();
    if (rows.length === 0) return [];
    const stages = this.db.select().from(jobStages).where(inArray(jobStages.job_id, rows.map((r) => r.id))).all();
    return rows.map((r) => toJob(r, stages.filter((s) => s.job_id === r.id)));
  }

  stage(id: number): Stage | null {
    const r = this.db.select().from(jobStages).where(eq(jobStages.id, id)).get();
    return r ? toStage(r) : null;
  }

  input(jobId: string): NewJob {
    const j = this.db.select({ input_json: jobs.input_json }).from(jobs).where(eq(jobs.id, jobId)).get();
    return NewJobSchema.parse(j ? JSON.parse(j.input_json) : {});
  }

  /** What each finished stage of a job returned, by stage name. */
  outputs(jobId: string): Record<string, unknown> {
    const rows = this.db.select({ name: jobStages.name, out: jobStages.output_json, status: jobStages.status })
      .from(jobStages).where(eq(jobStages.job_id, jobId)).all();
    return Object.fromEntries(rows.filter((r) => r.status === "done" && r.out).map((r) => [r.name, JSON.parse(r.out!)]));
  }

  counts() {
    const rows = this.db.select({ status: jobs.status, n: sql<number>`count(*)` }).from(jobs).groupBy(jobs.status).all();
    const by = Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
    return { queued: by.queued ?? 0, running: by.running ?? 0, failed: by.failed ?? 0, done: by.done ?? 0 };
  }

  poolCounts(pool: Pool) {
    const rows = this.db.select({ status: jobStages.status, n: sql<number>`count(*)` }).from(jobStages)
      .innerJoin(jobs, eq(jobs.id, jobStages.job_id))
      .where(and(eq(jobStages.pool, pool), inArray(jobStages.status, ["queued", "running"]), inArray(jobs.status, ["queued", "running"])))
      .groupBy(jobStages.status).all();
    const by = Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
    return { busy: by.running ?? 0, queued: by.queued ?? 0 };
  }

  private emitJob(id: string) {
    const j = this.job(id);
    if (j) this.events.emit({ type: "job", job: j });
  }

  private emitStage(id: number) {
    const s = this.stage(id);
    if (s) this.events.emit({ type: "stage", stage: s });
  }

  // ---------------------------------------------------------------- writing
  create(input: NewJob, folderFor: (id: string, game: string) => string, pipeline: StageDef[] = PIPELINE): Job {
    const parsed = NewJobSchema.parse(input);
    const id = newJobId();
    const folder = folderFor(id, parsed.game);
    const t = now();
    this.db.transaction((tx) => {
      tx.insert(jobs).values({
        id, game_slug: parsed.game, kind: parsed.kind, format: parsed.format, title: parsed.title,
        status: "queued", input_json: JSON.stringify(parsed), folder, created_at: t, night: parsed.options.night ? 1 : 0,
      }).run();
      pipeline.forEach((d, idx) => {
        tx.insert(jobStages).values({
          job_id: id, idx, name: d.name, title: d.title, pool: d.pool,
          status: idx === 0 ? "queued" : "waiting", max_attempts: d.max_attempts,
        }).run();
      });
    });
    this.emitJob(id);
    return this.job(id)!;
  }

  /** Take the oldest ready stage in this pool, or null. dayOnly: skip jobs that wait for the night window. */
  claim(pool: Pool, owner: string, dayOnly = false): Claimed | null {
    const t = this.clock();
    const claimed = this.db.transaction((tx) => {
      const row = tx.select({ s: jobStages }).from(jobStages)
        .innerJoin(jobs, eq(jobs.id, jobStages.job_id))
        .where(and(
          eq(jobStages.status, "queued"), eq(jobStages.pool, pool),
          inArray(jobs.status, ["queued", "running"]),
          or(isNull(jobStages.available_at), lte(jobStages.available_at, t)),
          dayOnly ? eq(jobs.night, 0) : undefined,
        ))
        .orderBy(asc(jobs.created_at), asc(jobStages.idx)).limit(1).get();
      if (!row) return null;
      const s = row.s;
      tx.update(jobStages).set({
        status: "running", lease_owner: owner, lease_until: t + this.leaseMs, heartbeat_at: t,
        attempts: s.attempts + 1, started_at: s.started_at ?? now(), available_at: null,
      }).where(eq(jobStages.id, s.id)).run();
      tx.update(jobs).set({ status: "running", started_at: sql`coalesce(${jobs.started_at}, ${now()})` })
        .where(eq(jobs.id, s.job_id)).run();
      return s.id;
    });
    if (claimed === null) return null;
    const stage = this.stage(claimed)!;
    this.emitStage(stage.id);
    this.emitJob(stage.job_id);
    return { stage, job: this.job(stage.job_id)!, input: this.input(stage.job_id) };
  }

  /** Let a night job use the GPU now (you pressed "Render now"). */
  runNow(id: string) {
    const r = this.db.update(jobs).set({ night: 0 }).where(eq(jobs.id, id)).run();
    if (r.changes) this.emitJob(id);
    return this.job(id);
  }

  /** Keep the lease alive. False means the stage was taken away (cancelled, or the lease ran out). */
  heartbeat(stageId: number, owner: string, progress?: number, note?: string): boolean {
    const t = this.clock();
    const set: Partial<StageRow> = { lease_until: t + this.leaseMs, heartbeat_at: t };
    if (progress !== undefined) set.progress = Math.max(0, Math.min(1, progress));
    if (note !== undefined) set.note = note.slice(0, 300);
    const r = this.db.update(jobStages).set(set)
      .where(and(eq(jobStages.id, stageId), eq(jobStages.lease_owner, owner), eq(jobStages.status, "running"))).run();
    if (r.changes > 0 && (progress !== undefined || note !== undefined)) this.emitStage(stageId);
    return r.changes > 0;
  }

  complete(stageId: number, owner: string, output: unknown = {}): boolean {
    const ok = this.db.transaction((tx) => {
      const s = tx.select().from(jobStages).where(eq(jobStages.id, stageId)).get();
      if (!s || s.lease_owner !== owner || s.status !== "running") return false;
      tx.update(jobStages).set({
        status: "done", progress: 1, finished_at: now(), lease_owner: null, lease_until: null,
        error_json: null, output_json: JSON.stringify(output),
      }).where(eq(jobStages.id, stageId)).run();
      const next = tx.select().from(jobStages)
        .where(and(eq(jobStages.job_id, s.job_id), eq(jobStages.idx, s.idx + 1))).get();
      if (next) {
        tx.update(jobStages).set({ status: "queued", available_at: null }).where(eq(jobStages.id, next.id)).run();
      } else {
        // a finished video waits for your approval
        const j = tx.select({ kind: jobs.kind }).from(jobs).where(eq(jobs.id, s.job_id)).get();
        tx.update(jobs).set({
          status: "done", finished_at: now(), error_json: null,
          ...(j?.kind === "video" ? { review_status: "pending", review_notes: "", reviewed_at: null } : {}),
        }).where(eq(jobs.id, s.job_id)).run();
      }
      return true;
    });
    if (ok) {
      this.emitStage(stageId);
      const s = this.stage(stageId)!;
      const next = this.db.select({ id: jobStages.id }).from(jobStages)
        .where(and(eq(jobStages.job_id, s.job_id), eq(jobStages.idx, s.idx + 1))).get();
      if (next) this.emitStage(next.id);
      this.emitJob(s.job_id);
    }
    return ok;
  }

  /** A failed attempt: retried after a wait if the error allows it and attempts are left, else the job fails. */
  fail(stageId: number, owner: string, error: StageError): "retry" | "failed" | "lost" {
    const result = this.db.transaction((tx) => {
      const s = tx.select().from(jobStages).where(eq(jobStages.id, stageId)).get();
      if (!s || s.lease_owner !== owner || s.status !== "running") return "lost" as const;
      const err = JSON.stringify(error);
      if (error.retryable && s.attempts < s.max_attempts) {
        tx.update(jobStages).set({
          status: "queued", lease_owner: null, lease_until: null, error_json: err,
          available_at: this.clock() + backoffMs(s.attempts),
          note: `try ${s.attempts} failed, retrying`,
        }).where(eq(jobStages.id, stageId)).run();
        return "retry" as const;
      }
      tx.update(jobStages).set({ status: "failed", lease_owner: null, lease_until: null, error_json: err, finished_at: now() })
        .where(eq(jobStages.id, stageId)).run();
      tx.update(jobs).set({ status: "failed", finished_at: now(), error_json: err }).where(eq(jobs.id, s.job_id)).run();
      return "failed" as const;
    });
    if (result !== "lost") {
      this.emitStage(stageId);
      this.emitJob(this.stage(stageId)!.job_id);
    }
    return result;
  }

  /**
   * The quality checks found a fault that an earlier stage made: run that stage (and the ones after
   * it) again, telling it what was wrong. After MAX_REWORK rounds the job fails and waits for you.
   */
  sendBack(stageId: number, owner: string, target: string, checks: string[], error: StageError): "rework" | "failed" | "lost" {
    const result = this.db.transaction((tx) => {
      const s = tx.select().from(jobStages).where(eq(jobStages.id, stageId)).get();
      if (!s || s.lease_owner !== owner || s.status !== "running") return "lost" as const;
      const j = tx.select().from(jobs).where(eq(jobs.id, s.job_id)).get()!;
      const all = tx.select().from(jobStages).where(eq(jobStages.job_id, s.job_id)).all();
      const t = all.find((x) => x.name === target && x.idx < s.idx);
      const rework = parse<Rework>(j.rework_json) ?? { rounds: 0, history: [] };
      const err = JSON.stringify(error);
      if (!t || rework.rounds >= MAX_REWORK) {
        const final: StageError = t
          ? { ...error, retryable: false, hint: `The checks still fail after ${MAX_REWORK} re-runs. Open the QC report, fix the cause, then retry a stage.` }
          : { ...error, retryable: false };
        const fj = JSON.stringify(final);
        tx.update(jobStages).set({ status: "failed", lease_owner: null, lease_until: null, error_json: fj, finished_at: now() })
          .where(eq(jobStages.id, stageId)).run();
        tx.update(jobs).set({ status: "failed", finished_at: now(), error_json: fj }).where(eq(jobs.id, s.job_id)).run();
        return "failed" as const;
      }
      const next: Rework = {
        rounds: rework.rounds + 1,
        history: [...rework.history, { round: rework.rounds + 1, at: now(), target, checks }],
      };
      for (const x of all) {
        if (x.idx < t.idx) continue;
        tx.update(jobStages).set({
          status: x.idx === t.idx ? "queued" : "waiting", attempts: 0, progress: 0,
          note: x.idx === t.idx ? `re-run ${next.rounds}: the checks found ${problems(checks)}` : "",
          error_json: x.id === s.id ? err : null, output_json: null, started_at: null, finished_at: null,
          lease_owner: null, lease_until: null, available_at: null,
        }).where(eq(jobStages.id, x.id)).run();
      }
      tx.update(jobs).set({ rework_json: JSON.stringify(next) }).where(eq(jobs.id, s.job_id)).run();
      return "rework" as const;
    });
    if (result !== "lost") {
      const jobId = this.stage(stageId)!.job_id;
      for (const x of this.job(jobId)!.stages) this.emitStage(x.id);
      this.emitJob(jobId);
    }
    return result;
  }

  /** Your decision on a finished video. */
  review(jobId: string, decision: "approved" | "rejected", notes: string): Job {
    const j = this.job(jobId);
    if (!j) throw new Error("No such job.");
    if (j.kind !== "video" || j.status !== "done") throw new Error("Only a finished video can be approved or rejected.");
    this.db.update(jobs).set({ review_status: decision, review_notes: notes.slice(0, 4000), reviewed_at: now() })
      .where(eq(jobs.id, jobId)).run();
    this.emitJob(jobId);
    return this.job(jobId)!;
  }

  /** Finished videos with your decision, newest first. */
  reviews(opts: { status?: Review["status"]; game?: string; limit?: number } = {}): Job[] {
    const rows = this.db.select().from(jobs)
      .where(and(eq(jobs.kind, "video"), opts.status ? eq(jobs.review_status, opts.status) : inArray(jobs.review_status, ["pending", "approved", "rejected"]),
        opts.game ? eq(jobs.game_slug, opts.game) : undefined))
      .orderBy(desc(jobs.finished_at)).limit(opts.limit ?? 50).all();
    if (rows.length === 0) return [];
    const stages = this.db.select().from(jobStages).where(inArray(jobStages.job_id, rows.map((r) => r.id))).all();
    return rows.map((r) => toJob(r, stages.filter((s) => s.job_id === r.id)));
  }

  /**
   * Stages whose lease ran out go back in the queue. The job carries on from that stage.
   * `all` takes back every running stage (used at startup: only one core runs at a time).
   */
  reclaim(all = false): Stage[] {
    const t = this.clock();
    const ids = this.db.transaction((tx) => {
      const stale = tx.select().from(jobStages)
        .where(and(eq(jobStages.status, "running"), all ? undefined : lt(jobStages.lease_until, t))).all();
      for (const s of stale) {
        tx.update(jobStages).set({
          status: "queued", lease_owner: null, lease_until: null, resumes: s.resumes + 1,
          attempts: Math.max(0, s.attempts - 1),       // an interruption is not a failed try
          note: "interrupted, will resume",
        }).where(eq(jobStages.id, s.id)).run();
      }
      return stale.map((s) => s.id);
    });
    const out = ids.map((id) => this.stage(id)!);
    for (const s of out) { this.emitStage(s.id); this.emitJob(s.job_id); }
    return out;
  }

  cancel(jobId: string): boolean {
    const ok = this.db.transaction((tx) => {
      const j = tx.select().from(jobs).where(eq(jobs.id, jobId)).get();
      if (!j || !["queued", "running"].includes(j.status)) return false;
      tx.update(jobStages).set({ status: "cancelled", lease_owner: null, lease_until: null })
        .where(and(eq(jobStages.job_id, jobId), inArray(jobStages.status, ["queued", "running", "waiting"]))).run();
      tx.update(jobs).set({
        status: "cancelled", finished_at: now(),
        error_json: JSON.stringify({ kind: "cancelled", message: "Cancelled by you.", hint: "Retry a stage to continue the job.", retryable: false }),
      }).where(eq(jobs.id, jobId)).run();
      return true;
    });
    if (ok) {
      for (const s of this.job(jobId)!.stages) this.emitStage(s.id);
      this.emitJob(jobId);
    }
    return ok;
  }

  /** Run a job again from one stage. Stages before it stay done; it and the ones after it run again. */
  retryFrom(jobId: string, idx: number): boolean {
    const ok = this.db.transaction((tx) => {
      const j = tx.select().from(jobs).where(eq(jobs.id, jobId)).get();
      if (!j || ["queued", "running"].includes(j.status)) return false;
      const all = tx.select().from(jobStages).where(eq(jobStages.job_id, jobId)).all();
      const target = all.find((s) => s.idx === idx);
      if (!target) return false;
      // a stage can only run if every stage before it is done
      if (all.some((s) => s.idx < idx && s.status !== "done")) return false;
      for (const s of all) {
        if (s.idx < idx) continue;
        tx.update(jobStages).set({
          status: s.idx === idx ? "queued" : "waiting", attempts: 0, progress: 0, note: "",
          error_json: null, output_json: null, started_at: null, finished_at: null,
          lease_owner: null, lease_until: null, available_at: null,
        }).where(eq(jobStages.id, s.id)).run();
      }
      // a re-run you ask for starts the quality checks' count again
      tx.update(jobs).set({ status: "queued", finished_at: null, error_json: null, review_status: "none", review_notes: "", reviewed_at: null, rework_json: null })
        .where(eq(jobs.id, jobId)).run();
      return true;
    });
    if (ok) {
      for (const s of this.job(jobId)!.stages) this.emitStage(s.id);
      this.emitJob(jobId);
    }
    return ok;
  }
}
