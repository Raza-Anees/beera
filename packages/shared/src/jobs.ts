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

// dummy: practice stages (Phase 1). video: a real short from a typed idea (Phase 2) or an approved
// idea (Phase 4). ideas: the language model writes a batch of ideas and the uniqueness gate checks them.
export const JobKind = z.enum(["dummy", "video", "ideas"]);
export const PROFILES = ["smoke", "test", "final"] as const;
export const FAULTS = ["silence", "freeze", "loudness", "black"] as const;
export type Fault = (typeof FAULTS)[number];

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
    // video jobs, for testing the quality checks: the edit spoils its first output on purpose
    break: z.array(z.enum(FAULTS)).default([]),
    // ideas jobs: how many ideas to write, and anything you want the writer to know this time
    count: z.number().int().min(1).max(20).default(10),
    notes: z.string().max(2000).default(""),
    trends: z.string().max(2000).default(""),
    // video jobs from an approved idea: the model writes the shot list in the script stage
    from_idea: z.string().default(""),
    // Phase 8: made by the daily plan; its GPU stages wait for the night window in Settings
    night: z.boolean().default(false),
    // video jobs: a thumbnail design to use instead of the one Beera picks (classic, sticker, giant, ring, frame)
    thumb_design: z.enum(["", "classic", "sticker", "giant", "ring", "frame", "split"]).default(""),
  }).default({ seconds: 40, fail_once: "", profile: "test", break: [], count: 10, notes: "", trends: "", from_idea: "", night: false, thumb_design: "" }),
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

// your decision on a finished video (Phase 3); Phase 5 publishes only approved videos
export const REVIEW_STATUS = ["none", "pending", "approved", "rejected"] as const;
export const Review = z.object({
  status: z.enum(REVIEW_STATUS),
  notes: z.string(),
  at: z.string().nullable(),
});
export type Review = z.infer<typeof Review>;

// the quality checks sent the job back to an earlier stage (at most twice per job)
export const ReworkRound = z.object({
  round: z.number(),
  at: z.string(),
  target: z.string(),
  checks: z.array(z.string()),
});
export const Rework = z.object({ rounds: z.number(), history: z.array(ReworkRound) });
export type Rework = z.infer<typeof Rework>;
export const MAX_REWORK = 2;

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
  review: Review.default({ status: "none", notes: "", at: null }),
  rework: Rework.default({ rounds: 0, history: [] }),
  night: z.boolean().default(false),
});
export type Job = z.infer<typeof Job>;

// one quality check: what it found, and which stage is re-run when it fails (null: tell you instead)
export const QcCheck = z.object({
  id: z.string(),
  name: z.string(),
  ok: z.boolean(),
  detail: z.string(),
  blame: z.string().nullable(),
});
export type QcCheck = z.infer<typeof QcCheck>;

// what a failed check found, in plain words ("the checks found a frozen picture, silence")
export const PROBLEM_WORDS: Record<string, string> = {
  mix: "narration hard to hear", length: "the wrong length", size: "the wrong frame size", fps: "the wrong frame rate",
  codec: "the wrong colour range or codec", bitrate: "the wrong bitrate", loudness: "the wrong loudness", peak: "peaks that are too loud",
  freeze: "a frozen picture", black: "a black gap", silence: "silence", zone: "text in the button zone", licences: "an unknown licence",
};
export const problems = (ids: string[]) => ids.map((id) => PROBLEM_WORDS[id] ?? id).join(", ");
