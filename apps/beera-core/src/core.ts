// Ties the parts together: database, queue, workers, games, settings, tools, API.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { CoreConnection, CoreStatus, NewJob, SettingsInput, ToolInfo } from "@beera/shared";
import { POOLS } from "@beera/shared";
import { paths, now, VERSION, type Paths } from "./config.ts";
import { openDb, audit, type Db } from "./db.ts";
import { Events } from "./events.ts";
import { Queue } from "./queue.ts";
import { Runner, writeManifest } from "./runner.ts";
import { Workers } from "./workers.ts";
import { Games } from "./games.ts";
import { loadSettings, saveSettings } from "./settings.ts";
import { detectAll } from "./tools.ts";
import { createServer } from "./server.ts";
import { BeeraError } from "./errors.ts";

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
  startedAt = now();
  owner = `core-${process.pid}-${randomBytes(3).toString("hex")}`;
  private toolCache: ToolInfo[] | null = null;
  private api: ReturnType<typeof createServer> | null = null;
  private stopping: Promise<void> | null = null;
  onExit: (code: number) => void = (code) => process.exit(code);

  constructor(home?: string) {
    this.p = paths(home);
    this.db = openDb(this.p.db);
    const s = loadSettings(this.db);
    this.queue = new Queue(this.db, this.events, { leaseMs: s.lease_seconds * 1000 });
    this.runner = new Runner(this.queue, this.events, this.owner);
    this.workers = new Workers(this.queue, this.runner, () => loadSettings(this.db).pools);
    this.games = new Games(this.p.games, this.db);
  }

  settings() {
    return loadSettings(this.db);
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
    const job = this.queue.create(input, (id, game) => path.join(this.p.work, game, id));
    writeManifest(this.queue, job.id);
    this.workers.tick();
    return job;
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
