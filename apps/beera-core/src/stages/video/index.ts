// The stages of a "video" job: a real short from an idea typed in by hand (Phase 2), checked by the
// quality checks (Phase 3). Each stage reads what the earlier stages left in the job folder, runs one
// tool, checks what it made, and returns a small result that also feeds manifest.json.
import { metadataFromModel, shotListFromIdea } from "../../creative.ts";
import { GATE, closestTitle, hamming, phash } from "../../uniqueness.ts";
import { existsSync, mkdirSync, openSync, readSync, closeSync, readdirSync, rmSync, statSync, writeFileSync, appendFileSync, fstatSync } from "node:fs";
import os from "node:os";
import { createHash } from "node:crypto";
import path from "node:path";
import { Idea, VOICES, FORMAT_TIMING, BEAT_LIMIT, VideoMetadata, maxWords, minWords, wordCount, slugify, type Fault, type FormatName, type Warning } from "@beera/shared";
import { readFileSync, renameSync } from "node:fs";
import { BeeraError } from "../../errors.ts";
import type { StageContext, StageFn } from "../../runner.ts";
import { runTool } from "./proc.ts";
import { buildTimeline, toSrt, type VoiceResult } from "./timeline.ts";
import { qc, parseLoudness, type Span } from "./qc.ts";
import {
  PROFILES, VIDEO_FPS, TARGET_LUFS, TRUE_PEAK, readJson, writeJson, profileOf, shapeOf, prev, need, place,
  timelineOf, python, blender, ffmpeg, node, texturesDir, manifestPart,
} from "./common.ts";

export { PROFILES };

