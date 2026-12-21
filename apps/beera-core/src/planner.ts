// Phase 8, scale: the daily plan for every game, the night window for the GPU, the disk clean-up policy
// and the daily database backup (BUILD_SPEC.md section 12, Phase 8).
//
//   plan      each day (after plan_at), for every game and every format its schedule asks for: how many
//             videos today, made from the oldest approved ideas as "night" jobs. When fewer than
//             backlog_days of approved (and waiting) ideas are left, a batch of new ideas is written.
//             Nothing is posted: finished videos still wait on the Approve screen.
//   night     the GPU takes planned jobs only inside the window (01:00-09:00 by default); jobs you start
//             yourself run at once, and "Render now" lets a planned one go early.
//   cleanup   finished videos older than N days keep final/ and every .json (the timeline the analytics
//             need included); renders, frames, scene files and sound files go. Off until you turn it on.
//   backup    a copy of the database every day in data/backups, the newest 14 kept.
import { existsSync, mkdirSync, readdirSync, rmSync, rmdirSync, statSync } from "node:fs";
import path from "node:path";
import type { GameProfile, Job, NewJob, Settings } from "@beera/shared";
import { FORMAT_TIMING } from "@beera/shared";
import type { Db } from "./db.ts";
import { now } from "./config.ts";
import type { CreativeStore } from "./creative.ts";
import { localDate } from "./improve.ts";

// ---------------------------------------------------------------- times
const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h! * 60 + m!;
};

/** Is `at` inside the window? A window may cross midnight (01:00-09:00 does not, 22:00-06:00 does). */
export function inWindow(at: Date, start: string, end: string) {
  const t = at.getHours() * 60 + at.getMinutes(), a = minutes(start), b = minutes(end);
  return a <= b ? t >= a && t < b : t >= a || t < b;
}

/** When the window next opens (now, if it is open). */
export function nextOpen(at: Date, start: string, end: string) {
  if (inWindow(at, start, end)) return at;
  const d = new Date(at);
  d.setHours(Math.floor(minutes(start) / 60), minutes(start) % 60, 0, 0);
  if (d <= at) d.setDate(d.getDate() + 1);
  return d;
}

/**
 * Videos a game wants today, per format. A rule "per week" spreads its count over the week (Monday first);
 * the same video goes to every platform, so per format the largest rule wins, never the sum.
 */
export function wantedToday(game: Pick<GameProfile, "schedule" | "formats_enabled">, day: Date) {
  const dow = (day.getDay() + 6) % 7;                  // Monday 0
  const out: Record<string, number> = {};
  for (const r of game.schedule) {
    if (!game.formats_enabled.includes(r.format) || r.count <= 0) continue;
    const n = r.per === "day" ? r.count : Math.floor(((dow + 1) * r.count) / 7) - Math.floor((dow * r.count) / 7);
    const capped = r.daily_cap > 0 ? Math.min(n, r.daily_cap) : n;     // daily_cap 0 = no cap
    out[r.format] = Math.max(out[r.format] ?? 0, capped);
  }
  return out;
}

/** Videos a game wants in the next `days` days, per format (for the idea backlog). */
export function wantedAhead(game: Pick<GameProfile, "schedule" | "formats_enabled">, from: Date, days: number) {
  const out: Record<string, number> = {};
  for (let i = 0; i < days; i++) {
    const d = new Date(from);
    d.setDate(d.getDate() + i);
    for (const [f, n] of Object.entries(wantedToday(game, d))) out[f] = (out[f] ?? 0) + n;
  }
  return out;
}

// ---------------------------------------------------------------- the plan
export type PlanRow = { day: string; game: string; format: string; wanted: number; made: string[]; notes: string[]; at: string };

export type PlannerOpts = {
  db: Db;
  creative: CreativeStore;
  games: () => GameProfile[];
  settings: () => Settings;
  jobs: (game: string) => Job[];
  createJob: (j: NewJob) => Job;
  modelReady: () => Promise<boolean>;
};

export class Planner {
  o: PlannerOpts;
  constructor(o: PlannerOpts) {
    this.o = o;
  }

  nightNow(at = new Date()) {
    const n = this.o.settings().plan.night;
    return !n.enabled || inWindow(at, n.start, n.end);
  }

