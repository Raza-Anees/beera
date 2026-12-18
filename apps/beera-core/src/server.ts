// Local API: HTTP + WebSocket on 127.0.0.1 only, every request needs the random token.
import http from "node:http";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { timingSafeEqual } from "node:crypto";
import { WebSocketServer, type WebSocket } from "ws";
import { NewJob, type CoreEvent } from "@beera/shared";
import type { Core } from "./core.ts";
import { BeeraError, toStageError } from "./errors.ts";
import { audit } from "./db.ts";
import { stageDir } from "./runner.ts";
import { issues } from "./games.ts";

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
    ["GET", /^\/api\/jobs\/([\w-]+)\/stages\/(\d+)\/log$/, (m) => {
      const job = core.queue.job(m[1]!);
      const s = job?.stages.find((x) => x.idx === Number(m[2]));
      if (!job || !s) throw new BeeraError("bad_input", "No such stage.");
      const file = path.join(stageDir(job.folder, s.idx, s.name), "log.txt");
      return { file, text: existsSync(file) ? readFileSync(file, "utf8").slice(-200_000) : "" };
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
    const auth = req.headers.authorization?.replace(/^Bearer /, "");
    if (!tokenOk(auth, token)) return send(res, 401, { error: { kind: "auth_expired", message: "Missing or wrong token.", hint: "Restart the Beera window.", retryable: false } });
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
