// Ties the parts together: database, queue, workers, games, settings, tools, API.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
import { CreativeStore } from "./creative.ts";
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
    this.runner = new Runner(this.queue, this.events, this.owner, this.stageEnv());
    this.workers = new Workers(this.queue, this.runner, () => loadSettings(this.db).pools);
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
  approveIdea(id: string, profile: "smoke" | "test" | "final" = "test") {
    const idea = this.creative.get(id);
    if (!idea) throw new BeeraError("bad_input", `No idea ${id}.`);
    if (idea.status !== "proposed" && idea.status !== "duplicate") throw new BeeraError("bad_input", `This idea is already ${idea.status}.`);
    this.creative.decide(id, "approved", idea.status === "duplicate" ? [...idea.reasons, "You approved it anyway."] : idea.reasons);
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
    return { port: bound, token, resumed };
  }

  shutdown(why = "stopped") {
    this.stopping ??= (async () => {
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
