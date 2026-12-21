// Ties the parts together: database, queue, workers, games, settings, tools, API.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { promisify } from "node:util";
import { z } from "zod";
import path from "node:path";
import type { CoreConnection, CoreStatus, NewJob, SettingsInput, ToolId, ToolInfo } from "@beera/shared";
import { Idea, NewJob as NewJobSchema, POOLS, pipelineFor } from "@beera/shared";
import { paths, now, REPO, VERSION, type Paths } from "./config.ts";
import { openDb, audit, type Db } from "./db.ts";
import { Events } from "./events.ts";
import { Queue } from "./queue.ts";
import { Runner, setToolVersions, writeManifest, type StageEnv } from "./runner.ts";
import { Workers } from "./workers.ts";
import { Games } from "./games.ts";
import { loadSettings, saveSettings } from "./settings.ts";
import { detectAll } from "./tools.ts";
import { createServer } from "./server.ts";
import { BeeraError } from "./errors.ts";
import { CreativeStore, askJson } from "./creative.ts";
import { Improver, localDate, type Week } from "./improve.ts";
import { Planner, backupDb, backups, folderBytes, nextOpen, runCleanup, scanCleanup } from "./planner.ts";
import { loadPrompt, fill } from "./prompts.ts";
import { MetricStore } from "./analytics.ts";
import { Learning } from "./learning.ts";
import { Ollama, providerFor } from "./llm.ts";
import type { LlmStatus } from "@beera/shared";

function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function answersPing(file: string) {
  try {
    const c = JSON.parse(readFileSync(file, "utf8")) as CoreConnection;
    const r = await fetch(`http://127.0.0.1:${c.port}/api/ping`, { signal: AbortSignal.timeout(1500) });
    return r.ok;
  } catch {
    return false;
  }
}

export class Core {
  p: Paths;
  db: Db;
  events = new Events();
  queue: Queue;
  runner: Runner;
  workers: Workers;
  games: Games;
  creative: CreativeStore;
  learning: Learning;
  improver: Improver;
  planner: Planner;
  private weeklyTimer: ReturnType<typeof setInterval> | null = null;
  startedAt = now();
  owner = `core-${process.pid}-${randomBytes(3).toString("hex")}`;
  private toolCache: ToolInfo[] | null = null;
  private api: ReturnType<typeof createServer> | null = null;
  private stopping: Promise<void> | null = null;
  onExit: (code: number) => void = (code) => process.exit(code);

  constructor(home?: string) {
    this.p = paths(home);
    this.db = openDb(this.p.db);
    this.creative = new CreativeStore(this.db);
    const s = loadSettings(this.db);
    this.queue = new Queue(this.db, this.events, { leaseMs: s.lease_seconds * 1000 });
    this.learning = new Learning(new MetricStore(this.db), this.queue, this.creative, this.p.games);
    this.improver = new Improver({
      db: this.db, home: this.p.home, repo: REPO, learning: this.learning,
      coder: () => this.settings().improve.coder,
      direction: (w) => this.direction(w),
      smoke: (tree) => this.smokeCheck(tree),
      log: (line) => audit(this.db, "core", "weekly.note", { line }),
    });
    this.runner = new Runner(this.queue, this.events, this.owner, this.stageEnv());
    this.workers = new Workers(this.queue, this.runner, () => loadSettings(this.db).pools);
    this.planner = new Planner({
      db: this.db, creative: this.creative, settings: () => this.settings(),
      games: () => this.games.list().flatMap((g) => (g.profile ? [g.profile] : [])),
      jobs: (game) => this.queue.jobs({ game, limit: 500 }),
      createJob: (j) => this.createJob(j), modelReady: async () => (await this.llmStatus()).ready,
    });
    this.workers.nightNow = () => this.planner.nightNow();
    this.games = new Games(this.p.games, this.db);
  }

  settings() {
    return loadSettings(this.db);
  }

  private stageEnv(): StageEnv {
    return {
      home: this.p.home, repo: REPO,
      settings: () => this.settings(),
      tool: async (id: ToolId) => {
        const t = (await this.tools()).find((x) => x.id === id);
        if (!t?.path) {
          throw new BeeraError("tool_missing", `${t?.label ?? id} was not found.`, { hint: t?.hint ?? "Set its path in Settings > Tools." });
        }
        return t.path;
      },
      versions: async () => Object.fromEntries((await this.tools()).map((t) => [t.id, t.version])),
      creative: this.creative,
      llm: () => providerFor(this.settings().llm),
      learnings: (game: string) => this.learning.forIdeas(game),
      game: (slug: string) => {
        try {
          return this.games.read(slug).profile ?? null;
        } catch {
          return null;
        }
      },
    };
  }

