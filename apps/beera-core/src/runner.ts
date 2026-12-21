// Runs one claimed stage: gives it a folder, a log, a cancel signal and a time limit, keeps its lease
// alive with heartbeats, and reports the result back to the queue.
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Job, NewJob, Stage } from "@beera/shared";
import type { Queue, Claimed } from "./queue.ts";
import type { Events } from "./events.ts";
import { BeeraError, toStageError } from "./errors.ts";
import { now, VERSION } from "./config.ts";
import { runPractice } from "./stages/practice.ts";

export type StageContext = {
  job: Job;
  stage: Stage;
  input: NewJob;
  attempt: number;
  dir: string;                  // this stage's own folder inside the job folder
  signal: AbortSignal;          // aborted on cancel, shutdown, lost lease or time limit
  log: (line: string) => void;
  progress: (fraction: number, note?: string) => void;
};

export type StageFn = (ctx: StageContext) => Promise<unknown>;

export const stageDir = (jobFolder: string, idx: number, name: string) =>
  path.join(jobFolder, `${String(idx + 1).padStart(2, "0")}-${name}`);

// Phase 1: every stage of a "dummy" job is a practice stage
export function stageFor(job: Job, _stage: Stage): StageFn {
  if (job.kind === "dummy") return runPractice;
  throw new BeeraError("bad_input", `No stage code for job kind "${job.kind}".`);
}

/** Time limit for a stage: generous for practice stages, from settings later. */
export function timeLimitMs(input: NewJob) {
  return Math.max(60_000, (input.options?.seconds ?? 40) * 4000);
}

export function writeManifest(queue: Queue, jobId: string) {
  const job = queue.job(jobId);
  if (!job) return;
  mkdirSync(job.folder, { recursive: true });
  const manifest = {
    job: job.id, game: job.game_slug, kind: job.kind, format: job.format, title: job.title,
    status: job.status, created_at: job.created_at, updated_at: now(),
    input: queue.input(jobId),
    tools: { beera_core: VERSION, node: process.versions.node },
    seeds: {},
    licences: [],
    stages: job.stages.map((s) => ({
      idx: s.idx, name: s.name, status: s.status, attempts: s.attempts, resumes: s.resumes,
      folder: path.basename(stageDir(job.folder, s.idx, s.name)), error: s.error,
    })),
  };
  writeFileSync(path.join(job.folder, "manifest.json"), JSON.stringify(manifest, null, 2));
}

export class Runner {
  queue: Queue;
  events: Events;
  owner: string;
  heartbeatMs: number;

  constructor(queue: Queue, events: Events, owner: string) {
    this.queue = queue;
    this.events = events;
    this.owner = owner;
    this.heartbeatMs = Math.max(500, Math.floor(queue.leaseMs / 3));
  }

  /** Returns when the stage has finished, failed or been stopped. Never throws. */
  async run(c: Claimed, outer: AbortController) {
    const { stage, job, input } = c;
    const dir = stageDir(job.folder, stage.idx, stage.name);
    mkdirSync(dir, { recursive: true });
    const logFile = path.join(dir, "log.txt");
    const log = (line: string) => {
      appendFileSync(logFile, `${now()}  ${line}\n`);
      this.events.emit({ type: "log", job_id: job.id, idx: stage.idx, line });
    };

    let lastProgress = stage.progress;
    let lastNote: string | undefined;
    let lost = false;
    const beat = setInterval(() => {
      if (!this.queue.heartbeat(stage.id, this.owner)) {
        lost = true;
        outer.abort(new BeeraError("cancelled", "The stage was stopped."));
      }
    }, this.heartbeatMs);
    const limit = timeLimitMs(input);
    const timer = setTimeout(() => outer.abort(new BeeraError("timeout", `Took longer than ${Math.round(limit / 1000)}s.`)), limit);

    log(`--- try ${stage.attempts}${stage.resumes ? `, resume ${stage.resumes}` : ""} (worker ${this.owner})`);
    try {
      const fn = stageFor(job, stage);
      const output = await fn({
        job, stage, input, attempt: stage.attempts, dir, signal: outer.signal, log,
        progress: (f, note) => {
          lastProgress = f;
          lastNote = note;
          if (!this.queue.heartbeat(stage.id, this.owner, lastProgress, lastNote)) {
            lost = true;
            outer.abort(new BeeraError("cancelled", "The stage was stopped."));
          }
        },
      });
      if (outer.signal.aborted) throw outer.signal.reason;
      this.queue.complete(stage.id, this.owner, output);
    } catch (e) {
      const reason = outer.signal.aborted ? outer.signal.reason : e;
      const err = toStageError(reason);
      if (lost || reason === "shutdown" || err.kind === "cancelled") {
        // cancelled, or the core is shutting down: the queue already knows, or the stage is
        // handed back so the next start resumes it
        log(reason === "shutdown" ? "stopped: the core is shutting down; will resume" : "stopped");
      } else {
        log(`FAILED (${err.kind}): ${err.message}`);
        const r = this.queue.fail(stage.id, this.owner, err);
        log(r === "retry" ? "will retry after a short wait" : "no more tries; the job has failed");
      }
    } finally {
      clearInterval(beat);
      clearTimeout(timer);
      writeManifest(this.queue, job.id);
    }
  }
}
