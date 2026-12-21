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
  // the Remotion project (Beera's own /remotion when empty) and the Python venv with Kokoro and faster-whisper
  remotion_project: z.string().default(""),
  python_venv: z.string().default(""),
  lease_seconds: z.number().int().min(5).max(600).default(15),
  // Blender's graphics backend for EEVEE. opengl works everywhere (this PC's Intel graphics needs it)
  blender_gpu_backend: z.enum(["opengl", "vulkan", "auto"]).default("opengl"),
  // fractions of the frame kept free of text (the platforms draw their buttons there)
  safe_zone: z.object({
    top: z.number().min(0).max(0.3).default(0.06),
    bottom: z.number().min(0).max(0.4).default(0.25),
    right: z.number().min(0).max(0.3).default(0.15),
    left: z.number().min(0).max(0.3).default(0.04),
  }).default({ top: 0.06, bottom: 0.25, right: 0.15, left: 0.04 }),
  // frames the edit renders at once (0 = CPU cores minus two)
  edit_concurrency: z.number().int().min(0).max(32).default(0),
  // the Minecraft textures, copied from your own install; empty = <Beera>/assets/mc
  mc_textures: z.string().default(""),
  // Phase 4: the language model that writes ideas, scripts and titles. Ollama is free and local;
  // Claude costs money and stays off unless you turn it on with a monthly budget (docs/DECISIONS.md).
  llm: z.object({
    provider: z.enum(["ollama", "claude", "off"]).default("ollama"),
    ollama_url: z.string().default("http://127.0.0.1:11434"),
    model: z.string().min(1).default("qwen2.5:7b"),
    embed_model: z.string().min(1).default("nomic-embed-text"),
    monthly_budget_usd: z.number().min(0).max(1000).default(0),
  }).default({ provider: "ollama", ollama_url: "http://127.0.0.1:11434", model: "qwen2.5:7b", embed_model: "nomic-embed-text", monthly_budget_usd: 0 }),
  // Phase 7: the weekly review (Monday from 09:00) and who writes the code of an approved proposal.
  // coder "" = you do the change on its branch; a command such as "claude -p" runs a coding agent
  // there. A coding agent may cost money, so it stays off unless you set it.
  improve: z.object({
    weekly: z.boolean().default(true),
    coder: z.string().default(""),
  }).default({ weekly: true, coder: "" }),
});

// what GET /api/llm reports: is the model there and ready
export const LlmStatus = z.object({
  provider: z.string(),
  model: z.string(),
  embed_model: z.string(),
  url: z.string(),
  running: z.boolean(),
  models: z.array(z.string()),
  ready: z.boolean(),
  missing: z.array(z.string()),
  spent_this_month_usd: z.number(),
  calls_this_month: z.number(),
});
export type LlmStatus = z.infer<typeof LlmStatus>;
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