  saveSettings(patch: SettingsInput) {
    const s = saveSettings(this.db, patch);
    this.toolCache = null;
    this.workers.tick();
    this.events.emit({ type: "status", status: this.status() });
    return s;
  }

  async tools() {
    return this.toolCache ?? this.detectTools();
  }

  async detectTools() {
    this.toolCache = await detectAll({ home: this.p.home, settings: this.settings() });
    setToolVersions(Object.fromEntries(this.toolCache.filter((t) => t.id !== "node").map((t) => [t.id, t.version])));
    return this.toolCache;
  }

  status(): CoreStatus {
    const sizes = this.settings().pools;
    return {
      version: VERSION, pid: process.pid, started_at: this.startedAt, home: this.p.home,
      pools: POOLS.map((pool) => ({ pool, size: sizes[pool], ...this.queue.poolCounts(pool) })),
      jobs: this.queue.counts(),
    };
  }

  createJob(input: NewJob) {
    const parsed = NewJobSchema.parse(input);
    if (parsed.kind === "video" && parsed.options.from_idea && parsed.idea === undefined) {
      const idea = this.creative.get(parsed.options.from_idea);
      if (!idea || idea.status !== "approved") throw new BeeraError("bad_input", "That idea is not approved.");
    } else if (parsed.kind === "video") {
      // catch a broken idea now, not minutes later in the script stage
      const r = Idea.safeParse(parsed.idea);
      if (!r.success) {
        throw new BeeraError("bad_input", r.error.issues.map((i) => `${i.path.join(".") || "idea"}: ${i.message}`).join("\n"));
      }
    }
    const job = this.queue.create(parsed, (id, game) => path.join(this.p.work, game, id), pipelineFor(parsed.kind));
    writeManifest(this.queue, job.id);
    this.workers.tick();
    return job;
  }

  /** Approve an idea: it becomes a video job; the script stage has the model write its shot list. Nothing is posted. */
  approveIdea(id: string, profile: "smoke" | "test" | "final" = "test", later = this.settings().plan.auto) {
    const idea = this.creative.get(id);
    if (!idea) throw new BeeraError("bad_input", `No idea ${id}.`);
    if (idea.status !== "proposed" && idea.status !== "duplicate") throw new BeeraError("bad_input", `This idea is already ${idea.status}.`);
    this.creative.decide(id, "approved", idea.status === "duplicate" ? [...idea.reasons, "You approved it anyway."] : idea.reasons);
    // with the daily plan on, an approved idea waits for its day; the plan makes it into a night job
    if (later) return this.creative.get(id)!;
    const job = this.createJob({ game: idea.game_slug, kind: "video", format: idea.format, title: idea.draft.title_lines.join(" "),
      options: { profile, from_idea: id } });
    return this.creative.decide(id, "approved", null, job.id);
  }

  rejectIdea(id: string, reason: string) {
    const idea = this.creative.get(id);
    if (!idea) throw new BeeraError("bad_input", `No idea ${id}.`);
    if (idea.status === "approved" || idea.status === "used") throw new BeeraError("bad_input", `This idea is already ${idea.status}.`);
    return this.creative.decide(id, "rejected", [reason]);
  }

  /** Is the language model there: Ollama running, and the two models downloaded. */
  async llmStatus(): Promise<LlmStatus> {
    const s = this.settings().llm;
    const month = this.creative.month();
    const base = { provider: s.provider, model: s.model, embed_model: s.embed_model, url: s.ollama_url,
      spent_this_month_usd: month.usd, calls_this_month: month.calls };
    if (s.provider !== "ollama") return { ...base, running: false, models: [], ready: false, missing: [s.model, s.embed_model] };
    const models = (await new Ollama(s).models()) ?? null;
    const have = (m: string) => (models ?? []).some((x) => x === m || x === `${m}:latest` || x.split(":")[0] === m);
    const missing = [s.model, s.embed_model].filter((m) => !have(m));
    return { ...base, running: models !== null, models: models ?? [], ready: models !== null && missing.length === 0, missing };
  }

  /** Next week's direction from the local model. null (the report then uses the rules) when no model is ready. */
  private async direction(w: Week): Promise<string | null> {
    const s = this.settings().llm;
    if (s.provider === "off" || !(await this.llmStatus()).ready) return null;
    const games = [...new Set([...Object.keys(w.analytics), ...this.games.list().map((g) => g.slug)])];
    const learnings = games.map((g) => `### ${g}\n${this.learning.forIdeas(g)}`).join("\n\n");
    const prompt = loadPrompt(REPO, "weekly");
    const { value } = await askJson({
      provider: providerFor(s), store: this.creative, budget: s.monthly_budget_usd, prompt: prompt.ref, stage: "weekly",
      messages: fill(prompt, { week: JSON.stringify(w, null, 1), learnings }),
      schema: z.object({ direction: z.array(z.string().min(5).max(300)).min(1).max(6) }), temperature: 0.4,
    });
    return value.direction.map((d) => `- ${d}`).join("\n");
  }