  rows(day: string): PlanRow[] {
    return (this.o.db.$client.prepare("SELECT * FROM plan_days WHERE day = ? ORDER BY game_slug, format").all(day) as
      { day: string; game_slug: string; format: string; wanted: number; made_json: string; notes_json: string; at: string }[])
      .map((r) => ({ day: r.day, game: r.game_slug, format: r.format, wanted: r.wanted, made: JSON.parse(r.made_json), notes: JSON.parse(r.notes_json), at: r.at }));
  }

  planned(day: string) {
    return this.rows(day).length > 0;
  }

  /** Approved ideas not yet made into a video, oldest first. */
  approvedWaiting(game: string, format: string) {
    const ids = this.o.db.$client.prepare(`SELECT id FROM ideas WHERE game_slug = ? AND format = ? AND status = 'approved' AND video_job IS NULL
      ORDER BY created_at, rowid`).all(game, format) as { id: string }[];
    return ids.map((r) => this.o.creative.get(r.id)!);
  }

  /** Make today's videos and, where the backlog is short, a batch of ideas. Safe to run again: it only fills what is missing. */
  async plan(at = new Date()) {
    const day = localDate(at);
    const s = this.o.settings();
    const ready = await this.o.modelReady();
    const out: PlanRow[] = [];
    for (const game of this.o.games()) {
      const want = wantedToday(game, at);
      const ahead = wantedAhead(game, at, s.plan.backlog_days);
      const formats = [...new Set([...Object.keys(want), ...Object.keys(ahead)])];
      const jobs = this.o.jobs(game.slug);
      for (const format of formats) {
        const before = this.rows(day).find((r) => r.game === game.slug && r.format === format);
        const made = [...(before?.made ?? [])];
        const notes: string[] = [];
        const wanted = want[format] ?? 0;
        if (!FORMAT_TIMING[format as keyof typeof FORMAT_TIMING]) { notes.push(`Beera cannot make the ${format} format.`); }
        else {
          const ideas = this.approvedWaiting(game.slug, format);
          while (made.length < wanted && ideas.length) {
            const idea = ideas.shift()!;
            const job = this.o.createJob({ game: game.slug, kind: "video", format: format as NewJob["format"], title: idea.draft.title_lines.join(" "),
              options: { profile: s.plan.profile, from_idea: idea.id, night: true } as never });
            this.o.creative.decide(idea.id, "approved", null, job.id);
            made.push(job.id);
          }
          if (made.length < wanted) notes.push(`${wanted - made.length} more wanted today, but no approved ${format} idea is waiting. Approve some on the Ideas screen.`);
          // the backlog: approved ideas still waiting, plus ideas written and waiting for your review
          const proposed = this.o.creative.list({ game: game.slug, status: "proposed", limit: 500 }).filter((i) => i.format === format).length;
          const have = ideas.length + proposed;
          const need = ahead[format] ?? 0;
          if (have < need) {
            const writing = jobs.some((j) => j.kind === "ideas" && j.format === format && ["queued", "running"].includes(j.status));
            if (writing) notes.push(`A batch of ${format} ideas is being written.`);
            else if (!ready) notes.push(`Only ${have} ${format} ideas ahead for ${need} videos in ${s.plan.backlog_days} days, and the language model is not ready, so no new ideas were written.`);
            else {
              const j = this.o.createJob({ game: game.slug, kind: "ideas", format: format as NewJob["format"], title: `${game.name} ${format} ideas for ${day}`,
                options: { count: 10, notes: "", trends: "" } as never });
              notes.push(`Only ${have} ${format} ideas ahead for ${need} videos in ${s.plan.backlog_days} days: writing 10 new ones (job ${j.id}). They wait for your review.`);
            }
          }
        }
        const row = { day, game: game.slug, format, wanted, made, notes, at: now() };
        this.o.db.$client.prepare(`INSERT INTO plan_days (day, game_slug, format, wanted, made_json, notes_json, at) VALUES (?,?,?,?,?,?,?)
          ON CONFLICT(day, game_slug, format) DO UPDATE SET wanted = excluded.wanted, made_json = excluded.made_json, notes_json = excluded.notes_json, at = excluded.at`)
          .run(day, game.slug, format, wanted, JSON.stringify(made), JSON.stringify(notes), row.at);
        out.push(row);
      }
    }
    return out;
  }
}

