// Resource pools: GPU = 1 (Blender renders), CPU = N (whisper, ffmpeg, Remotion), network (uploads).
// Each pool takes queued stages of its own kind while it has free slots.
import { POOLS, type Pool } from "@beera/shared";
import type { Queue } from "./queue.ts";
import type { Runner } from "./runner.ts";

export class Workers {
  queue: Queue;
  runner: Runner;
  sizes: () => Record<Pool, number>;
  // Phase 8: false outside the night window, so the GPU takes only jobs you started yourself
  nightNow: () => boolean = () => true;
  busy: Record<Pool, number> = { gpu: 0, cpu: 0, net: 0 };
  running = new Map<number, { job: string; ctl: AbortController; done: Promise<void> }>();
  stopping = false;
  started = false;          // nothing runs before start(): the core first hands back stages cut off by a crash
  private timers: NodeJS.Timeout[] = [];

  constructor(queue: Queue, runner: Runner, sizes: () => Record<Pool, number>) {
    this.queue = queue;
    this.runner = runner;
    this.sizes = sizes;
  }

  start(tickMs = 400) {
    this.started = true;
    this.timers.push(setInterval(() => this.tick(), tickMs));
    // stages whose lease ran out (a worker that hung) go back in the queue
    this.timers.push(setInterval(() => this.queue.reclaim(false), Math.max(1000, this.queue.leaseMs / 2)));
    this.tick();
  }

  tick() {
    if (this.stopping || !this.started) return;
    const sizes = this.sizes();
    for (const pool of POOLS) {
      while (this.busy[pool] < sizes[pool]) {
        const c = this.queue.claim(pool, this.runner.owner, pool === "gpu" && !this.nightNow());
        if (!c) break;
        this.busy[pool]++;
        const ctl = new AbortController();
        const done = this.runner.run(c, ctl).finally(() => {
          this.busy[pool]--;
          this.running.delete(c.stage.id);
          setImmediate(() => this.tick());
        });
        this.running.set(c.stage.id, { job: c.job.id, ctl, done });
      }
    }
  }

  /** Stop a job's running stages now (the queue has already marked them cancelled). */
  abortJob(jobId: string) {
    for (const r of this.running.values()) if (r.job === jobId) r.ctl.abort("cancelled");
  }

  /** Stop taking work, stop running stages, and hand them back to the queue to resume later. */
  async stop() {
    this.stopping = true;
    for (const t of this.timers) clearInterval(t);
    for (const r of this.running.values()) r.ctl.abort("shutdown");
    await Promise.allSettled([...this.running.values()].map((r) => r.done));
    this.queue.reclaim(true);
  }
}
