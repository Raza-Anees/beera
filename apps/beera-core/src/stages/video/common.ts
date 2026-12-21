// What the video stages share: render profiles, job files, and running Python, Blender, ffmpeg and Node.
import { copyFileSync, existsSync, linkSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Settings, FormatName } from "@beera/shared";
import { FORMAT_TIMING, frameSize } from "@beera/shared";
import { BeeraError } from "../../errors.ts";
import type { StageContext } from "../../runner.ts";
import { runTool } from "./proc.ts";
import type { Timeline } from "./timeline.ts";
// ---------------------------------------------------------------- render profiles
export const PROFILES = {
  // tiny and quick, for tests: 10 render frames a second, the edit at a quarter size
  smoke: { render: { engine: "EEVEE", device: "GPU", res: [216, 384], samples: 1, fps: 10 }, preview: [144, 256],
    hero: { wide: [640, 360], tall: [360, 640], samples: 2 }, editScale: 0.25 },
  // the manual flow's test profile: EEVEE, any graphics chip (about 2 s a frame on this PC)
  test: { render: { engine: "EEVEE", device: "GPU", res: [720, 1280], samples: 6, fps: 30 }, preview: [270, 480],
    hero: { wide: [1920, 1080], tall: [1080, 1920], samples: 32 }, editScale: 1 },
  // the gaming PC: Cycles on the GPU at full size
  final: { render: { engine: "CYCLES", device: "GPU", res: [1080, 1920], samples: 96, fps: 30 }, preview: [270, 480],
    hero: { wide: [1920, 1080], tall: [1080, 1920], samples: 160 }, editScale: 1 },
} as const;
export type Profile = (typeof PROFILES)[keyof typeof PROFILES];

export const VIDEO_FPS = 30;
export const TARGET_LUFS = -14;
export const TRUE_PEAK = -1.5;

// ---------------------------------------------------------------- helpers
export const readJson = (f: string) => JSON.parse(readFileSync(f, "utf8").replace(/^﻿/, ""));
export const writeJson = (f: string, data: unknown) => writeFileSync(f, JSON.stringify(data, null, 2));

export function profileOf(ctx: StageContext): Profile {
  return PROFILES[ctx.input.options?.profile ?? "test"];
}

/**
 * The profile turned to the job's format: the profiles are written for tall shorts, so a long (landscape)
 * video swaps width and height of the render and the previews, and uses the wide edit composition.
 */
export function shapeOf(ctx: StageContext) {
  const prof = profileOf(ctx);
  const wide = FORMAT_TIMING[ctx.job.format as FormatName]?.landscape ?? false;
  const turn = (r: readonly number[]) => (wide ? [r[1]!, r[0]!] : [r[0]!, r[1]!]);
  const [w, h] = frameSize(ctx.job.format as FormatName);
  return {
    wide, render: { ...prof.render, res: turn(prof.render.res) }, preview: turn(prof.preview),
    composition: wide ? "Long" : "Short", size: [Math.round(w * prof.editScale), Math.round(h * prof.editScale)] as [number, number],
  };
}

/** Folder and result of an earlier stage of this job. */
export function prev(ctx: StageContext, name: string) {
  const dir = ctx.dirOf(name);
  const out = ctx.outputs[name] as any;
  if (out === undefined) throw new BeeraError("internal", `The ${name} stage has not finished, so ${ctx.stage.name} cannot run.`);
  return { dir, out };
}

export function need(file: string, what: string) {
  if (!existsSync(file) || statSync(file).size === 0) {
    throw new BeeraError("internal", `${what} is missing (${file}). Retry the stage that makes it.`);
  }
  return file;
}

/** Hard link (no copy, same disk) or copy when linking is not possible. */
export function place(src: string, dst: string) {
  rmSync(dst, { force: true });
  try {
    linkSync(src, dst);
  } catch {
    copyFileSync(src, dst);
  }
}

export function writeJob(ctx: StageContext, data: unknown) {
  const f = path.join(ctx.dir, "job.json");
  writeJson(f, data);
  return f;
}

export const timelineOf = (ctx: StageContext): { file: string; tl: Timeline } => {
  const file = path.join(ctx.dirOf("voice"), "timeline.json");
  return { file, tl: readJson(need(file, "timeline.json")) };
};

export async function python(ctx: StageContext, script: string, job: unknown, span?: [number, number]) {
  const py = await ctx.env.tool("python");
  return (await runTool(ctx, py, [path.join(ctx.env.repo, "python", script), "--job", writeJob(ctx, job)], {
    span, label: `python ${script}`, quiet: /Warning|warn\(|dropout|weight_norm|torch\.nn/i,
  })).result;
}

export async function blender(ctx: StageContext, script: string, job: unknown, span?: [number, number]) {
  const exe = await ctx.env.tool("blender");
  const s: Settings = ctx.env.settings();
  const backend = s.blender_gpu_backend === "auto" ? [] : ["--gpu-backend", s.blender_gpu_backend];
  return (await runTool(ctx, exe, ["-b", "--factory-startup", ...backend, "--python-exit-code", "1",
    "-P", path.join(ctx.env.repo, "blender", "stages", script), "--", "--job", writeJob(ctx, job)], {
    span, label: `blender ${script}`, env: { BEERA_MC_TEXTURES: texturesDir(ctx) },
    // Blender 5 puts a clock and a module name before its own lines ("01:57.797  render  | Saved: ...")
    quiet: /^(?:[\d:.]+\s+\w+\s+\|\s*)?(Fra:|Saved: |Time: |Append frame|Info: |\s+Time: |Color management|Blender quit|Read prefs|Warning: \d+ x )/,
  })).result;
}

export async function ffmpeg(ctx: StageContext, args: string[], opts: { capture?: boolean; span?: [number, number] } = {}) {
  const exe = await ctx.env.tool("ffmpeg");
  return runTool(ctx, exe, ["-hide_banner", ...args], { label: "ffmpeg", capture: opts.capture, span: opts.span,
    quiet: opts.capture ? /./ : undefined });
}

export async function node(ctx: StageContext, job: unknown, span?: [number, number]) {
  return (await runTool(ctx, process.execPath, [path.join(ctx.env.repo, "remotion", "render.mjs"), "--job", writeJob(ctx, job)], {
    span, label: "node remotion/render.mjs", cwd: ctx.env.repo,
  })).result;
}

export function texturesDir(ctx: StageContext) {
  return ctx.env.settings().mc_textures || path.join(ctx.env.home, "assets", "mc");
}

export const manifestPart = (part: { tools?: Record<string, unknown>; seeds?: Record<string, unknown>; licences?: unknown[]; files?: string[] }) => part;
