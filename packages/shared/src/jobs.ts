// Jobs, stages and the queue's view of them.
import { z } from "zod";
import { Format } from "./game.ts";

export const POOLS = ["gpu", "cpu", "net"] as const;
export const Pool = z.enum(POOLS);
export type Pool = z.infer<typeof Pool>;

export const JOB_STATUS = ["queued", "running", "done", "failed", "cancelled"] as const;
export const JobStatus = z.enum(JOB_STATUS);
export type JobStatus = z.infer<typeof JobStatus>;

// waiting: an earlier stage is not done yet; queued: ready for a worker
export const STAGE_STATUS = ["waiting", "queued", "running", "done", "failed", "cancelled", "skipped"] as const;
export const StageStatus = z.enum(STAGE_STATUS);
export type StageStatus = z.infer<typeof StageStatus>;

export const ERROR_KINDS = [
  "tool_missing", "tool_failed", "qc_failed", "api_limit", "auth_expired", "out_of_budget",
  "timeout", "cancelled", "bad_input", "internal",
] as const;
export const ErrorKind = z.enum(ERROR_KINDS);

export const StageError = z.object({
  kind: ErrorKind,
  message: z.string(),
  hint: z.string(),           // the "what to do" line shown in the UI
  retryable: z.boolean(),
});
export type StageError = z.infer<typeof StageError>;

// dummy: practice stages (Phase 1). video: a real short from a typed idea (Phase 2)
export const JobKind = z.enum(["dummy", "video"]);
export const PROFILES = ["smoke", "test", "final"] as const;

export const NewJob = z.object({
  game: z.string().min(1),
  kind: JobKind.default("dummy"),
  format: Format.default("short_60"),
  title: z.string().min(1).max(120).default("Practice job"),
  options: z.object({
    // how long the practice stages take, in total seconds (roughly)
    seconds: z.number().min(2).max(600).default(40),
    // make one stage fail on its first try, to see a retry
    fail_once: z.string().default(""),
    // video jobs: smoke = tiny and fast (tests), test = EEVEE 720x1280, final = Cycles on the GPU 1080x1920
    profile: z.enum(PROFILES).default("test"),
  }).default({ seconds: 40, fail_once: "", profile: "test" }),
  // video jobs: the idea, checked against the Idea rules by the script stage
  idea: z.unknown().optional(),
});
export type NewJob = z.input<typeof NewJob>;

export const Stage = z.object({
  id: z.number(),
  job_id: z.string(),
  idx: z.number(),
  name: z.string(),
  title: z.string(),
  pool: Pool,
  status: StageStatus,
  attempts: z.number(),
  max_attempts: z.number(),
  resumes: z.number(),
  progress: z.number(),
  note: z.string(),
  started_at: z.string().nullable(),
  finished_at: z.string().nullable(),
  error: StageError.nullable(),
});
export type Stage = z.infer<typeof Stage>;

export const Job = z.object({
  id: z.string(),
  game_slug: z.string(),
  kind: JobKind,
  format: Format,
  title: z.string(),
  status: JobStatus,
  created_at: z.string(),
  started_at: z.string().nullable(),
  finished_at: z.string().nullable(),
  error: StageError.nullable(),
  folder: z.string(),
  stages: z.array(Stage).default([]),
});
export type Job = z.infer<typeof Job>;
