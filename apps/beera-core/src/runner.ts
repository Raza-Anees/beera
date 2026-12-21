// Runs one claimed stage: gives it a folder, a log, a cancel signal and a time limit, keeps its lease
// alive with heartbeats, and reports the result back to the queue.
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { GameProfile, Job, NewJob, Settings, Stage, ToolId } from "@beera/shared";
import { pipelineFor, problems } from "@beera/shared";
import type { Queue, Claimed } from "./queue.ts";
import type { Events } from "./events.ts";
import { BeeraError, toStageError } from "./errors.ts";
import { now, VERSION } from "./config.ts";
import { runPractice } from "./stages/practice.ts";
import { VIDEO_STAGES } from "./stages/video/index.ts";
import { IDEAS_STAGES, type CreativeStore } from "./creative.ts";
import type { LlmProvider } from "./llm.ts";

/** What a stage can reach outside its job: the tools, the settings and the game profiles. */
export type StageEnv = {
  home: string;                 // the Beera folder (work, data, games)
  repo: string;                 // where Beera's own code is (python, blender, remotion)
  settings: () => Settings;
  tool: (id: ToolId) => Promise<string>;       // the tool's path, or a tool_missing error
  versions: () => Promise<Record<string, string | null>>;
  game: (slug: string) => GameProfile | null;
  creative?: CreativeStore;                    // ideas and the model-call log (Phase 4)
  llm?: () => LlmProvider;                     // the language model chosen in Settings > Models
  learnings?: (game: string) => string;        // games/<slug>/learnings.md, brought up to date (Phase 6)
};

const noEnv: StageEnv = {
  home: "", repo: "",
  settings: () => { throw new BeeraError("internal", "no settings in this runner"); },
  tool: async (id) => { throw new BeeraError("tool_missing", `no tools in this runner (${id})`); },
  versions: async () => ({}),
  game: () => null,
};

export type StageContext = {
  job: Job;
  stage: Stage;
  input: NewJob;
  attempt: number;
  dir: string;                  // this stage's own folder inside the job folder
  signal: AbortSignal;          // aborted on cancel, shutdown, lost lease or time limit
  log: (line: string) => void;
  progress: (fraction: number, note?: string) => void;
  env: StageEnv;
  outputs: Record<string, unknown>;         // what the finished stages of this job returned, by name
  dirOf: (name: string) => string;          // another stage's folder in this job
};

export type StageFn = (ctx: StageContext) => Promise<unknown>;

export const stageDir = (jobFolder: string, idx: number, name: string) =>
  path.join(jobFolder, `${String(idx + 1).padStart(2, "0")}-${name}`);

// a "dummy" job runs practice stages (Phase 1); a "video" job runs the real ones (Phase 2)
export function stageFor(job: Job, stage: Stage): StageFn {
  if (job.kind === "dummy") return runPractice;
  const fn = job.kind === "video" ? VIDEO_STAGES[stage.name] : job.kind === "ideas" ? IDEAS_STAGES[stage.name] : undefined;
  if (!fn) throw new BeeraError("bad_input", `No stage code for "${stage.name}" in a ${job.kind} job.`);
  return fn;
}

/** Time limit for one try of a stage: its own limit, or a generous one for practice stages. */
export function timeLimitMs(input: NewJob, stage?: Pick<Stage, "name">, kind: string = input.kind ?? "dummy") {
  const def = stage ? pipelineFor(kind).find((d) => d.name === stage.name) : undefined;
  if (def?.timeout_s) return def.timeout_s * 1000;
  return Math.max(60_000, (input.options?.seconds ?? 40) * 4000);
}

// versions of the outside tools (blender, ffmpeg ...), filled in by the core when it has found them
let extraTools: Record<string, string | null> = {};
export function setToolVersions(v: Record<string, string | null>) {
  extraTools = v;
}

export function writeManifest(queue: Queue, jobId: string) {
  const job = queue.job(jobId);
  if (!job) return;
  mkdirSync(job.folder, { recursive: true });
  // every finished stage may add tools, seeds, licences and files of its own
  const outputs = queue.outputs(jobId);
  const parts = Object.values(outputs).map((o: any) => o?.manifest ?? {});
  const merged = <T>(key: string) => Object.assign({}, ...parts.map((p: any) => p[key] ?? {})) as T;
  const input = queue.input(jobId);
  const manifest = {
    job: job.id, game: job.game_slug, kind: job.kind, format: job.format, title: job.title,
    status: job.status, created_at: job.created_at, updated_at: now(),
    input,
    profile: job.kind === "video" ? input.options?.profile ?? "test" : undefined,
    tools: { beera_core: VERSION, node: process.versions.node, ...extraTools, ...merged<Record<string, unknown>>("tools") },
    seeds: merged<Record<string, unknown>>("seeds"),
    licences: parts.flatMap((p: any) => p.licences ?? []),
    files: parts.flatMap((p: any) => p.files ?? []),
    stages: job.stages.map((s) => {
      const { manifest: _m, ...out } = (outputs[s.name] as any) ?? {};
      return {
        idx: s.idx, name: s.name, status: s.status, attempts: s.attempts, resumes: s.resumes,
        folder: path.basename(stageDir(job.folder, s.idx, s.name)), error: s.error,
        output: outputs[s.name] === undefined ? null : out,
      };
    }),
  };
  writeFileSync(path.join(job.folder, "manifest.json"), JSON.stringify(manifest, null, 2));
}

export class Runner {
  queue: Queue;
  events: Events;
  owner: string;
  heartbeatMs: number;

  env: StageEnv;

  constructor(queue: Queue, events: Events, owner: string, env: StageEnv = noEnv) {
    this.queue = queue;
    this.events = events;
    this.owner = owner;
    this.env = env;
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
    const limit = timeLimitMs(input, stage, job.kind);
    const timer = setTimeout(() => outer.abort(new BeeraError("timeout", `Took longer than ${Math.round(limit / 1000)}s.`)), limit);

    log(`--- try ${stage.attempts}${stage.resumes ? `, resume ${stage.resumes}` : ""} (worker ${this.owner})`);
    try {
      const fn = stageFor(job, stage);
      const output = await fn({
        job, stage, input, attempt: stage.attempts, dir, signal: outer.signal, log,
        env: this.env, outputs: this.queue.outputs(job.id),
        dirOf: (name) => {
          const other = job.stages.find((s) => s.name === name);
          if (!other) throw new BeeraError("internal", `This job has no "${name}" stage.`);
          return stageDir(job.folder, other.idx, other.name);
        },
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
        const back = reason instanceof BeeraError ? reason.sendBack : undefined;
        if (back) {
          const r = this.queue.sendBack(stage.id, this.owner, back.target, back.checks, err);
          log(r === "rework" ? `sent back: the ${back.target} stage runs again (it made ${problems(back.checks)}), then the checks run again`
            : `not sent back again (it already went back ${job.rework.rounds} time(s)); the job waits for you`);
        } else {
          const r = this.queue.fail(stage.id, this.owner, err);
          log(r === "retry" ? "will retry after a short wait" : "no more tries; the job has failed");
        }
      }
    } finally {
      clearInterval(beat);
      clearTimeout(timer);
      writeManifest(this.queue, job.id);
    }
  }
}
