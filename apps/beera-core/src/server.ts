// Local API: HTTP + WebSocket on 127.0.0.1 only, every request needs the random token.
import http from "node:http";
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { timingSafeEqual } from "node:crypto";
import { WebSocketServer, type WebSocket } from "ws";
import { NewJob, type CoreEvent } from "@beera/shared";
import type { Core } from "./core.ts";
import { BeeraError, toStageError } from "./errors.ts";
import { audit } from "./db.ts";
import { stageDir } from "./runner.ts";
import { issues } from "./games.ts";
import { compare } from "./review.ts";

type Req = http.IncomingMessage;
type Res = http.ServerResponse;
type Handler = (m: RegExpMatchArray, body: any, url: URL) => Promise<unknown> | unknown;

const MAX_BODY = 1 << 20;

function send(res: Res, code: number, data: unknown) {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(data));
}

function readBody(req: Req): Promise<any> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new BeeraError("bad_input", "Request too large.")); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
      catch { reject(new BeeraError("bad_input", "The request body is not valid JSON.")); }
    });
    req.on("error", reject);
  });
}

// files a job made, for the window to show (pictures, the video, reports); nothing outside the job folder
const FILE_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg", ".png": "image/png", ".mp4": "video/mp4", ".json": "application/json; charset=utf-8",
  ".srt": "text/plain; charset=utf-8", ".txt": "text/plain; charset=utf-8",
};

