import { afterEach, beforeEach, describe, expect, it } from "vitest";
import path from "node:path";
import type { StageDef } from "@beera/shared";
import { testQueue } from "./helpers.ts";
import { backoffMs } from "../src/queue.ts";

const THREE: StageDef[] = [
  { name: "a", title: "A", pool: "cpu", weight: 1, max_attempts: 2 },
  { name: "b", title: "B", pool: "gpu", weight: 1, max_attempts: 2 },
  { name: "c", title: "C", pool: "net", weight: 1, max_attempts: 1 },
];
const err = (retryable: boolean) => ({ kind: "tool_failed" as const, message: "boom", hint: "h", retryable });

let q: ReturnType<typeof testQueue>;
const make = (title = "j") => q.queue.create({ game: "g", title }, (id) => path.join(q.home.dir, id), THREE);

beforeEach(() => { q = testQueue(1000); });
afterEach(() => q.close());

describe("queue", () => {
  it("creates a job with the first stage queued and the rest waiting", () => {
    const j = make();
    expect(j.status).toBe("queued");
    expect(j.stages.map((s) => s.status)).toEqual(["queued", "waiting", "waiting"]);
  });

  it("only hands a stage to the pool it belongs to", () => {
    make();
    expect(q.queue.claim("gpu", "w")).toBeNull();
    const c = q.queue.claim("cpu", "w");
    expect(c?.stage.name).toBe("a");
    expect(q.queue.job(c!.job.id)!.status).toBe("running");
  });

  it("never gives the same stage to two workers", () => {
    make();
    expect(q.queue.claim("cpu", "w1")).not.toBeNull();
    expect(q.queue.claim("cpu", "w2")).toBeNull();
  });

  it("runs stages in order and finishes the job", () => {
    const j = make();
    for (const pool of ["cpu", "gpu", "net"] as const) {
      const c = q.queue.claim(pool, "w")!;
      expect(q.queue.complete(c.stage.id, "w", { ok: pool })).toBe(true);
    }
    const done = q.queue.job(j.id)!;
    expect(done.status).toBe("done");
    expect(done.stages.every((s) => s.status === "done" && s.progress === 1)).toBe(true);
  });

  it("takes the oldest job first", () => {
    const first = make("first");
    q.advance(10);
    make("second");
    expect(q.queue.claim("cpu", "w")!.job.id).toBe(first.id);
  });

  it("retries a retryable failure after a wait, then fails the job when tries run out", () => {
    const j = make();
    let c = q.queue.claim("cpu", "w")!;
    expect(q.queue.fail(c.stage.id, "w", err(true))).toBe("retry");
    expect(q.queue.claim("cpu", "w")).toBeNull();             // still waiting
    q.advance(backoffMs(1));
    c = q.queue.claim("cpu", "w")!;
    expect(c.stage.attempts).toBe(2);
    expect(q.queue.fail(c.stage.id, "w", err(true))).toBe("failed");
    const failed = q.queue.job(j.id)!;
    expect(failed.status).toBe("failed");
    expect(failed.error?.message).toBe("boom");
    expect(failed.stages[1]!.status).toBe("waiting");
  });

  it("does not retry a failure that would fail the same way again", () => {
    const j = make();
    const c = q.queue.claim("cpu", "w")!;
    expect(q.queue.fail(c.stage.id, "w", err(false))).toBe("failed");
    expect(q.queue.job(j.id)!.status).toBe("failed");
  });

  it("keeps a lease alive with heartbeats, and takes the stage back when they stop", () => {
    const j = make();
    const c = q.queue.claim("cpu", "w")!;
    q.advance(800);
    expect(q.queue.heartbeat(c.stage.id, "w", 0.5, "half")).toBe(true);
    q.advance(800);
    expect(q.queue.reclaim()).toHaveLength(0);                // heartbeat kept it alive
    q.advance(1500);
    const back = q.queue.reclaim();
    expect(back).toHaveLength(1);
    expect(back[0]!.status).toBe("queued");
    expect(back[0]!.resumes).toBe(1);
    expect(back[0]!.attempts).toBe(0);                        // an interruption is not a failed try
    expect(back[0]!.progress).toBe(0.5);
    // the old worker is told it lost the stage
    expect(q.queue.heartbeat(c.stage.id, "w")).toBe(false);
    expect(q.queue.complete(c.stage.id, "w")).toBe(false);
    expect(q.queue.claim("cpu", "w2")!.job.id).toBe(j.id);
  });

  it("at startup, takes back every running stage", () => {
    make();
    q.queue.claim("cpu", "old-core");
    expect(q.queue.reclaim(true)).toHaveLength(1);
  });

  it("cancels a job and stops its running stage", () => {
    const j = make();
    const c = q.queue.claim("cpu", "w")!;
    expect(q.queue.cancel(j.id)).toBe(true);
    expect(q.queue.heartbeat(c.stage.id, "w")).toBe(false);
    const cancelled = q.queue.job(j.id)!;
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.stages.every((s) => s.status === "cancelled")).toBe(true);
    expect(q.queue.claim("cpu", "w")).toBeNull();
  });

  it("retries one stage, keeping the stages before it", () => {
    const j = make();
    const a = q.queue.claim("cpu", "w")!;
    q.queue.complete(a.stage.id, "w");
    const b = q.queue.claim("gpu", "w")!;
    q.queue.fail(b.stage.id, "w", err(false));
    expect(q.queue.retryFrom(j.id, 2)).toBe(false);           // b is not done, so c can't run yet
    expect(q.queue.retryFrom(j.id, 1)).toBe(true);
    const again = q.queue.job(j.id)!;
    expect(again.status).toBe("queued");
    expect(again.stages.map((s) => s.status)).toEqual(["done", "queued", "waiting"]);
    expect(again.stages[1]!.attempts).toBe(0);
  });

  it("won't retry a job that is still running", () => {
    const j = make();
    q.queue.claim("cpu", "w");
    expect(q.queue.retryFrom(j.id, 0)).toBe(false);
  });

  it("pushes an event for every change", () => {
    const seen: string[] = [];
    q.events.on((e) => seen.push(e.type));
    make();
    q.queue.claim("cpu", "w");
    expect(seen).toContain("job");
    expect(seen).toContain("stage");
  });
});
