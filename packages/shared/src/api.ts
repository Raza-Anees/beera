// Settings, tool detection and the messages the core pushes over the WebSocket.
import { z } from "zod";
import { Job, Stage, Pool } from "./jobs.ts";

export const TOOL_IDS = ["node", "blender", "ffmpeg", "ffprobe", "python", "remotion", "git", "bash"] as const;
export const ToolId = z.enum(TOOL_IDS);
export type ToolId = z.infer<typeof ToolId>;

export const ToolInfo = z.object({
  id: ToolId,
  label: z.string(),
  path: z.string().nullable(),
  version: z.string().nullable(),
  source: z.enum(["setting", "env", "path", "search", "none"]),
  required: z.boolean(),
  hint: z.string(),
});
export type ToolInfo = z.infer<typeof ToolInfo>;

export const Settings = z.object({
  pools: z.object({
    gpu: z.number().int().min(1).max(4).default(1),
    cpu: z.number().int().min(1).max(32).default(2),
    net: z.number().int().min(1).max(8).default(2),
  }).default({ gpu: 1, cpu: 2, net: 2 }),
  // empty string = auto-detect
  tool_paths: z.record(z.string(), z.string()).default({}),
  // where the Remotion project and the Python venv live until /remotion and /python exist
  remotion_project: z.string().default(""),
  python_venv: z.string().default(""),
  lease_seconds: z.number().int().min(5).max(600).default(15),
});
export type Settings = z.infer<typeof Settings>;
export type SettingsInput = z.input<typeof Settings>;

export const PoolUsage = z.object({ pool: Pool, size: z.number(), busy: z.number(), queued: z.number() });

export const CoreStatus = z.object({
  version: z.string(),
  pid: z.number(),
  started_at: z.string(),
  home: z.string(),
  pools: z.array(PoolUsage),
  jobs: z.object({ queued: z.number(), running: z.number(), failed: z.number(), done: z.number() }),
});
export type CoreStatus = z.infer<typeof CoreStatus>;

export const CoreEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("hello"), status: CoreStatus }),
  z.object({ type: z.literal("job"), job: Job }),
  z.object({ type: z.literal("stage"), stage: Stage }),
  z.object({ type: z.literal("log"), job_id: z.string(), idx: z.number(), line: z.string() }),
  z.object({ type: z.literal("games") }),
  z.object({ type: z.literal("status"), status: CoreStatus }),
]);
export type CoreEvent = z.infer<typeof CoreEvent>;

// written by the core to data/core.json so the UI can find it
export const CoreConnection = z.object({
  port: z.number(),
  token: z.string(),
  pid: z.number(),
  started_at: z.string(),
});
export type CoreConnection = z.infer<typeof CoreConnection>;
