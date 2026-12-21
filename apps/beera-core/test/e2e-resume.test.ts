// The Phase 1 "done when": start a job, kill the core mid-job, start it again, and the job resumes.
// Runs the real daemon as a separate process and kills it hard (no clean shutdown).
import { afterAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { CoreConnection, Job } from "@beera/shared";
import { tempHome } from "./helpers.ts";

const MAIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "main.ts");
const home = tempHome();
const connFile = path.join(home.dir, "data", "core.json");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const procs: ChildProcess[] = [];

async function startCore() {
  const child = spawn(process.execPath, [MAIN], { env: { ...process.env, BEERA_HOME: home.dir }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  procs.push(child);
  let out = "";
  child.stdout!.on("data", (d) => { out += d; });
  child.stderr!.on("data", (d) => { out += d; });
  for (let i = 0; i < 100; i++) {
    if (existsSync(connFile)) {
      const c = JSON.parse(readFileSync(connFile, "utf8")) as CoreConnection;
      // core.json is written just before the startup lines are printed
      if (c.pid === child.pid && /listening on/.test(out)) { await sleep(50); return { child, c, output: () => out }; }
    }
    if (child.exitCode !== null) throw new Error(`core exited: ${out}`);
    await sleep(100);
  }
  throw new Error(`core did not start: ${out}`);
}

function api(c: CoreConnection) {
  return async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const r = await fetch(`http://127.0.0.1:${c.port}${url}`, {
      method, headers: { authorization: `Bearer ${c.token}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(JSON.stringify(data));
    return data as T;
  };
}

async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, ms: number, what: string): Promise<T> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(150);
  }
  throw new Error(`timed out waiting for ${what}`);
}

afterAll(async () => {
  for (const p of procs) if (p.exitCode === null) p.kill();
  await sleep(300);
  home.cleanup();
});

describe("kill the core mid-job and start it again", () => {
  it("resumes the job from the stage it was in, without redoing earlier stages", async () => {
    let core = await startCore();
    let call = api(core.c);

    // the API refuses requests without the token
    const noToken = await fetch(`http://127.0.0.1:${core.c.port}/api/status`);
    expect(noToken.status).toBe(401);

    await call("POST", "/api/games", { name: "Test Game", slug: "test-game" });
    const job = await call<Job>("POST", "/api/jobs", { game: "test-game", title: "kill test", options: { seconds: 12 } });
    const failing = await call<Job>("POST", "/api/jobs", { game: "test-game", title: "retry test", options: { seconds: 4, fail_once: "scene" } });

    // wait until the job is part-way through the render stage (index 5)
    const cut = await waitFor(async () => {
      const j = await call<Job>("GET", `/api/jobs/${job.id}`);
      const s = j.stages.find((x) => x.status === "running");
      return s && s.name === "render" && s.progress > 0.25 ? s : null;
    }, 30_000, "the render stage to be part-way done");

    core.child.kill("SIGKILL");                      // a crash: no clean shutdown
    await waitFor(async () => core.child.exitCode !== null || core.child.signalCode !== null, 5000, "the core to die");
    expect(existsSync(path.join(home.dir, "data", "core.lock"))).toBe(true);   // left behind by the crash

    core = await startCore();                        // takes over the stale lock
    call = api(core.c);
    expect(core.output()).toMatch(/resuming 1 interrupted stage/);

    const done = await waitFor(async () => {
      const j = await call<Job>("GET", `/api/jobs/${job.id}`);
      return j.status === "done" ? j : j.status === "failed" ? Promise.reject(new Error(JSON.stringify(j.error))) : null;
    }, 40_000, "the job to finish");

    const render = done.stages[cut.idx]!;
    expect(render.resumes).toBe(1);
    expect(render.attempts).toBe(1);
    for (const s of done.stages.slice(0, cut.idx)) {
      expect(s.resumes, s.name).toBe(0);
      expect(s.attempts, s.name).toBe(1);
    }
    // the render picked up from its checkpoint, not from step 0
    const out = JSON.parse(readFileSync(path.join(done.folder, `${String(cut.idx + 1).padStart(2, "0")}-render`, "output.json"), "utf8"));
    expect(out.resumed_from).toBeGreaterThan(0);
    // every job has a manifest
    const manifest = JSON.parse(readFileSync(path.join(done.folder, "manifest.json"), "utf8"));
    expect(manifest.status).toBe("done");
    expect(manifest.stages).toHaveLength(done.stages.length);

    // the job asked to fail once in "scene" failed, waited, retried and finished
    const retried = await waitFor(async () => {
      const j = await call<Job>("GET", `/api/jobs/${failing.id}`);
      return j.status === "done" ? j : null;
    }, 40_000, "the retry job to finish");
    expect(retried.stages.find((s) => s.name === "scene")!.attempts).toBe(2);

    // a clean stop removes the lock and the connection file
    await call("POST", "/api/shutdown");
    await waitFor(async () => core.child.exitCode !== null, 10_000, "a clean exit");
    expect(core.child.exitCode).toBe(0);
    expect(existsSync(path.join(home.dir, "data", "core.lock"))).toBe(false);
  }, 120_000);
});