// ---------------------------------------------------------------- 1. script and shot list
export const script: StageFn = async (ctx) => {
  // an approved idea (Phase 4): the language model writes the shot list first, then the same checks run
  const raw = ctx.input.idea === undefined && ctx.input.options?.from_idea ? await shotListFromIdea(ctx) : ctx.input.idea;
  const r = Idea.safeParse(raw);
  if (!r.success) {
    const lines = r.error.issues.map((i) => `${i.path.join(".") || "idea"}: ${i.message}`);
    throw new BeeraError("bad_input", `The idea has problems:\n${lines.join("\n")}`);
  }
  const idea = r.data;
  const format = ctx.job.format as FormatName;
  const ft = FORMAT_TIMING[format];
  if (!ft) throw new BeeraError("bad_input", `Beera does not know the ${format} format.`);
  const game = ctx.env.game(ctx.job.game_slug);
  if (!game) throw new BeeraError("bad_input", `The game "${ctx.job.game_slug}" has no valid profile.`);
  if (idea.template === "mc_world" && !/minecraft/i.test(`${game.name} ${game.slug}`)) {
    throw new BeeraError("bad_input", `The mc_world template shows Minecraft, but this job is for "${game.name}".`);
  }
  const problems: string[] = [];
  const words = wordCount(idea);
  const limit = maxWords(format, idea.beats.length, idea.voice_speed);
  if (words > limit) problems.push(`The narration has ${words} words; about ${limit} fit in ${ft.duration} seconds. Cut ${words - limit}.`);
  const least = minWords(format, idea.voice_speed);
  if (words < least) problems.push(`The narration has ${words} words; a ${format} video needs at least ${ft.min} seconds, about ${least} words. Add ${least - words}.`);
  if (idea.beats.length > BEAT_LIMIT[format]) problems.push(`${idea.beats.length} beats is too many for ${format}: at most ${BEAT_LIMIT[format]}.`);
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
/**
 * The narrator for a video whose idea says "auto": a voice that suits the mood and that the last two videos of
 * the game did not use. `key` (the job id) makes the choice repeatable.
 */
export function pickVoice(key: string, mood: string, recent: string[]) {
  const fits = VOICES.filter((v) => (v.moods as readonly string[]).includes(mood)).map((v) => v.id as string);
  const pool = fits.length ? fits : VOICES.map((v) => v.id as string);
  const fresh = pool.filter((v) => !recent.slice(0, 2).includes(v));
  const list = fresh.length ? fresh : pool;
  return list[createHash("sha1").update(`voice:${key}`).digest()[0]! % list.length]!;
}

/** The narrators the last finished videos of this game used, newest first. */
function recentVoices(ctx: StageContext) {
  const out: string[] = [];
  for (const e of ctx.env.creative ? ctx.env.creative.earlierVideos(ctx.job.game_slug, ctx.job.id, 6) : []) {
    try {
      const dir = readdirSync(e.folder).find((n) => n.endsWith("-voice"));
      const f = dir ? path.join(e.folder, dir, "voice_choice.json") : "";
      if (f && existsSync(f)) out.push(String((readJson(f) as { voice?: string }).voice ?? ""));
    } catch { /* an earlier video's folder may be gone */ }
  }
  return out;
}

export const voice: StageFn = async (ctx) => {
  const { dir: sdir, out: sout } = prev(ctx, "script");
  const idea = Idea.parse(readJson(path.join(sdir, "idea.json")));
  const ft = FORMAT_TIMING[ctx.job.format]!;
  const narrator = idea.voice === "auto" ? pickVoice(ctx.job.id, idea.mood, recentVoices(ctx)) : idea.voice;
  writeJson(path.join(ctx.dir, "voice_choice.json"), { voice: narrator, asked: idea.voice, mood: idea.mood });
  ctx.log(`narrator ${narrator}${idea.voice === "auto" ? ` (picked for a ${idea.mood} video)` : ""}`);
  const r = await python(ctx, "voice.py", {
    beats: idea.beats.map((b) => ({ text: b.text, label: b.label ?? null })),
    voice: narrator, speed: idea.voice_speed, duration: ft.duration, lead: ft.lead, tail: ft.tail,
    whisper: { model: "small.en", hint: sout.whisper_hint }, min_match: 0.9,
  }, [0, 0.95]);
  const v = readJson(need(path.join(ctx.dir, "voice.json"), "voice.json")) as VoiceResult;
  const tl = buildTimeline(idea, ctx.job.format as "short_30", v, VIDEO_FPS);
  // a long video must really reach its shortest length; padding minutes of silence is not a video
  const spoken = v.sentences.at(-1)?.end ?? 0;
  if (ft.landscape && spoken + ft.tail < ft.min - 1) {
    const more = Math.ceil((ft.min - ft.tail - spoken) * 3.6);
    throw new BeeraError("bad_input", `The narration lasts ${spoken.toFixed(0)}s; a long video needs at least ${ft.min}s. Add about ${more} words.`, { retryable: false });
  }
  writeJson(path.join(ctx.dir, "timeline.json"), tl);
  ctx.log(`video length ${tl.durationSeconds}s, ${tl.shots.length} shots, ${tl.events.length} sound cues, end card at ${tl.endCardAt}s`);
  return { narration: "narration.wav", timeline: "timeline.json", voice: narrator, match: r.match, duration: tl.durationSeconds, shots: tl.shots.length,
    manifest: manifestPart({
      tools: { kokoro: r.versions.kokoro, faster_whisper: r.versions.faster_whisper, whisper_model: r.versions.whisper_model },
      licences: [{ asset: `voice ${narrator}`, source: "Kokoro-82M (hexgrad, Hugging Face)", licence: "Apache-2.0", kind: "voice" }],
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
  const shape = shapeOf(ctx);
  const stills = [...new Set(tl.shots.map((s) => Math.round(((s.start + s.end) / 2) * 100) / 100))].slice(0, 12);
  const r = await blender(ctx, "scene.py", {
    template: tl.template, timeline: file, render: shape.render, stills, preview_res: shape.preview,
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
/**
 * What the frames on disk were made from: the timeline, the frame size and Blender's scripts. When any of it changes
 * (the scene was built again, a template changed), the old frames are not reused: a render picks up where it stopped
 * only when it would draw the same pictures.
 */
export function framesRecipe(repo: string, timelineFile: string, render: unknown) {
  const h = createHash("sha256");
  h.update(readFileSync(timelineFile)).update(JSON.stringify(render));
  const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith(".py") && !e.name.startsWith("test_") ? [path.join(d, e.name)] : []);
  for (const f of walk(path.join(repo, "blender")).sort()) h.update(path.relative(repo, f)).update(readFileSync(f));
  return h.digest("hex").slice(0, 16);
}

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
  const recipe = framesRecipe(ctx.env.repo, file, shapeOf(ctx).render);
  const stamp = path.join(framesDir, "made-from.txt");
  if (existsSync(framesDir) && (existsSync(stamp) ? readFileSync(stamp, "utf8").trim() : "") !== recipe) {
    const old = readdirSync(framesDir).filter((n) => /^f_\d+\.jpg$/.test(n));
    for (const n of old) rmSync(path.join(framesDir, n), { force: true });
    if (old.length) ctx.log(`the scene changed since the ${old.length} frame(s) on disk were made; they are rendered again`);
  }
  mkdirSync(framesDir, { recursive: true });
  writeFileSync(stamp, recipe);
  const broken = brokenFrames(framesDir);
  for (const f of broken) rmSync(f, { force: true });
  if (broken.length) ctx.log(`removed ${broken.length} unfinished frame(s) left by a stop; they are rendered again`);
  // sent back by the quality checks: render the frozen or black moments again
  const last = ctx.job.rework.history.at(-1);
  if (last?.target === "render") {
    const rep = path.join(ctx.dirOf("qc"), "qc_report.json");
    const m = existsSync(rep) ? readJson(rep).measurements : null;
    const spans: Span[] = m ? [...(m.freezes ?? []), ...(m.blacks ?? [])] : [];
    const redo = spans.length ? spans : [{ start: 0, end: tl.durationSeconds }];
    let n = 0;
    for (const sp of redo) {
      for (let fr = Math.max(0, Math.floor((sp.start - 0.3) * fps)); fr <= Math.ceil((sp.end + 0.3) * fps); fr++) {
        for (const k of [fr, fr + 1]) {
          const p = path.join(framesDir, `f_${String(k).padStart(4, "0")}.jpg`);
          if (existsSync(p)) { rmSync(p, { force: true }); n++; }
        }
      }
    }
    ctx.log(`re-run ${last.round}: the checks found ${last.checks.join(", ")}; removed ${n} frame(s) so they are rendered again`);
  }
  const r = await blender(ctx, "render.py", {
    template: tl.template, timeline: file, render: shapeOf(ctx).render, frames_dir: framesDir, frames,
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
      engine: prof.render.engine, res: shapeOf(ctx).render.res, samples: prof.render.samples, frames: r.rendered, format: ctx.job.format,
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
/**
 * Two-pass loudness (-14 LUFS, true peak -1.5 dBTP, AAC 48 kHz), and the picture in standard TV range
 * BT.709. Blender's JPEG frames are full range ("yuvj420p"); phones show that too dark or washed out.
 */
/**
 * The AAC encoder adds about 3 dB to sharp clicks (the dig and break sounds), so peaks that are fine before
 * encoding come out over the limit. A limiter at 4x the sample rate (-3 dBFS) catches the peaks between
 * samples too; measured on "One day house": +1.4 dBTP without it, -2.9 with it, loudness -14.6 LUFS.
 */
export const PEAK_GUARD = "aresample=192000,alimiter=limit=0.7:attack=1:release=50:level=disabled,aresample=48000";

async function master(ctx: StageContext, src: string, out: string) {
  const norm = `loudnorm=I=${TARGET_LUFS}:TP=${TRUE_PEAK}:LRA=11`;
  const m1 = parseLoudness((await ffmpeg(ctx, ["-nostats", "-i", src, "-vn", "-af", `${norm}:print_format=json`, "-f", "null", "-"], { capture: true })).out);
  await ffmpeg(ctx, ["-y", "-loglevel", "error", "-i", src,
    "-vf", "scale=out_range=tv:out_color_matrix=bt709,format=yuv420p", "-c:v", "libx264", "-crf", "16", "-preset", "medium",
    "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-af",
    `${norm}:measured_I=${m1.lufs}:measured_TP=${m1.true_peak}:measured_LRA=${m1.lra}:measured_thresh=${m1.thresh}:offset=${m1.offset}:linear=true,${PEAK_GUARD}`,
    "-ar", "48000", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out]);
  ctx.log(`loudness: ${m1.lufs} LUFS before mastering, target ${TARGET_LUFS}`);
  // Linear loudnorm only raises a quiet mix as far as the peak ceiling lets it, and the limiter after it takes a
  // little more off a mix full of sharp hits (sword, poof): THE FIVE MINUTE HOUSE went from -23.1 to -15.2.
  // Measure the result and make up what is missing, in front of the same limiter (the picture is copied).
  for (let k = 0; k < 2; k++) {
    const got = parseLoudness((await ffmpeg(ctx, ["-nostats", "-i", out, "-vn", "-af", `${norm}:print_format=json`, "-f", "null", "-"], { capture: true })).out).lufs;
    if (!Number.isFinite(got) || Math.abs(got - TARGET_LUFS) <= 0.5) break;
    const gain = Math.max(-6, Math.min(6, TARGET_LUFS - got));
    const tmp = out.replace(/\.mp4$/, "_gain.mp4");
    await ffmpeg(ctx, ["-y", "-loglevel", "error", "-i", out, "-c:v", "copy", "-af", `volume=${gain.toFixed(2)}dB,${PEAK_GUARD}`,
      "-ar", "48000", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", tmp]);
    rmSync(out); renameSync(tmp, out);
    ctx.log(`loudness: ${got.toFixed(1)} LUFS after mastering, made up ${gain.toFixed(1)} dB`);
  }
}

/** Faults put in on purpose, at fixed points of the video, so the quality checks can be tested. */
async function spoil(ctx: StageContext, file: string, faults: Fault[]) {
  const { tl } = timelineOf(ctx);
  const d = tl.durationSeconds;
  const at = (f: number) => Math.round(d * f * 100) / 100;
  const tmp = path.join(ctx.dir, "edit_spoiled.mp4");
  const vf: string[] = [];
  const af: string[] = [];
  const done: { fault: Fault; start: number; end: number }[] = [];
  if (faults.includes("black")) { const s = at(0.62); vf.push(`drawbox=color=black:t=fill:enable='between(t,${s},${s + 1})'`); done.push({ fault: "black", start: s, end: s + 1 }); }
  if (faults.includes("silence")) { const s = at(0.3); af.push(`volume=0:enable='between(t,${s},${s + 1.5})'`); done.push({ fault: "silence", start: s, end: s + 1.5 }); }
  if (faults.includes("loudness")) { af.push("volume=-12dB"); done.push({ fault: "loudness", start: 0, end: d }); }
  const args = ["-y", "-loglevel", "error", "-i", file];
  let vmap = "0:v";
  const fc: string[] = [];
  if (faults.includes("freeze")) {
    const s = at(0.45), first = Math.round(s * tl.fps), last = first + Math.round(1.5 * tl.fps);
    args.push("-i", file);
    fc.push(`[0:v][1:v]freezeframes=first=${first}:last=${last}:replace=${first}${vf.length ? "," + vf.join(",") : ""}[v]`);
    vmap = "[v]";
    done.push({ fault: "freeze", start: s, end: s + 1.5 });
  } else if (vf.length) {
    fc.push(`[0:v]${vf.join(",")}[v]`);
    vmap = "[v]";
  }
  if (fc.length) args.push("-filter_complex", fc.join(";"));
  args.push("-map", vmap, "-map", "0:a");
  args.push(...(fc.length ? ["-c:v", "libx264", "-crf", "16", "-preset", "fast", "-pix_fmt", "yuv420p", "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"] : ["-c:v", "copy"]));
  args.push(...(af.length ? ["-af", af.join(","), "-c:a", "aac", "-b:a", "192k", "-ar", "48000"] : ["-c:a", "copy"]), "-movflags", "+faststart", tmp);
  await ffmpeg(ctx, args);
  place(tmp, file);
  rmSync(tmp, { force: true });
  for (const x of done) ctx.log(`TEST: spoiled on purpose: ${x.fault} ${x.start}-${x.end}s (the quality checks should catch it)`);
  return done;
}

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
    mode: "video", composition: shapeOf(ctx).composition, public_dir: pub, timeline: file, safe: s.safe_zone, scale: prof.editScale,
    files: { video: "scene.mp4", narration: "narration.wav", music: "music.wav", sfx: "sfx.wav" },
    out: path.join(ctx.dir, "edit_raw.mp4"), concurrency: s.edit_concurrency || Math.max(2, os.cpus().length - 2),
  }, [0, 0.85]);
  const raw = need(path.join(ctx.dir, "edit_raw.mp4"), "edit_raw.mp4");
  const out = path.join(ctx.dir, "edit.mp4");
  ctx.progress(0.87, "setting the loudness");
  await master(ctx, raw, out);
  // a test of the quality checks: spoil the first output on purpose (never after a re-run)
  const faults = ctx.input.options?.break ?? [];
  const broken = faults.length && ctx.job.rework.rounds === 0 ? await spoil(ctx, out, faults) : [];
  need(out, "edit.mp4");
  return { video: "edit.mp4", raw: "edit_raw.mp4", seconds: r.seconds, layout: "layout.json", broken,
    rework: ctx.job.rework.rounds,
    manifest: manifestPart({
      licences: [{ asset: "caption font (Segoe UI Black / Arial Black)", source: "Windows system font, drawn into the pictures; the font file is not shared", licence: "Microsoft font licence (rendered output)", kind: "font" }],
      files: ["07-edit/edit.mp4", "07-edit/layout.json"],
    }) };
};

// ---------------------------------------------------------------- 8. quality checks: see qc.ts
// ---------------------------------------------------------------- 9. thumbnail
/** What a thumbnail must have to be clicked. YouTube's own limits fail the stage; the rest warn on the Approve screen. */
export const THUMB = { min_w: 1280, min_h: 720, max_bytes: 2 * 1024 * 1024, bright: [0.22, 0.8], contrast: 0.45, colour: 0.12 } as const;

/** Mean brightness, contrast (the spread between the darkest and brightest tenth) and colour, all 0..1. */
export function parseSignalstats(text: string) {
  const get = (k: string) => { const m = text.match(new RegExp(`lavfi\\.signalstats\\.${k}=([\\d.]+)`)); return m ? Number(m[1]) : NaN; };
  return { bright: get("YAVG") / 255, contrast: (get("YHIGH") - get("YLOW")) / 255, colour: get("SATAVG") / 181 };
}

export function judgeThumb(m: { width: number; height: number; bytes: number; bright: number; contrast: number; colour: number },
  subject: { in_frame?: number; clear?: number } | undefined, small = false): Warning[] {
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const out: Warning[] = [
    { id: "thumb_size", name: "Thumbnail size", ok: small || (m.width >= THUMB.min_w && m.height >= THUMB.min_h),
      detail: `${m.width}×${m.height} (YouTube needs at least ${THUMB.min_w}×${THUMB.min_h})` },
    { id: "thumb_bytes", name: "Thumbnail file under 2 MB", ok: m.bytes <= THUMB.max_bytes, detail: `${(m.bytes / 1048576).toFixed(2)} MB` },
    { id: "thumb_bright", name: "Thumbnail bright enough", ok: m.bright >= THUMB.bright[0] && m.bright <= THUMB.bright[1],
      detail: `${pct(m.bright)} (between ${pct(THUMB.bright[0])} and ${pct(THUMB.bright[1])}; a dark picture is lost on a phone)` },
    { id: "thumb_contrast", name: "Thumbnail has contrast", ok: m.contrast >= THUMB.contrast,
      detail: `${pct(m.contrast)} between dark and bright (needs ${pct(THUMB.contrast)})` },
    { id: "thumb_colour", name: "Thumbnail has colour", ok: m.colour >= THUMB.colour, detail: `${pct(m.colour)} (needs ${pct(THUMB.colour)})` },
  ];
  if (subject && subject.in_frame !== undefined)
    out.push({ id: "thumb_subject", name: "Subject clear in the thumbnail", ok: (subject.in_frame ?? 0) >= 1 && (subject.clear ?? 0) >= 1,
      detail: `${pct(subject.in_frame ?? 0)} in the picture, clear of the words; ${pct(subject.clear ?? 0)} not hidden` });
  return out;
}

async function thumbChecks(ctx: StageContext, b: { pictures?: { kind: string; angle?: number }[]; tried?: { kind: string; angle: number; in_frame?: number; clear?: number }[] }, small: boolean) {
  const file = path.join(ctx.dir, "thumbnail.jpg");
  const probe = await ffmpeg(ctx, ["-i", file, "-vf", "signalstats,metadata=print", "-f", "null", "-"], { capture: true });
  const size = probe.out.match(/, (\d{2,5})x(\d{2,5})/);
  const m = { width: size ? Number(size[1]) : 0, height: size ? Number(size[2]) : 0, bytes: statSync(file).size, ...parseSignalstats(probe.out) };
  const pick = b.pictures?.find((p) => p.kind === "wide");
  const sub = b.tried?.find((t) => t.kind === "wide" && t.angle === pick?.angle);
  const checks = judgeThumb(m, sub, small);
  const hard = checks.filter((c) => !c.ok && (c.id === "thumb_size" || c.id === "thumb_bytes"));
  if (hard.length) throw new BeeraError("qc_failed", `The thumbnail breaks YouTube's limits: ${hard.map((c) => `${c.name} ${c.detail}`).join("; ")}.`);
  return checks;
}

/** Few words: a thumbnail is read in a second on a phone. The split design shows only its two labels. */
export function judgeWords(lines: string[]) {
  const n = lines.join(" ").split(/\s+/).filter(Boolean).length;
  return { id: "thumb_words", name: "Thumbnail has few words", ok: n <= THUMB_MAX_WORDS,
    detail: `${n} word${n === 1 ? "" : "s"} (at most ${THUMB_MAX_WORDS}; the most-viewed use 0 to 3)` };
}

/** Thumbnail designs (remotion/src/Poster.jsx) and their colours. */
export const THUMB_DESIGNS = ["classic", "sticker", "giant", "ring", "frame", "split"] as const;
/** Most words a thumbnail should carry: the most-viewed Minecraft thumbnails use 0 to 3 (docs/GAMEPLAY.md). */
export const THUMB_MAX_WORDS = 4;
export const THUMB_ACCENTS = ["yellow", "red", "diamond", "lime", "orange"] as const;

/**
 * A design and colour for this video: not one the last videos used, so the channel page doesn't look the same
 * all the way down. `key` (the job id) makes the choice repeatable. The ring needs to know where the subject is;
 * the split (before | after) needs a before picture, and when there is one it is chosen unless one of the last
 * two videos used it: it is the look the most-viewed Minecraft thumbnails use most.
 */
export function pickDesign(key: string, recent: { design?: string; accent?: string }[], canRing: boolean, canSplit = false) {
  const h = createHash("sha1").update(key).digest();
  const designs = THUMB_DESIGNS.filter((d) => (canRing || d !== "ring") && (canSplit || d !== "split"));
  if (canSplit && !recent.slice(0, 2).some((r) => r.design === "split")) {
    const freshA = THUMB_ACCENTS.filter((a) => !recent.slice(0, 2).some((r) => r.accent === a));
    const al = freshA.length ? freshA : [...THUMB_ACCENTS];
    return { design: "split", accent: al[h[1]! % al.length]! } as { design: (typeof THUMB_DESIGNS)[number]; accent: (typeof THUMB_ACCENTS)[number] };
  }
  const freshD = designs.filter((d) => !recent.slice(0, designs.length - 2).some((r) => r.design === d));
  const freshA = THUMB_ACCENTS.filter((a) => !recent.slice(0, 2).some((r) => r.accent === a));
  const dl = freshD.length ? freshD : designs, al = freshA.length ? freshA : [...THUMB_ACCENTS];
  return { design: dl[h[0]! % dl.length]!, accent: al[h[1]! % al.length]! } as { design: (typeof THUMB_DESIGNS)[number]; accent: (typeof THUMB_ACCENTS)[number] };
}

/** The designs the last finished videos of this game used, newest first. */
function recentDesigns(ctx: StageContext) {
  const store = ctx.env.creative;
  const out: { design?: string; accent?: string }[] = [];
  for (const e of store ? store.earlierVideos(ctx.job.game_slug, ctx.job.id, 6) : []) {
    try {
      const dir = readdirSync(e.folder).find((n) => n.endsWith("-thumbnail"));
      const f = dir ? path.join(e.folder, dir, "thumb_design.json") : "";
      if (f && existsSync(f)) out.push(readJson(f) as { design?: string; accent?: string });
    } catch { /* an earlier video's folder may be gone */ }
  }
  return out;
}

export const thumbnail: StageFn = async (ctx) => {
  const { file, tl } = timelineOf(ctx);
  const prof = profileOf(ctx);
  const b = await blender(ctx, "hero.py", {
    template: tl.template, timeline: file, render: shapeOf(ctx).render, hero_samples: prof.hero.samples,
    heroes: [
      { kind: "wide", res: prof.hero.wide, out: path.join(ctx.dir, "thumb_bg.jpg"), before: path.join(ctx.dir, "thumb_before.jpg") },
      { kind: "tall", res: prof.hero.tall, out: path.join(ctx.dir, "cover_bg.jpg"), before: path.join(ctx.dir, "cover_before.jpg") },
    ],
  }, [0, 0.7]);
  const subjectAt = Object.fromEntries((b.pictures ?? []).filter((p: { at?: number[] }) => p.at).map((p: { kind: string; at: number[] }) => [p.kind, p.at]));
  const asked = ctx.input.options?.thumb_design;
  const before = (b.pictures ?? []).filter((p: { before?: unknown }) => p.before).length === 2;
  const pick = pickDesign(ctx.job.id, recentDesigns(ctx), !!subjectAt.wide && !!subjectAt.tall, before);
  if (asked && (asked !== "split" || before)) pick.design = asked;
  writeJson(path.join(ctx.dir, "thumb_design.json"), pick);
  ctx.log(`design "${pick.design}" in ${pick.accent}`);
  await node(ctx, {
    mode: "stills", public_dir: ctx.dir, timeline: file, safe: ctx.env.settings().safe_zone,
    files: { thumb_bg: "thumb_bg.jpg", cover_bg: "cover_bg.jpg", ...(before ? { thumb_bg_before: "thumb_before.jpg", cover_bg_before: "cover_before.jpg" } : {}) },
    out: ctx.dir, ...pick, subject_at: subjectAt,
  }, [0.7, 1]);
  need(path.join(ctx.dir, "thumbnail.jpg"), "thumbnail.jpg");
  need(path.join(ctx.dir, "cover.jpg"), "cover.jpg");
  const checks = await thumbChecks(ctx, b, prof === PROFILES.smoke);
  checks.push(judgeWords(pick.design === "split" ? [] : tl.thumb ?? []));
  for (const c of checks) ctx.log(`${c.ok ? "PASS" : "WARN"}  ${c.name.padEnd(32)} ${c.detail}`);
  writeJson(path.join(ctx.dir, "thumb_checks.json"), checks);
  return { thumbnail: "thumbnail.jpg", cover: "cover.jpg", hero_t: tl.hero.t, samples: b.samples, pictures: b.pictures, checks, ...pick,
    manifest: manifestPart({ files: ["08-thumbnail/thumbnail.jpg", "08-thumbnail/cover.jpg"] }) };
};

// ---------------------------------------------------------------- 10. titles and tags (Phase 4)
const clockOf = (s: number) => {
  const t = Math.max(0, Math.floor(s));
  const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, sec = t % 60;
  return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(sec).padStart(2, "0")}`;
};
const titleWords = (s: string) => s.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());

/** YouTube chapter lines ("0:00 Intro") from the labelled beats; [] when there are too few to count. */
export function chapters(sentences: { start: number; label?: string | null }[]) {
  const out: { t: number; name: string }[] = [{ t: 0, name: sentences[0]?.label ? titleWords(sentences[0].label) : "Intro" }];
  for (const s of sentences.slice(1)) {
    if (!s.label) continue;
    if (s.start - out[out.length - 1]!.t < 10) continue;
    out.push({ t: s.start, name: titleWords(s.label) });
  }
  return out.length >= 3 ? out.map((c) => `${clockOf(c.t)} ${c.name}`) : [];
}

const titleCase = (s: string) => s.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());

/** 64-bit perceptual hash of a picture (ffmpeg shrinks it to 32x32 grey). */
async function pictureHash(ctx: StageContext, file: string) {
  const out = path.join(ctx.dir, "hash.gray");
  await ffmpeg(ctx, ["-y", "-loglevel", "error", "-i", file, "-vf", "scale=32:32:flags=area,format=gray", "-frames:v", "1", "-f", "rawvideo", out]);
  const h = phash(new Uint8Array(readFileSync(out)));
  rmSync(out, { force: true });
  return h;
}

/** The words a typed idea already has, in the same shape the model writes. */
function metadataFromIdea(idea: Idea, game: NonNullable<ReturnType<StageContext["env"]["game"]>>, format = "short_30"): VideoMetadata {
  const base = (game.hashtags_base ?? []).map((h) => (h.startsWith("#") ? h : `#${h}`));
  const long = FORMAT_TIMING[format as FormatName]?.landscape ?? false;
  const hashtags = [...new Set([...base, ...(long ? [] : ["#shorts"])])];
  const title = titleCase(idea.title.join(" ")).slice(0, 100);
  const about = idea.description || `${title}: a ${long ? "" : "short "}${game.name} story.`;
  const description = [about, game.cta ?? "", hashtags.join(" ")].filter(Boolean).join("\n\n");
  const tags = [...new Set([...idea.tags, ...base.map((h) => h.slice(1))])].slice(0, 15);
  return VideoMetadata.parse({
    youtube: { title, description, tags, pinned_comment: "" },
    instagram: { caption: [about, game.cta ?? ""].filter(Boolean).join("\n\n"), hashtags },
    facebook: { title, description },
    thumbnail_text: [idea.thumb.join(" ").slice(0, 30)],
  });
}

export const metadata: StageFn = async (ctx) => {
  const idea = Idea.parse(readJson(path.join(ctx.dirOf("script"), "idea.json")));
  const game = ctx.env.game(ctx.job.game_slug);
  if (!game) throw new BeeraError("bad_input", `The game "${ctx.job.game_slug}" has no valid profile.`);
  const store = ctx.env.creative;
  // titles of earlier finished videos and of other ideas (not this video's own idea)
  const earlier = store ? store.earlierVideos(ctx.job.game_slug, ctx.job.id) : [];
  const ownIdea = ctx.input.options?.from_idea ?? "";
  const used = [...new Set([...earlier.map((e) => e.title), ...(store ? store.past(ctx.job.game_slug).filter((p) => p.id !== ownIdea).map((p) => p.title) : [])])];
  const fromModel = ctx.input.idea === undefined && !!ctx.input.options?.from_idea;
  let meta: VideoMetadata, source: string, by: { prompt?: string; model?: string; tries?: number } = {};
  if (fromModel) {
    const { tl } = timelineOf(ctx);
    const narration = tl.words.map((w) => w.text).join(" ").trim() || idea.beats.map((b) => b.text).join(" ");
    const r = await metadataFromModel(ctx, { narration, title_card: idea.title.join(" "), game, used });
    meta = r.metadata; source = "language model"; by = { prompt: r.prompt, model: r.model, tries: r.tries };
  } else {
    meta = metadataFromIdea(idea, game, ctx.job.format); source = "typed idea";
  }

  // a long video gets YouTube chapters from its labelled beats (YouTube needs 0:00, 3 or more, 10 s apart)
  if (FORMAT_TIMING[ctx.job.format as FormatName]?.landscape) {
    const { tl } = timelineOf(ctx);
    const ch = chapters(tl.sentences);
    if (ch.length) meta.youtube.description = `${meta.youtube.description}\n\nChapters\n${ch.join("\n")}`.slice(0, 5000);
  }

  // checks before posting: these warn on the Approve screen, you decide
  const warnings: Warning[] = [];
  const t = closestTitle(meta.youtube.title, used);
  warnings.push({ id: "title", name: "Title unlike earlier ones", ok: t.score < GATE.title_similarity,
    detail: t.title ? `closest: "${t.title}" (${Math.round(t.score * 100)}% alike, limit ${Math.round(GATE.title_similarity * 100)}%)` : "no earlier titles" });
  const thumb = need(path.join(ctx.dirOf("thumbnail"), "thumbnail.jpg"), "thumbnail.jpg");
  const mine = await pictureHash(ctx, thumb);
  let near = { distance: 64, title: "" };
  for (const e of earlier) {
    const rep = path.join(e.folder, "final", "report.json");
    const pic = path.join(e.folder, "final", "thumbnail.jpg");
    let h: bigint | null = null;
    try {
      if (existsSync(rep)) { const v = readJson(rep).thumb_hash; if (typeof v === "string") h = BigInt(`0x${v}`); }
      if (h === null && existsSync(pic)) h = await pictureHash(ctx, pic);
    } catch { h = null; }
    if (h === null) continue;
    const d = hamming(mine, h);
    if (d < near.distance) near = { distance: d, title: e.title };
  }
  warnings.push({ id: "thumbnail", name: "Thumbnail unlike earlier ones", ok: near.distance >= GATE.thumb_distance,
    detail: near.title ? `closest: "${near.title}" (${near.distance} of 64 bits differ, needs ${GATE.thumb_distance})` : "no earlier thumbnails" });
  const tc = path.join(ctx.dirOf("thumbnail"), "thumb_checks.json");
  if (existsSync(tc)) warnings.push(...(readJson(tc) as Warning[]).filter((w) => w.id !== "thumb_size" && w.id !== "thumb_bytes"));
  for (const w of warnings) ctx.log(`${w.ok ? "PASS" : "WARN"}  ${w.name.padEnd(32)} ${w.detail}`);

  const hash = mine.toString(16).padStart(16, "0");
  writeJson(path.join(ctx.dir, "metadata.json"), { source, ...by, ...meta, warnings, thumb_hash: hash });
  return { source, title: meta.youtube.title, warnings: warnings.filter((w) => !w.ok).map((w) => w.id), thumb_hash: hash, ...by };
};

// ---------------------------------------------------------------- 11. package
export const pack: StageFn = async (ctx) => {
  const { tl } = timelineOf(ctx);
  const idea = Idea.parse(readJson(path.join(ctx.dirOf("script"), "idea.json")));
  const game = ctx.env.game(ctx.job.game_slug);
  const src = need(path.join(ctx.dirOf("edit"), "edit.mp4"), "edit.mp4");
  const qcOut = ctx.outputs.qc as { passed?: boolean } | undefined;
  const qcReport = readJson(need(path.join(ctx.dirOf("qc"), "qc_report.json"), "qc_report.json"));
  if (!qcOut?.passed || !qcReport.passed) throw new BeeraError("qc_failed", "The quality checks have not passed, so nothing is packaged.", { retryable: false });

  const licences = Object.values(ctx.outputs).flatMap((o: any) => o?.manifest?.licences ?? []);
  const final = path.join(ctx.job.folder, "final");
  mkdirSync(final, { recursive: true });
  const name = slugify(idea.title.join(" ")) || "video";
  const out = path.join(final, `${name}.mp4`);
  place(src, out);
  writeFileSync(path.join(final, `${name}.srt`), toSrt(tl.words));
  place(path.join(ctx.dirOf("thumbnail"), "thumbnail.jpg"), path.join(final, "thumbnail.jpg"));
  place(path.join(ctx.dirOf("thumbnail"), "cover.jpg"), path.join(final, "cover.jpg"));
  const words = readJson(need(path.join(ctx.dirOf("metadata"), "metadata.json"), "metadata.json"));
  const m = VideoMetadata.parse(words);
  const metadata = {
    source: words.source, prompt: words.prompt ?? null, model: words.model ?? null,
    title: m.youtube.title, description: m.youtube.description, tags: m.youtube.tags, hashtags: m.instagram.hashtags,
    platforms: { youtube: m.youtube, instagram: m.instagram, facebook: m.facebook }, thumbnail_text: m.thumbnail_text,
    made_for_kids: game?.audience?.made_for_kids ?? null, language: game?.languages?.[0] ?? "en",
    files: { video: `${name}.mp4`, captions: `${name}.srt`, thumbnail: "thumbnail.jpg", cover: "cover.jpg" },
  };
  writeJson(path.join(final, "metadata.json"), metadata);
  writeJson(path.join(final, "licences.json"), licences);
  const report = {
    ...qcReport, file: path.basename(out), megabytes: Number((statSync(out).size / 1048576).toFixed(2)),
    profile: ctx.input.options?.profile ?? "test", rework: ctx.job.rework,
    warnings: words.warnings ?? [], thumb_hash: words.thumb_hash ?? null, title: m.youtube.title,
  };
  writeJson(path.join(final, "report.json"), report);
  ctx.log(`final video: final/${name}.mp4 (${report.megabytes} MB), checks passed after ${ctx.job.rework.rounds} re-run(s)`);
  return { video: `final/${name}.mp4`, report: "final/report.json", passed: true, megabytes: report.megabytes,
    manifest: manifestPart({ files: [`final/${name}.mp4`, `final/${name}.srt`, "final/thumbnail.jpg", "final/cover.jpg", "final/metadata.json", "final/report.json", "final/licences.json"] }) };
};
export const VIDEO_STAGES: Record<string, StageFn> = { script, voice, sound, scene, render, look, edit, qc, thumbnail, metadata, package: pack };