function sendFile(req: Req, res: Res, folder: string, rel: string) {
  const root = path.resolve(folder);
  const file = path.resolve(root, rel);
  const type = FILE_TYPES[path.extname(file).toLowerCase()];
  if (!rel || !file.startsWith(root + path.sep) || !type || !existsSync(file)) {
    return send(res, 404, { error: { kind: "bad_input", message: "No such file in this job.", hint: "", retryable: false } });
  }
  const size = statSync(file).size;
  const range = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
  if (range) {
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
    res.writeHead(206, { "content-type": type, "content-length": end - start + 1, "content-range": `bytes ${start}-${end}/${size}`, "accept-ranges": "bytes", "cache-control": "no-store" });
    createReadStream(file, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { "content-type": type, "content-length": size, "accept-ranges": "bytes", "cache-control": "no-store" });
  createReadStream(file).pipe(res);
}

function tokenOk(given: string | null | undefined, token: string) {
  if (!given) return false;
  const a = Buffer.from(given), b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

// only names that mean this machine, so a web page can't reach the API through DNS tricks
function hostOk(host: string | undefined) {
  if (!host) return false;
  const name = host.replace(/:\d+$/, "").replace(/^\[|\]$/g, "").toLowerCase();
  return name === "127.0.0.1" || name === "localhost" || name === "::1";
}

export function createServer(core: Core, token: string) {
  const routes: [string, RegExp, Handler][] = [
    ["GET", /^\/api\/status$/, () => core.status()],
    ["POST", /^\/api\/shutdown$/, () => { setTimeout(() => core.shutdown("asked through the API"), 50); return { ok: true }; }],

    ["GET", /^\/api\/games$/, () => core.games.list()],
    ["POST", /^\/api\/games$/, (_m, b) => {
      const g = core.games.create(String(b.name ?? "").trim(), String(b.slug ?? "").trim());
      audit(core.db, "user", "game.create", { slug: g.slug });
      core.events.emit({ type: "games" });
      return g;
    }],
    ["GET", /^\/api\/games\/([a-z0-9-]+)$/, (m) => ({ ...core.games.read(m[1]!), yaml: core.games.yaml(m[1]!) })],
    ["PUT", /^\/api\/games\/([a-z0-9-]+)$/, (m, b) => {
      const g = core.games.save(m[1]!, b);
      audit(core.db, "user", "game.save", { slug: g.slug });
      core.events.emit({ type: "games" });
      return { ...core.games.read(m[1]!), yaml: core.games.yaml(m[1]!) };
    }],

    ["GET", /^\/api\/jobs$/, (_m, _b, url) => core.queue.jobs({ game: url.searchParams.get("game") ?? undefined, limit: Number(url.searchParams.get("limit") ?? 100) })],
    ["POST", /^\/api\/jobs$/, (_m, b) => {
      const r = NewJob.safeParse(b);
      if (!r.success) throw new BeeraError("bad_input", issues(r.error).join("\n"));
      const g = core.games.read(r.data.game);
      if (!g.profile) throw new BeeraError("bad_input", `The game "${r.data.game}" has problems: ${g.problems.join("; ")}`, { hint: "Fix the game profile first." });
      const job = core.createJob(r.data);
      audit(core.db, "user", "job.create", { id: job.id, game: job.game_slug, kind: job.kind });
      return job;
    }],
    ["GET", /^\/api\/jobs\/([\w-]+)$/, (m) => {
      const j = core.queue.job(m[1]!);
      if (!j) throw new BeeraError("bad_input", "No such job.");
      return j;
    }],
    ["POST", /^\/api\/jobs\/([\w-]+)\/cancel$/, (m) => {
      const ok = core.queue.cancel(m[1]!);
      if (ok) { core.workers.abortJob(m[1]!); audit(core.db, "user", "job.cancel", { id: m[1] }); }
      return { ok };
    }],
    ["POST", /^\/api\/jobs\/([\w-]+)\/retry$/, (m, b) => {
      const job = core.queue.job(m[1]!);
      if (!job) throw new BeeraError("bad_input", "No such job.");
      const idx = typeof b.idx === "number" ? b.idx : job.stages.find((s) => s.status !== "done")?.idx;
      if (idx === undefined) throw new BeeraError("bad_input", "Every stage of this job is done.");
      const ok = core.queue.retryFrom(job.id, idx);
      if (!ok) throw new BeeraError("bad_input", "This stage can't be retried now.", { hint: "Wait for the job to stop, and retry only a stage whose earlier stages are done." });
      audit(core.db, "user", "job.retry", { id: job.id, idx });
      core.workers.tick();
      return core.queue.job(job.id);
    }],
    // the approval queue (Phase 3): your decision on finished videos. Approving posts nothing; Phase 5 publishes.
    ["GET", /^\/api\/reviews$/, (_m, _b, url) => {
      const st = url.searchParams.get("status");
      return core.queue.reviews({ status: st === "pending" || st === "approved" || st === "rejected" ? st : undefined, game: url.searchParams.get("game") ?? undefined });
    }],
    ["POST", /^\/api\/jobs\/([\w-]+)\/review$/, (m, b) => {
      const decision = b.decision === "approve" ? "approved" : b.decision === "reject" ? "rejected" : null;
      if (!decision) throw new BeeraError("bad_input", "Say approve or reject.");
      const notes = typeof b.notes === "string" ? b.notes.trim() : "";
      if (decision === "rejected" && !notes) throw new BeeraError("bad_input", "Say why you reject it, so the next ideas can learn from it.");
      let job;
      try { job = core.queue.review(m[1]!, decision, notes); } catch (e) { throw new BeeraError("bad_input", (e as Error).message); }
      audit(core.db, "user", `video.${decision === "approved" ? "approve" : "reject"}`, { id: job.id, game: job.game_slug, notes: notes.slice(0, 200) });
      mkdirSync(path.join(job.folder, "final"), { recursive: true });
      writeFileSync(path.join(job.folder, "final", "review.json"), JSON.stringify(job.review, null, 2));
      return job;
    }],
    ["GET", /^\/api\/jobs\/([\w-]+)\/compare$/, (m) => {
      const job = core.queue.job(m[1]!);
      if (!job) throw new BeeraError("bad_input", "No such job.");
      const earlier = core.queue.jobs({ game: job.game_slug, limit: 40 })
        .filter((j) => j.id !== job.id && j.kind === "video" && j.status === "done" && j.created_at < job.created_at).slice(0, 5);
      return compare(job, earlier);
    }],
    ["GET", /^\/api\/jobs\/([\w-]+)\/stages\/(\d+)\/log$/, (m) => {
      const job = core.queue.job(m[1]!);
      const s = job?.stages.find((x) => x.idx === Number(m[2]));
      if (!job || !s) throw new BeeraError("bad_input", "No such stage.");
      const file = path.join(stageDir(job.folder, s.idx, s.name), "log.txt");
      return { file, text: existsSync(file) ? readFileSync(file, "utf8").slice(-200_000) : "" };
    }],

    // Phase 4: ideas from the language model. Approving one makes a video job; nothing is posted.
    ["GET", /^\/api\/llm$/, () => core.llmStatus()],
    ["GET", /^\/api\/ideas$/, (_m, _b, url) => core.creative.list({
      status: url.searchParams.get("status") ?? undefined, game: url.searchParams.get("game") ?? undefined,
      batch: url.searchParams.get("batch") ?? undefined, limit: Number(url.searchParams.get("limit") ?? 100) || 100,
    })],
    ["POST", /^\/api\/ideas\/([\w-]+)\/decide$/, (m, b) => {
      const reason = typeof b.reason === "string" ? b.reason.trim() : "";
      if (b.decision === "approve") {
        const profile = b.profile === "smoke" || b.profile === "final" ? b.profile : "test";
        // "now": the Make button on the Ideas screen starts the video at once, even with the daily plan on
        const idea = core.approveIdea(m[1]!, profile, b.now === true ? false : undefined);
        audit(core.db, "user", "idea.approve", { id: idea.id, game: idea.game_slug, video_job: idea.video_job });
        return idea;
      }
      if (b.decision === "reject") {
        if (!reason) throw new BeeraError("bad_input", "Say why, so the next ideas can learn from it.");
        const idea = core.rejectIdea(m[1]!, reason);
        audit(core.db, "user", "idea.reject", { id: idea.id, game: idea.game_slug, reason: reason.slice(0, 200) });
        return idea;
      }
      throw new BeeraError("bad_input", "Say approve or reject.");
    }],

    // Phase 6: the numbers of published videos, drops next to their shots, and what we have learned
    // Phase 8: the daily plan, the night window, the disk and the backups
    ["GET", /^\/api\/plan$/, () => core.planStatus()],
    ["POST", /^\/api\/plan\/run$/, async () => {
      const rows = await core.planner.plan();
      audit(core.db, "user", "plan.run", { rows: rows.map((r) => ({ game: r.game, format: r.format, wanted: r.wanted, made: r.made.length })) });
      return { rows };
    }],
    ["POST", /^\/api\/jobs\/([\w-]+)\/now$/, (m) => {
      const j = core.queue.runNow(m[1]!);
      if (!j) throw new BeeraError("bad_input", "No such job.");
      audit(core.db, "user", "job.run_now", { id: j.id });
      core.workers.tick();
      return j;
    }],
    ["GET", /^\/api\/disk\/clean$/, () => core.cleanPreview().map((c) => ({ job: c.job, title: c.title, files: c.files.length, bytes: c.bytes, freed: c.freed }))],
    ["POST", /^\/api\/disk\/clean$/, () => core.cleanNow()],
    ["POST", /^\/api\/backups$/, async () => core.backupNow()],
    ["GET", /^\/api\/proposals$/, () => ({
      proposals: core.improver.list().map((p) => (p.check ? { ...p, check: { ...p.check, diff: { ...p.check.diff, patch: "" } } } : p)),
      reports: core.improver.reports(),
      coder: core.settings().improve.coder,
    })],
    ["GET", /^\/api\/proposals\/([\w.-]+)\/diff$/, (m) => ({ patch: core.improver.get(m[1]!)?.check?.diff.patch ?? "" })],
    ["GET", /^\/api\/reports\/((?:weekly|daily)-\d{4}-\d{2}-\d{2}\.md)$/, (m) => {
      const f = path.join(core.p.home, "reports", m[1]!);
      if (!existsSync(f)) throw new BeeraError("bad_input", "No such report.");
      return { name: m[1], file: f, text: readFileSync(f, "utf8") };
    }],
    ["POST", /^\/api\/reports\/daily$/, () => {
      const r = core.improver.daily();
      audit(core.db, "user", "daily.note", { report: r.report });
      return { report: r.report, file: r.file };
    }],
    ["POST", /^\/api\/proposals\/review$/, async () => {
      const r = (await core.weekly(true))!;
      return { report: r.report, file: r.file, proposals: r.proposals.length };
    }],
    ["POST", /^\/api\/proposals\/([\w.-]+)\/(approve|reject|check|close)$/, async (m, b) => {
      const [id, what] = [m[1]!, m[2]!];
      const r = what === "approve" ? await core.improver.approve(id)
        : what === "reject" ? core.improver.reject(id, String(b?.reason ?? "").trim() || "no reason given")
        : what === "check" ? await core.improver.startCheck(id, { smoke: !!b?.smoke })
        : await core.improver.close(id);
      audit(core.db, "user", `proposal.${what}`, { id, branch: r.branch, status: r.status });
      return r;
    }],
    ["GET", /^\/api\/analytics$/, (_m, _b, url) => {
      const game = url.searchParams.get("game");
      if (!game) throw new BeeraError("bad_input", "Say which game.");
      return core.learning.overview(game);
    }],
    ["GET", /^\/api\/jobs\/([\w-]+)\/analytics$/, (m) => core.learning.analyse(m[1]!)],
    ["POST", /^\/api\/jobs\/([\w-]+)\/metrics$/, (m, b) => {
      const a = core.learning.import(m[1]!, b ?? {});
      audit(core.db, "user", "metrics.import", { id: m[1], platform: a.platform, age: a.age, retention_points: a.retention?.length ?? 0 });
      return a;
    }],

    ["GET", /^\/api\/settings$/, () => core.settings()],
    ["PUT", /^\/api\/settings$/, (_m, b) => {
      const s = core.saveSettings(b);
      audit(core.db, "user", "settings.save", { keys: Object.keys(b ?? {}) });
      return s;
    }],
    ["GET", /^\/api\/tools$/, () => core.tools()],
    ["POST", /^\/api\/tools\/detect$/, () => core.detectTools()],
  ];

  const server = http.createServer(async (req, res) => {
    // the UI is a separate origin (file:// or the dev server); the token is what protects the API
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-headers", "authorization, content-type");
    res.setHeader("access-control-allow-methods", "GET, POST, PUT, OPTIONS");
    if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (!hostOk(req.headers.host)) return send(res, 403, { error: { kind: "bad_input", message: "Wrong host.", hint: "", retryable: false } });
    if (url.pathname === "/api/ping") return send(res, 200, { ok: true, pid: process.pid });
    // <img> and <video> cannot send a header, so the file route also takes the token in the address
    const fileRoute = req.method === "GET" ? url.pathname.match(/^\/api\/jobs\/([\w-]+)\/file$/) : null;
    const auth = req.headers.authorization?.replace(/^Bearer /, "") ?? (fileRoute ? url.searchParams.get("token") : null);
    if (!tokenOk(auth, token)) return send(res, 401, { error: { kind: "auth_expired", message: "Missing or wrong token.", hint: "Restart the Beera window.", retryable: false } });
    if (fileRoute) {
      const job = core.queue.job(fileRoute[1]!);
      if (!job) return send(res, 404, { error: { kind: "bad_input", message: "No such job.", hint: "", retryable: false } });
      return sendFile(req, res, job.folder, url.searchParams.get("path") ?? "");
    }
    for (const [method, re, fn] of routes) {
      const m = url.pathname.match(re);
      if (!m || method !== req.method) continue;
      try {
        const body = method === "GET" ? {} : await readBody(req);
        return send(res, 200, await fn(m, body, url));
      } catch (e) {
        const err = toStageError(e);
        return send(res, err.kind === "internal" ? 500 : 400, { error: err });
      }
    }
    send(res, 404, { error: { kind: "bad_input", message: `No route ${req.method} ${url.pathname}`, hint: "", retryable: false } });
  });

  const wss = new WebSocketServer({ noServer: true });
  const clients = new Set<WebSocket>();
  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/ws" || !hostOk(req.headers.host) || !tokenOk(url.searchParams.get("token"), token)) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      clients.add(ws);
      ws.on("close", () => clients.delete(ws));
      ws.on("error", () => clients.delete(ws));
      ws.send(JSON.stringify({ type: "hello", status: core.status() } satisfies CoreEvent));
    });
  });
  const off = core.events.on((ev) => {
    const msg = JSON.stringify(ev);
    for (const c of clients) if (c.readyState === c.OPEN) c.send(msg);
  });

  return {
    server,
    listen: (port = 0) => new Promise<number>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => resolve((server.address() as { port: number }).port));
    }),
    close: () => new Promise<void>((resolve) => {
      off();
      for (const c of clients) c.terminate();
      wss.close();
      server.close(() => resolve());
      server.closeAllConnections();
    }),
  };
}
