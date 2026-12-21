// The stages of a "video" job (Phase 2): a real short from an idea typed in by hand.
// Each stage reads what the earlier stages left in the job folder, runs one tool, checks what it made,
// and returns a small result that also feeds manifest.json (tools, seeds, licences, files).
import { copyFileSync, existsSync, linkSync, mkdirSync, openSync, readSync, closeSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, appendFileSync, fstatSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Idea, FORMAT_TIMING, maxWords, wordCount, slugify, type Settings } from "@beera/shared";
import { BeeraError } from "../../errors.ts";
import type { StageContext, StageFn } from "../../runner.ts";
import { runTool } from "./proc.ts";
import { buildTimeline, safeZoneProblems, toSrt, type Timeline, type VoiceResult } from "./timeline.ts";

// ---------------------------------------------------------------- render profiles
export const PROFILES = {
  // tiny and quick, for tests: 10 render frames a second, the edit at a quarter size
  smoke: { render: { engine: "EEVEE", device: "GPU", res: [216, 384], samples: 1, fps: 10 }, preview: [144, 256],
    hero: { wide: [640, 360], tall: [360, 640], samples: 2 }, editScale: 0.25 },
  // the manual flow's test profile: EEVEE, any graphics chip (about 2 s a frame on this PC)
  test: { render: { engine: "EEVEE", device: "GPU", res: [720, 1280], samples: 6, fps: 30 }, preview: [270, 480],
    hero: { wide: [1280, 720], tall: [1080, 1920], samples: 32 }, editScale: 1 },
  // the gaming PC: Cycles on the GPU at full size
  final: { render: { engine: "CYCLES", device: "GPU", res: [1080, 1920], samples: 96, fps: 30 }, preview: [270, 480],
    hero: { wide: [1280, 720], tall: [1080, 1920], samples: 160 }, editScale: 1 },
} as const;
type Profile = (typeof PROFILES)[keyof typeof PROFILES];

const VIDEO_FPS = 30;
const TARGET_LUFS = -14;
const TRUE_PEAK = -1.5;

// ---------------------------------------------------------------- helpers
const readJson = (f: string) => JSON.parse(readFileSync(f, "utf8").replace(/^﻿/, ""));
const writeJson = (f: string, data: unknown) => writeFileSync(f, JSON.stringify(data, null, 2));

function profileOf(ctx: StageContext): Profile {
  return PROFILES[ctx.input.options?.profile ?? "test"];
}

/** Folder and result of an earlier stage of this job. */
function prev(ctx: StageContext, name: string) {
  const dir = ctx.dirOf(name);
  const out = ctx.outputs[name] as any;
  if (out === undefined) throw new BeeraError("internal", `The ${name} stage has not finished, so ${ctx.stage.name} cannot run.`);
  return { dir, out };
}

function need(file: string, what: string) {
  if (!existsSync(file) || statSync(file).size === 0) {
    throw new BeeraError("internal", `${what} is missing (${file}). Retry the stage that makes it.`);
  }
  return file;
}

/** Hard link (no copy, same disk) or copy when linking is not possible. */
function place(src: string, dst: string) {
  rmSync(dst, { force: true });
  try {
    linkSync(src, dst);
  } catch {
    copyFileSync(src, dst);
  }
}

function writeJob(ctx: StageContext, data: unknown) {
  const f = path.join(ctx.dir, "job.json");
  writeJson(f, data);
  return f;
}

const timelineOf = (ctx: StageContext): { file: string; tl: Timeline } => {
  const file = path.join(ctx.dirOf("voice"), "timeline.json");
  return { file, tl: readJson(need(file, "timeline.json")) };
};