// ---------------------------------------------------------------- disk clean-up
const KEEP_EXT = new Set([".json", ".srt", ".md", ".txt", ".log", ".jsonl", ".csv", ".yaml"]);

type Candidate = { job: string; title: string; folder: string; files: string[]; bytes: number; freed: number };

function walk(dir: string, out: string[] = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

/** Is this file one the policy deletes? Everything under final/ and every small text record stays. */
export function deletable(jobFolder: string, file: string) {
  const rel = path.relative(jobFolder, file).split(path.sep);
  if (rel[0] === "final" || rel.length < 2) return false;            // final/ and the job's own top files
  return !KEEP_EXT.has(path.extname(file).toLowerCase());
}

/** Old enough, finished, and decided on: the jobs the policy may clean. Waiting, failed and recent jobs are kept. */
export function cleanable(jobs: Job[], afterDays: number, at = new Date()) {
  const cut = at.getTime() - afterDays * 86_400_000;
  return jobs.filter((j) => {
    if (j.kind !== "video") return false;
    const when = Date.parse(j.finished_at ?? j.created_at);
    if (!(when < cut)) return false;
    if (j.status === "cancelled") return true;
    return j.status === "done" && j.review.status !== "pending";
  });
}

/** What the policy would delete now, and how much space that frees (a file hard-linked into final/ frees nothing). */
export function scanCleanup(jobs: Job[], afterDays: number, at = new Date()): Candidate[] {
  const out: Candidate[] = [];
  for (const j of cleanable(jobs, afterDays, at)) {
    if (!existsSync(j.folder)) continue;
    const files = walk(j.folder).filter((f) => deletable(j.folder, f));
    if (!files.length) continue;
    let bytes = 0, freed = 0;
    for (const f of files) {
      const st = statSync(f);
      bytes += st.size;
      if (st.nlink <= 1) freed += st.size;
    }
    out.push({ job: j.id, title: j.title, folder: j.folder, files, bytes, freed });
  }
  return out;
}

/** Delete what scanCleanup found, then the folders it left empty. */
export function runCleanup(cands: Candidate[]) {
  let files = 0, freed = 0;
  for (const c of cands) {
    for (const f of c.files) {
      if (!deletable(c.folder, f)) continue;                            // the same rule again, right before deleting
      rmSync(f, { force: true });
      files++;
    }
    freed += c.freed;
    for (const d of walkDirs(c.folder).reverse()) {
      try { if (readdirSync(d).length === 0) rmdirSync(d); } catch { /* not empty or gone */ }
    }
  }
  return { jobs: cands.length, files, freed };
}

function walkDirs(dir: string, out: string[] = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory() && e.name !== "final") {
      const p = path.join(dir, e.name);
      out.push(p);
      walkDirs(p, out);
    }
  }
  return out;
}

/** Bytes in a folder (the work folder per game, for the Plan screen). */
export function folderBytes(dir: string) {
  if (!existsSync(dir)) return 0;
  return walk(dir).reduce((n, f) => {
    try { return n + statSync(f).size; } catch { return n; }
  }, 0);
}

// ---------------------------------------------------------------- database backup
const BACKUP = /^beera-(\d{4}-\d{2}-\d{2})\.db$/;

export function backups(dir: string) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => BACKUP.test(f)).sort().reverse()
    .map((f) => ({ file: path.join(dir, f), day: f.match(BACKUP)![1]!, bytes: statSync(path.join(dir, f)).size }));
}

/** Today's copy of the database (SQLite's online backup, safe while jobs run), then keep only the newest `keep`. */
export async function backupDb(db: Db, dir: string, keep: number, at = new Date()) {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `beera-${localDate(at)}.db`);
  const tmp = `${file}.part`;
  rmSync(tmp, { force: true });
  await db.$client.backup(tmp);
  rmSync(file, { force: true });
  const { renameSync } = await import("node:fs");
  renameSync(tmp, file);
  const all = backups(dir);
  for (const b of all.slice(keep)) rmSync(b.file, { force: true });      // only Beera's own beera-<date>.db files
  return { file, bytes: statSync(file).size, kept: Math.min(all.length, keep), removed: all.slice(keep).map((b) => path.basename(b.file)) };
}