  /** A smoke video (tiny and fast) made by the code in a proposal's worktree, in a scratch Beera folder of its own. */
  private async smokeCheck(tree: string) {
    const home = path.join(this.p.data, "check-home");
    rmSync(home, { recursive: true, force: true });
    mkdirSync(path.join(home, "data"), { recursive: true });
    cpSync(this.p.games, path.join(home, "games"), { recursive: true });
    const s = this.settings();
    // the worktree has no node_modules or venv of its own: point the scratch folder at the tools this core found.
    // Its code (scripts, stages, remotion/render.mjs) is still the worktree's; packages resolve through the repo's node_modules
    const found = await detectAll({ home: this.p.home, settings: s });
    const tool_paths = { ...s.tool_paths };
    for (const t of found) if (t.path && t.id !== "remotion" && t.id !== "python" && !tool_paths[t.id]) tool_paths[t.id] = t.path;
    const py = found.find((t) => t.id === "python")?.path;
    const db = openDb(path.join(home, "data", "beera.db"));
    saveSettings(db, {
      ...s, tool_paths, mc_textures: s.mc_textures || path.join(this.p.home, "assets", "mc"),
      remotion_project: s.remotion_project || REPO,
      python_venv: s.python_venv || (py ? path.dirname(path.dirname(py)) : ""),
    });
    db.$client.close();
    const t0 = Date.now();
    const tail = (t: string) => t.replace(/\x1b\[[0-9;]*m/g, "").split("\n").filter(Boolean).slice(-15).join("\n");
    try {
      const r = await promisify(execFile)(process.execPath, [path.join(tree, "scripts", "video-job.mjs"), "--profile", "smoke", "--home", home, "--quiet"],
        { cwd: tree, timeout: 30 * 60_000, maxBuffer: 32 << 20, windowsHide: true });
      return { ok: true, seconds: Math.round((Date.now() - t0) / 1000), tail: tail(r.stdout + r.stderr) };
    } catch (e: any) {
      return { ok: false, seconds: Math.round((Date.now() - t0) / 1000), tail: tail(`${e.stdout ?? ""}${e.stderr ?? ""}${e.message ?? ""}`) };
    }
  }

  /** Monday from 09:00: write last week's review once. Checked every hour while the core runs. */
  // ---------------------------------------------------------------- Phase 8: the daily jobs
  private dailyFile() {
    return path.join(this.p.data, "daily.json");
  }
  private dailyState(): Record<string, string> {
    try { return JSON.parse(readFileSync(this.dailyFile(), "utf8")); } catch { return {}; }
  }
  private dailyDone(what: string, day: string) {
    writeFileSync(this.dailyFile(), JSON.stringify({ ...this.dailyState(), [what]: day }, null, 2));
  }

  /** Once a day: the backup, the clean-up (if on) and, after plan_at, the plan (if on). Checked every hour. */
  async daily(at = new Date()) {
    const s = this.settings(), day = localDate(at), st = this.dailyState(), done: string[] = [];
    if (s.backup.enabled && st.backup !== day) {
      const b = await this.backupNow(at);
      this.dailyDone("backup", day);
      done.push(`backup ${path.basename(b.file)}`);
    }
    if (s.cleanup.enabled && st.cleanup !== day) {
      const r = this.cleanNow(at);
      this.dailyDone("cleanup", day);
      done.push(`clean-up: ${r.files} files, ${r.freed} bytes`);
    }
    const [h, m] = s.plan.plan_at.split(":").map(Number);
    if (s.plan.auto && st.plan !== day && at.getHours() * 60 + at.getMinutes() >= h! * 60 + m!) {
      const rows = await this.planner.plan(at);
      this.dailyDone("plan", day);
      audit(this.db, "core", "plan.daily", { day, rows: rows.map((r) => ({ game: r.game, format: r.format, wanted: r.wanted, made: r.made.length })) });
      done.push(`plan: ${rows.reduce((n, r) => n + r.made.length, 0)} videos queued`);
    }
    if (s.improve.daily && this.improver.dailyDue(at)) {
      const r = this.improver.daily(at);
      audit(this.db, "core", "daily.note", { report: r.report });
      done.push(`daily note ${r.report}`);
    }
    return done;
  }

  async backupNow(at = new Date()) {
    const r = await backupDb(this.db, path.join(this.p.data, "backups"), this.settings().backup.keep, at);
    audit(this.db, "core", "backup", { file: path.basename(r.file), bytes: r.bytes, removed: r.removed });
    return r;
  }

  cleanPreview(at = new Date()) {
    return scanCleanup(this.queue.jobs({ limit: 5000 }), this.settings().cleanup.after_days, at);
  }

  cleanNow(at = new Date()) {
    const r = runCleanup(this.cleanPreview(at));
    audit(this.db, "core", "cleanup", r);
    return r;
  }

  /** What the Plan screen shows. */
  planStatus(at = new Date()) {
    const s = this.settings();
    const day = localDate(at);
    const games = this.games.list().flatMap((g) => (g.profile ? [g.profile] : []));
    const preview = this.cleanPreview(at);
    const jobs = this.queue.jobs({ limit: 500 });
    return {
      day, plan: s.plan, cleanup: s.cleanup, backup: s.backup, planned: this.planner.rows(day), done_today: this.dailyState(),
      night: { open: this.planner.nightNow(at), next: nextOpen(at, s.plan.night.start, s.plan.night.end).toISOString() },
      waiting_for_night: jobs.filter((j) => j.night && ["queued", "running"].includes(j.status)).map((j) => ({ id: j.id, title: j.title, format: j.format, game: j.game_slug, status: j.status })),
      backlog: games.flatMap((g) => g.formats_enabled.map((f) => ({ game: g.slug, name: g.name, format: f,
        approved: this.planner.approvedWaiting(g.slug, f).length,
        proposed: this.creative.list({ game: g.slug, status: "proposed", limit: 500 }).filter((i) => i.format === f).length }))),
      disk: {
        work_bytes: folderBytes(this.p.work),
        per_game: games.map((g) => ({ game: g.slug, bytes: folderBytes(path.join(this.p.work, g.slug)) })),
        cleanable: { jobs: preview.length, bytes: preview.reduce((n, c) => n + c.freed, 0), files: preview.reduce((n, c) => n + c.files.length, 0) },
      },
      backups: backups(path.join(this.p.data, "backups")).map((b) => ({ day: b.day, bytes: b.bytes, file: b.file })),
    };
  }

  async weekly(force = false) {
    if (!force && (!this.settings().improve.weekly || !this.improver.due())) return null;
    const r = await this.improver.review();
    audit(this.db, "core", "weekly.review", { report: r.report, proposals: r.proposals.length });
    return r;
  }

  /** Only one core may run per Beera folder. A lock left by a crashed core is taken over. */
  async lock() {
    if (existsSync(this.p.lock)) {
      const pid = Number(readFileSync(this.p.lock, "utf8").trim());
      if (pid && pid !== process.pid && alive(pid) && (await answersPing(this.p.connection))) {
        throw new BeeraError("internal", `Beera core is already running (process ${pid}).`, { hint: "Use the running one, or stop it from the tray first." });
      }
    }
    writeFileSync(this.p.lock, String(process.pid));
  }

  async start(port = Number(process.env.BEERA_PORT ?? 0)) {
    await this.lock();
    // this is the only core, so anything still marked running was cut off by a crash: resume it
    const resumed = this.queue.reclaim(true);
    const token = randomBytes(32).toString("hex");
    this.api = createServer(this, token);
    const bound = await this.api.listen(port);
    const conn: CoreConnection = { port: bound, token, pid: process.pid, started_at: this.startedAt };
    writeFileSync(this.p.connection, JSON.stringify(conn, null, 2));
    audit(this.db, "core", "start", { pid: process.pid, port: bound, resumed: resumed.map((s) => `${s.job_id}#${s.idx}`) });
    this.workers.start();
    void this.detectTools();
    const tick = () => {
      void this.weekly().catch((e) => audit(this.db, "core", "weekly.failed", { error: (e as Error).message }));
      void this.daily().catch((e) => audit(this.db, "core", "daily.failed", { error: (e as Error).message }));
    };
    this.weeklyTimer = setInterval(tick, 600_000);          // every 10 minutes: the weekly review, the backup, the clean-up and the plan
    this.weeklyTimer.unref();
    setTimeout(tick, 60_000).unref();
    return { port: bound, token, resumed };
  }

  shutdown(why = "stopped") {
    this.stopping ??= (async () => {
      if (this.weeklyTimer) clearInterval(this.weeklyTimer);
      await this.workers.stop();
      await this.api?.close();
      audit(this.db, "core", "stop", { why });
      for (const f of [this.p.connection, this.p.lock]) {
        try {
          if (f === this.p.lock && readFileSync(f, "utf8").trim() !== String(process.pid)) continue;
          rmSync(f, { force: true });
        } catch { /* already gone */ }
      }
      this.db.$client.close();
      this.onExit(0);
    })();
    return this.stopping;
  }
}