async function python(ctx: StageContext, script: string, job: unknown, span?: [number, number]) {
  const py = await ctx.env.tool("python");
  return (await runTool(ctx, py, [path.join(ctx.env.repo, "python", script), "--job", writeJob(ctx, job)], {
    span, label: `python ${script}`, quiet: /Warning|warn\(|dropout|weight_norm|torch\.nn/i,
  })).result;
}

async function blender(ctx: StageContext, script: string, job: unknown, span?: [number, number]) {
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

async function ffmpeg(ctx: StageContext, args: string[], opts: { capture?: boolean; span?: [number, number] } = {}) {
  const exe = await ctx.env.tool("ffmpeg");
  return runTool(ctx, exe, ["-hide_banner", ...args], { label: "ffmpeg", capture: opts.capture, span: opts.span,
    quiet: opts.capture ? /./ : undefined });
}

async function node(ctx: StageContext, job: unknown, span?: [number, number]) {
  return (await runTool(ctx, process.execPath, [path.join(ctx.env.repo, "remotion", "render.mjs"), "--job", writeJob(ctx, job)], {
    span, label: "node remotion/render.mjs", cwd: ctx.env.repo,
  })).result;
}

function texturesDir(ctx: StageContext) {
  return ctx.env.settings().mc_textures || path.join(ctx.env.home, "assets", "mc");
}

const manifestPart = (part: { tools?: Record<string, unknown>; seeds?: Record<string, unknown>; licences?: unknown[]; files?: string[] }) => part;

// ---------------------------------------------------------------- 1. script and shot list
export const script: StageFn = async (ctx) => {
  const r = Idea.safeParse(ctx.input.idea);
  if (!r.success) {
    const lines = r.error.issues.map((i) => `${i.path.join(".") || "idea"}: ${i.message}`);
    throw new BeeraError("bad_input", `The idea has problems:\n${lines.join("\n")}`);
  }
  const idea = r.data;
  const format = ctx.job.format;
  const ft = FORMAT_TIMING[format];
  if (!ft) throw new BeeraError("bad_input", `The ${format} format is not built yet; Phase 2 makes short_30 and short_60.`);
  const game = ctx.env.game(ctx.job.game_slug);
  if (!game) throw new BeeraError("bad_input", `The game "${ctx.job.game_slug}" has no valid profile.`);
  if (idea.template === "mc_world" && !/minecraft/i.test(`${game.name} ${game.slug}`)) {
    throw new BeeraError("bad_input", `The mc_world template shows Minecraft, but this job is for "${game.name}".`);
  }
  const problems: string[] = [];
  const words = wordCount(idea);
  const limit = maxWords(format, idea.beats.length, idea.voice_speed);
  if (words > limit) problems.push(`The narration has ${words} words; about ${limit} fit in ${ft.duration} seconds. Cut ${words - limit}.`);
  // honest footage: show the game as it is
  idea.beats.forEach((b, i) => b.shots.forEach((s, k) => {
    if (s.subject === "zombie" && s.time === "day" && s.weather !== "rain") {
      problems.push(`Beat ${i + 1}, shot ${k + 1}: zombies burn in daylight in Minecraft. Use dawn, sunset, night or rain.`);
    }
  }));
  if (problems.length) throw new BeeraError("bad_input", problems.join("\n"));

  const names = [...new Set(idea.beats.flatMap((b) => b.text.match(/\b[A-Z][a-z]{2,}\b/g) ?? []))].slice(0, 12);
  const hint = `A short story set in ${game.name}.${names.length ? ` ${names.join(", ")}.` : ""}`;
  const shotList = {
    template: idea.template, seed: idea.seed, format, duration: ft.duration,
    beats: idea.beats.map((b, i) => ({ i, text: b.text, label: b.label ?? null, shots: b.shots, sfx: b.sfx })),
  };
  writeJson(path.join(ctx.dir, "idea.json"), idea);
  writeJson(path.join(ctx.dir, "shot_list.json"), shotList);
  ctx.log(`${idea.beats.length} beats, ${shotList.beats.reduce((n, b) => n + b.shots.length, 0)} shots, ${words} words (about ${limit} fit)`);
  return { idea: "idea.json", shot_list: "shot_list.json", words, max_words: limit, whisper_hint: hint,
    manifest: manifestPart({ seeds: { world: idea.seed }, files: ["01-script/idea.json", "01-script/shot_list.json"] }) };
};

// ---------------------------------------------------------------- 2. voice and word timing
export const voice: StageFn = async (ctx) => {
  const { dir: sdir, out: sout } = prev(ctx, "script");
  const idea = Idea.parse(readJson(path.join(sdir, "idea.json")));
  const ft = FORMAT_TIMING[ctx.job.format]!;
  const r = await python(ctx, "voice.py", {
    beats: idea.beats.map((b) => ({ text: b.text, label: b.label ?? null })),
    voice: idea.voice, speed: idea.voice_speed, duration: ft.duration, lead: ft.lead, tail: ft.tail,
    whisper: { model: "small.en", hint: sout.whisper_hint }, min_match: 0.9,
  }, [0, 0.95]);
  const v = readJson(need(path.join(ctx.dir, "voice.json"), "voice.json")) as VoiceResult;
  const tl = buildTimeline(idea, ctx.job.format as "short_30", v, VIDEO_FPS);
  writeJson(path.join(ctx.dir, "timeline.json"), tl);
  ctx.log(`video length ${tl.durationSeconds}s, ${tl.shots.length} shots, ${tl.events.length} sound cues, end card at ${tl.endCardAt}s`);
  return { narration: "narration.wav", timeline: "timeline.json", match: r.match, duration: tl.durationSeconds, shots: tl.shots.length,
    manifest: manifestPart({
      tools: { kokoro: r.versions.kokoro, faster_whisper: r.versions.faster_whisper, whisper_model: r.versions.whisper_model },
      licences: [{ asset: `voice ${idea.voice}`, source: "Kokoro-82M (hexgrad, Hugging Face)", licence: "Apache-2.0", kind: "voice" }],
      files: ["02-voice/narration.wav", "02-voice/voice.json", "02-voice/timeline.json"],
    }) };
};

// ---------------------------------------------------------------- 3. music and sound effects
export const sound: StageFn = async (ctx) => {
  const { file, tl } = timelineOf(ctx);
  const r = await python(ctx, "sound.py", {
    duration: tl.durationSeconds, mood: tl.mood, lift: tl.musicLift, events: tl.events, timeline: file, template: tl.template,
  });
  need(path.join(ctx.dir, "music.wav"), "music.wav");
  return { ...r, manifest: manifestPart({
    licences: [{ asset: "music bed and sound effects", source: "made by Beera from scratch (python/sound.py, numpy); no game audio", licence: "own work", kind: "audio" }],
    files: ["03-sound/music.wav", "03-sound/sfx.wav"],
  }) };
};

// ---------------------------------------------------------------- 4. scene build
async function ensureTextures(ctx: StageContext) {
  const dir = texturesDir(ctx);
  if (existsSync(path.join(dir, "block", "dirt.png"))) return;
  ctx.log(`Minecraft textures not found in ${dir}; copying them from your installed game`);
  const py = await ctx.env.tool("python");
  try {
    await runTool(ctx, py, [path.join(ctx.env.repo, "python", "extract_mc_assets.py")], { env: { BEERA_MC_TEXTURES: dir }, label: "python extract_mc_assets.py" });
  } catch (e) {
    throw new BeeraError("tool_missing", `Could not copy the Minecraft textures: ${(e as Error).message}`,
      { hint: "Install and run Minecraft Java once, or set the textures folder in Settings, then retry." });
  }
}

export const scene: StageFn = async (ctx) => {
  await ensureTextures(ctx);
  const { file, tl } = timelineOf(ctx);
  const prof = profileOf(ctx);
  const stills = [...new Set(tl.shots.map((s) => Math.round(((s.start + s.end) / 2) * 100) / 100))].slice(0, 12);
  const r = await blender(ctx, "scene.py", {
    template: tl.template, timeline: file, render: prof.render, stills, preview_res: prof.preview,
  }, [0, 0.98]);
  need(path.join(ctx.dir, "scene.blend"), "scene.blend");
  const sm = readJson(path.join(ctx.dir, "scene_manifest.json"));
  ctx.log(`${r.objects} objects, ${r.textures} game textures, previews in 04-scene/stills`);
  return { ...r, manifest: manifestPart({
    tools: { blender: r.blender }, seeds: { world: r.seed },
    licences: [...sm.licences, { asset: `${tl.template} scene template`, source: "Beera (blender/templates)", licence: "own work", kind: "scene" }],
    files: ["04-scene/scene.blend", "04-scene/scene_manifest.json", ...r.stills.map((s: string) => `04-scene/stills/${s}`)],
  }) };
};

// ---------------------------------------------------------------- 5. render
/** A JPEG cut off by a crash has no end marker; such frames are removed and rendered again. */
export function brokenFrames(dir: string) {
  if (!existsSync(dir)) return [];
  const bad: string[] = [];
  for (const f of readdirSync(dir).filter((n) => /^f_\d+\.jpg$/.test(n))) {
    const p = path.join(dir, f);
    const fd = openSync(p, "r");
    try {
      const size = fstatSync(fd).size;
      const buf = Buffer.alloc(2);
      if (size < 4) bad.push(p);
      else {
        readSync(fd, buf, 0, 2, size - 2);
        if (buf[0] !== 0xff || buf[1] !== 0xd9) bad.push(p);
      }
    } finally {
      closeSync(fd);
    }
  }
  return bad;
}

export const render: StageFn = async (ctx) => {
  const { file, tl } = timelineOf(ctx);
  const prof = profileOf(ctx);
  const fps = prof.render.fps;
  const frames = Math.round(tl.durationSeconds * fps);
  const framesDir = path.join(ctx.dir, "frames");
  const broken = brokenFrames(framesDir);
  for (const f of broken) rmSync(f, { force: true });
  if (broken.length) ctx.log(`removed ${broken.length} unfinished frame(s) left by a stop; they are rendered again`);
  const r = await blender(ctx, "render.py", {
    template: tl.template, timeline: file, render: prof.render, frames_dir: framesDir, frames,
  }, [0, 0.9]);

  const have = readdirSync(framesDir).filter((n) => /^f_\d+\.jpg$/.test(n)).length;
  if (have < frames) throw new BeeraError("tool_failed", `Only ${have} of ${frames} frames are on disk.`);
  const bad = brokenFrames(framesDir);
  if (bad.length) throw new BeeraError("tool_failed", `${bad.length} frame(s) are damaged, e.g. ${path.basename(bad[0]!)}.`);
  ctx.progress(0.92, "joining the frames into a video");
  const video = path.join(ctx.dir, "scene.mp4");
  await ffmpeg(ctx, ["-y", "-loglevel", "error", "-framerate", String(fps), "-i", path.join(framesDir, "f_%04d.jpg"),
    "-frames:v", String(frames), "-c:v", "libx264", "-crf", "15", "-preset", "medium", "-pix_fmt", "yuv420p", video]);
  const det = await ffmpeg(ctx, ["-nostats", "-i", video, "-vf", "blackdetect=d=0.3:pix_th=0.06", "-an", "-f", "null", "-"], { capture: true });
  const blacks = [...det.out.matchAll(/black_start:([\d.]+) black_end:([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
  if (blacks.length) ctx.log(`warning: black stretches in the render at ${blacks.map((b) => `${b[0]}-${b[1]}s`).join(", ")}`);
  // seconds per frame, for the render-time estimator
  if (r.rendered > 0) {
    mkdirSync(path.join(ctx.env.home, "data"), { recursive: true });
    appendFileSync(path.join(ctx.env.home, "data", "render-times.jsonl"), JSON.stringify({
      at: new Date().toISOString(), job: ctx.job.id, profile: ctx.input.options?.profile ?? "test", host: os.hostname(),
      engine: prof.render.engine, res: prof.render.res, samples: prof.render.samples, frames: r.rendered,
      seconds_per_frame: r.seconds_per_frame, gpu: r.render?.gpu ?? r.render?.device ?? null,
    }) + "\n");
  }
  return { video: "scene.mp4", frames, rendered: r.rendered, skipped: r.skipped, seconds_per_frame: r.seconds_per_frame,
    black: blacks, render: r.render, manifest: manifestPart({ tools: { blender: r.blender }, files: ["05-render/scene.mp4"] }) };
};

// ---------------------------------------------------------------- 6. look
// A stand-in for vivid_look, which is not on this PC (docs/EXISTING_TOOLS.md). Once the real tool is
// found, this stage calls it instead and these presets go away.
export const LOOKS: Record<string, string | null> = {
  none: null,
  vivid: "eq=contrast=1.05:saturation=1.22:gamma=0.98,unsharp=5:5:0.35:5:5:0",
  warm: "colorbalance=rs=0.04:gs=0.01:bs=-0.05:rm=0.03:bm=-0.03,eq=saturation=1.12",
  cool: "colorbalance=rs=-0.04:bs=0.05:bm=0.03,eq=saturation=1.05",
  night: "eq=brightness=-0.02:saturation=0.9,colorbalance=bs=0.06:bm=0.04",
};

export const look: StageFn = async (ctx) => {
  const { dir } = prev(ctx, "render");
  const { tl } = timelineOf(ctx);
  const src = need(path.join(dir, "scene.mp4"), "the render");
  const out = path.join(ctx.dir, "look.mp4");
  const filter = LOOKS[tl.look] ?? null;
  if (!filter) {
    place(src, out);
    ctx.log("look: none (the render is used as it is)");
  } else {
    await ffmpeg(ctx, ["-y", "-loglevel", "error", "-i", src, "-vf", filter, "-c:v", "libx264", "-crf", "15", "-preset", "medium", "-pix_fmt", "yuv420p", out]);
    ctx.log(`look: ${tl.look} (${filter})`);
  }
  return { video: "look.mp4", look: tl.look, filter, stand_in_for: "vivid_look (not found on this PC)", manifest: manifestPart({ files: ["06-look/look.mp4"] }) };
};

// ---------------------------------------------------------------- 7. edit
export const edit: StageFn = async (ctx) => {
  const { file } = timelineOf(ctx);
  const pub = path.join(ctx.dir, "public");
  mkdirSync(pub, { recursive: true });
  place(need(path.join(ctx.dirOf("look"), "look.mp4"), "the graded video"), path.join(pub, "scene.mp4"));
  place(need(path.join(ctx.dirOf("voice"), "narration.wav"), "the narration"), path.join(pub, "narration.wav"));
  place(need(path.join(ctx.dirOf("sound"), "music.wav"), "the music"), path.join(pub, "music.wav"));
  place(need(path.join(ctx.dirOf("sound"), "sfx.wav"), "the sound effects"), path.join(pub, "sfx.wav"));
  const s = ctx.env.settings();
  const prof = profileOf(ctx);
  const r = await node(ctx, {
    mode: "video", public_dir: pub, timeline: file, safe: s.safe_zone, scale: prof.editScale,
    files: { video: "scene.mp4", narration: "narration.wav", music: "music.wav", sfx: "sfx.wav" },
    out: path.join(ctx.dir, "edit.mp4"), concurrency: s.edit_concurrency || Math.max(2, os.cpus().length - 2),
  });
  need(path.join(ctx.dir, "edit.mp4"), "edit.mp4");
  return { video: "edit.mp4", seconds: r.seconds, layout: "layout.json",
    manifest: manifestPart({
      licences: [{ asset: "caption font (Segoe UI Black / Arial Black)", source: "Windows system font, drawn into the pictures; the font file is not shared", licence: "Microsoft font licence (rendered output)", kind: "font" }],
      files: ["07-edit/edit.mp4", "07-edit/layout.json"],
    }) };
};

// ---------------------------------------------------------------- 8. thumbnail
export const thumbnail: StageFn = async (ctx) => {
  const { file, tl } = timelineOf(ctx);
  const prof = profileOf(ctx);
  const b = await blender(ctx, "hero.py", {
    template: tl.template, timeline: file, render: prof.render, hero_samples: prof.hero.samples,
    heroes: [
      { kind: "wide", res: prof.hero.wide, out: path.join(ctx.dir, "thumb_bg.jpg") },
      { kind: "tall", res: prof.hero.tall, out: path.join(ctx.dir, "cover_bg.jpg") },
    ],
  }, [0, 0.7]);
  await node(ctx, {
    mode: "stills", public_dir: ctx.dir, timeline: file, safe: ctx.env.settings().safe_zone,
    files: { thumb_bg: "thumb_bg.jpg", cover_bg: "cover_bg.jpg" }, out: ctx.dir,
  }, [0.7, 1]);
  need(path.join(ctx.dir, "thumbnail.jpg"), "thumbnail.jpg");
  need(path.join(ctx.dir, "cover.jpg"), "cover.jpg");
  return { thumbnail: "thumbnail.jpg", cover: "cover.jpg", hero_t: tl.hero.t, samples: b.samples,
    manifest: manifestPart({ files: ["08-thumbnail/thumbnail.jpg", "08-thumbnail/cover.jpg"] }) };
};

// ---------------------------------------------------------------- 9. package
const lastLoudness = (text: string) => {
  const m = text.match(/\{[^{}]*"input_i"[^{}]*\}/g);
  if (!m) throw new BeeraError("tool_failed", "Could not read the loudness measurement from ffmpeg.");
  return JSON.parse(m[m.length - 1]!);
};

export type Check = { name: string; ok: boolean; detail: string };

export const pack: StageFn = async (ctx) => {
  const { tl } = timelineOf(ctx);
  const idea = Idea.parse(readJson(path.join(ctx.dirOf("script"), "idea.json")));
  const game = ctx.env.game(ctx.job.game_slug);
  const src = need(path.join(ctx.dirOf("edit"), "edit.mp4"), "edit.mp4");
  const layout = readJson(need(path.join(ctx.dirOf("edit"), "layout.json"), "layout.json"));
  const prof = profileOf(ctx);

  // every asset needs a known licence before anything is packaged
  const licences = Object.values(ctx.outputs).flatMap((o: any) => o?.manifest?.licences ?? []);
  const unknown = licences.filter((l: any) => !l.licence || /unknown/i.test(l.licence) || !l.source);
  if (unknown.length) throw new BeeraError("bad_input", `These assets have no known licence: ${unknown.map((l: any) => l.asset).join(", ")}`,
    { hint: "Record where each asset came from and its licence, or replace it, then retry." });

  const final = path.join(ctx.job.folder, "final");
  mkdirSync(final, { recursive: true });
  const name = slugify(idea.title.join(" ")) || "video";
  const out = path.join(final, `${name}.mp4`);
  const norm = `loudnorm=I=${TARGET_LUFS}:TP=${TRUE_PEAK}:LRA=11`;
  ctx.progress(0.05, "measuring loudness");
  const m1 = lastLoudness((await ffmpeg(ctx, ["-nostats", "-i", src, "-vn", "-af", `${norm}:print_format=json`, "-f", "null", "-"], { capture: true })).out);
  ctx.progress(0.3, "setting loudness");
  await ffmpeg(ctx, ["-y", "-loglevel", "error", "-i", src, "-c:v", "copy", "-af",
    `${norm}:measured_I=${m1.input_i}:measured_TP=${m1.input_tp}:measured_LRA=${m1.input_lra}:measured_thresh=${m1.input_thresh}:offset=${m1.target_offset}:linear=true`,
    "-ar", "48000", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out]);
  ctx.progress(0.55, "checking the finished file");
  const m2 = lastLoudness((await ffmpeg(ctx, ["-nostats", "-i", out, "-vn", "-af", `${norm}:print_format=json`, "-f", "null", "-"], { capture: true })).out);
  const det = (await ffmpeg(ctx, ["-nostats", "-i", out, "-an", "-vf", "freezedetect=n=-60dB:d=0.5,blackdetect=d=0.3:pix_th=0.06", "-f", "null", "-"], { capture: true })).out;
  const freezeDur = [...det.matchAll(/freeze_duration: ([\d.]+)/g)].map((m) => Number(m[1]));
  const freezes = [...det.matchAll(/freeze_start: ([\d.]+)/g)].map((m, i) => ({ start: Number(m[1]), seconds: freezeDur[i] ?? null }));
  const blacks = [...det.matchAll(/black_start:([\d.]+) black_end:([\d.]+) black_duration:([\d.]+)/g)].map((m) => ({ start: Number(m[1]), seconds: Number(m[3]) }));
  const info = (await ffmpeg(ctx, ["-i", out, "-f", "null", "-t", "0", "-"], { capture: true })).out;
  const d = info.match(/Duration: (\d+):(\d+):([\d.]+)/);
  const seconds = d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0;
  const v = info.match(/Video: (\w+)[^\n]*?(\d{2,5})x(\d{2,5})[^\n]*?([\d.]+) fps/);
  const a = info.match(/Audio: (\w+)[^\n]*?(\d+) Hz/);
  const wantW = Math.round(1080 * prof.editScale), wantH = Math.round(1920 * prof.editScale);
  const lufs = Number(m2.input_i), peak = Number(m2.input_tp);
  const zoneProblems = safeZoneProblems(layout.layout, layout.boxes);
  const checks: Check[] = [
    { name: "Narration matches the script", ok: tl.check.matchRatio >= 0.9, detail: `${(tl.check.matchRatio * 100).toFixed(1)}% of words confirmed` },
    { name: "Length", ok: Math.abs(seconds - tl.durationSeconds) <= 0.15, detail: `${seconds.toFixed(2)}s (target ${tl.durationSeconds}s)` },
    { name: "Frame size", ok: !!v && Number(v[2]) === wantW && Number(v[3]) === wantH, detail: v ? `${v[2]}x${v[3]} (want ${wantW}x${wantH})` : "unknown" },
    { name: "Frame rate", ok: !!v && Math.abs(Number(v[4]) - tl.fps) < 0.01, detail: v ? `${v[4]} fps` : "unknown" },
    { name: "Codecs", ok: !!v && !!a && v[1] === "h264" && a[1] === "aac", detail: `${v ? v[1] : "?"} + ${a ? a[1] : "?"}` },
    { name: "Loudness", ok: Math.abs(lufs - TARGET_LUFS) <= 1.0, detail: `${lufs.toFixed(1)} LUFS (target ${TARGET_LUFS}), was ${m1.input_i} before` },
    { name: "True peak", ok: peak <= -1.0, detail: `${peak.toFixed(1)} dBTP` },
    { name: "No frozen picture", ok: freezes.length === 0, detail: freezes.length ? freezes.map((f) => `${f.seconds ?? "to the end"}s at ${f.start}s`).join(", ") : "none found" },
    { name: "No black gap", ok: blacks.length === 0, detail: blacks.length ? blacks.map((b) => `${b.seconds}s at ${b.start}s`).join(", ") : "none found" },
    { name: "Text inside the safe zone", ok: zoneProblems.length === 0, detail: zoneProblems.length ? zoneProblems.join("; ") : `clear of the bottom ${Math.round(layout.layout.safe.bottom * 100)}% and right ${Math.round(layout.layout.safe.right * 100)}%` },
    { name: "Every asset has a licence", ok: true, detail: `${licences.length} assets recorded` },
  ];

  ctx.progress(0.8, "captions, thumbnail and metadata");
  writeFileSync(path.join(final, `${name}.srt`), toSrt(tl.words));
  place(path.join(ctx.dirOf("thumbnail"), "thumbnail.jpg"), path.join(final, "thumbnail.jpg"));
  place(path.join(ctx.dirOf("thumbnail"), "cover.jpg"), path.join(final, "cover.jpg"));
  const tags = [...new Set([...idea.tags, ...(game?.hashtags_base ?? []).map((h) => h.replace(/^#/, ""))])];
  const hashtags = [...new Set([...(game?.hashtags_base ?? []), "#shorts"])].map((h) => (h.startsWith("#") ? h : `#${h}`));
  const titleText = idea.title.join(" ").toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
  const metadata = {
    source: "typed idea (Phase 2; Claude writes titles and descriptions from Phase 4)",
    title: titleText.slice(0, 100),
    description: [idea.description, game?.cta ?? "", hashtags.join(" ")].filter(Boolean).join("\n\n"),
    tags, hashtags, made_for_kids: game?.audience?.made_for_kids ?? null, language: game?.languages?.[0] ?? "en",
    files: { video: `${name}.mp4`, captions: `${name}.srt`, thumbnail: "thumbnail.jpg", cover: "cover.jpg" },
  };
  writeJson(path.join(final, "metadata.json"), metadata);
  writeJson(path.join(final, "licences.json"), licences);
  const report = {
    file: path.basename(out), megabytes: Number((statSync(out).size / 1048576).toFixed(2)),
    profile: ctx.input.options?.profile ?? "test", passed: checks.every((c) => c.ok), checks,
    loudness: { before: m1, after: m2 }, freezes, blacks, narration_problems: tl.check.problems,
  };
  writeJson(path.join(final, "report.json"), report);
  for (const c of checks) ctx.log(`${c.ok ? "PASS" : "FAIL"}  ${c.name.padEnd(28)} ${c.detail}`);
  const failed = checks.filter((c) => !c.ok);
  if (failed.length) {
    throw new BeeraError("qc_failed", `${failed.length} final check(s) failed: ${failed.map((c) => c.name).join(", ")}. See final/report.json.`, { retryable: false });
  }
  ctx.log(`final video: final/${name}.mp4 (${report.megabytes} MB)`);
  return { video: `final/${name}.mp4`, report: "final/report.json", passed: true, megabytes: report.megabytes,
    manifest: manifestPart({ files: [`final/${name}.mp4`, `final/${name}.srt`, "final/thumbnail.jpg", "final/cover.jpg", "final/metadata.json", "final/report.json", "final/licences.json"] }) };
};

export const VIDEO_STAGES: Record<string, StageFn> = { script, voice, sound, scene, render, look, edit, thumbnail, package: pack };
