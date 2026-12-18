// Stage 9 (Phase 3): the quality checks. Every check must pass before the video is packaged.
// When one fails, the check names the stage that made the fault; that stage runs again (at most
// twice per job) and the checks run again. If they still fail, the job stops and waits for you.
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { FORMAT_TIMING, type QcCheck } from "@beera/shared";
import { BeeraError } from "../../errors.ts";
import type { StageFn } from "../../runner.ts";
import { runTool } from "./proc.ts";
import { safeZoneProblems } from "./timeline.ts";
import { TARGET_LUFS, ffmpeg, manifestPart, need, profileOf, python, readJson, timelineOf, writeJson } from "./common.ts";

export type Span = { start: number; end: number };

// limits from BUILD_SPEC.md section 7, stage 9
export const LIMITS = {
  freeze_s: 0.5,          // no frozen picture longer than this
  black_s: 0.3,
  silence_s: 0.7,         // no unplanned silence longer than this
  silence_db: -50,
  lufs: TARGET_LUFS, lufs_tol: 1.0,
  true_peak: -1.0,
  mix_match: 0.85,        // share of the script's words heard in the final mix (music lowers it a little)
  max_video_kbps: 25_000, // within every platform's upload limits for 1080p30 SDR
  min_audio_kbps: 96,
  end_fade_s: 1.0,        // the music fades out at the very end; silence there is planned
};

// ---------------------------------------------------------------- reading ffmpeg's answers
export function parseFreezes(text: string, total: number): Span[] {
  const starts = [...text.matchAll(/freeze_start: ([\d.]+)/g)].map((m) => Number(m[1]));
  const ends = [...text.matchAll(/freeze_end: ([\d.]+)/g)].map((m) => Number(m[1]));
  return starts.map((s, i) => ({ start: s, end: ends[i] ?? total }));
}

export function parseBlacks(text: string): Span[] {
  return [...text.matchAll(/black_start:([\d.]+) black_end:([\d.]+)/g)].map((m) => ({ start: Number(m[1]), end: Number(m[2]) }));
}

export function parseSilences(text: string, total: number): Span[] {
  const starts = [...text.matchAll(/silence_start: (-?[\d.]+)/g)].map((m) => Math.max(0, Number(m[1])));
  const ends = [...text.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1]));
  return starts.map((s, i) => ({ start: s, end: ends[i] ?? total }));
}

export function parseLoudness(text: string) {
  const m = text.match(/\{[^{}]*"input_i"[^{}]*\}/g);
  if (!m) throw new BeeraError("tool_failed", "Could not read the loudness measurement from ffmpeg.");
  const j = JSON.parse(m[m.length - 1]!);
  return { lufs: Number(j.input_i), true_peak: Number(j.input_tp), lra: Number(j.input_lra), thresh: Number(j.input_thresh), offset: Number(j.target_offset) };
}

const overlaps = (a: Span, b: Span, slack = 0.25) => a.start < b.end + slack && b.start < a.end + slack;
const fmt = (s: Span[]) => s.map((x) => `${(x.end - x.start).toFixed(2)}s at ${x.start.toFixed(2)}s`).join(", ");

/**
 * Which stage made a fault seen in the final video: the earliest stage whose own output already
 * shows it (render, then look), else the edit.
 */
export function blameSpans(found: Span[], upstream: { stage: string; spans: Span[] }[], fallback: string): string {
  for (const u of upstream) if (found.some((f) => u.spans.some((s) => overlaps(f, s)))) return u.stage;
  return fallback;
}

type Probe = {
  streams: { codec_type: string; codec_name: string; width?: number; height?: number; r_frame_rate?: string; pix_fmt?: string;
    color_transfer?: string; color_range?: string; bit_rate?: string; duration?: string }[];
  format: { duration?: string; bit_rate?: string };
};

const rate = (r?: string) => {
  const [a, b] = (r ?? "0/1").split("/").map(Number);
  return b ? a! / b : 0;
};

/** The checks themselves, from measurements; kept apart from the tools so tests can feed it numbers. */
export function judge(m: {
  probe: Probe; want: { w: number; h: number; fps: number; seconds: number; min: number; max: number };
  loud: { lufs: number; true_peak: number }; freezes: Span[]; blacks: Span[]; silences: Span[];
  blame: { freeze: string; black: string; silence: string; mix: string };
  mix: { ratio: number; problems: unknown[] } | null; zone: string[]; zoneOk: string; licences: { total: number; unknown: string[] };
}): QcCheck[] {
  const v = m.probe.streams.find((s) => s.codec_type === "video");
  const a = m.probe.streams.find((s) => s.codec_type === "audio");
  const seconds = Number(m.probe.format.duration ?? v?.duration ?? 0);
  const fps = rate(v?.r_frame_rate);
  const vk = Math.round(Number(v?.bit_rate ?? 0) / 1000);
  const ak = Math.round(Number(a?.bit_rate ?? 0) / 1000);
  const hdr = /smpte2084|arib-std-b67/.test(v?.color_transfer ?? "");
  const fullRange = v?.color_range === "pc" || /^yuvj/.test(v?.pix_fmt ?? "");
  const unplannedSilence = m.silences.filter((s) => s.end - s.start > LIMITS.silence_s && s.start < m.want.seconds - LIMITS.end_fade_s);
  const longFreezes = m.freezes.filter((f) => f.end - f.start > LIMITS.freeze_s);
  return [
    { id: "mix", name: "Narration heard in the final mix", blame: m.blame.mix,
      ok: !!m.mix && m.mix.ratio >= LIMITS.mix_match,
      detail: m.mix ? `${(m.mix.ratio * 100).toFixed(1)}% of words heard (needs ${LIMITS.mix_match * 100}%)` : "not measured" },
    { id: "length", name: "Length", blame: "edit",
      ok: Math.abs(seconds - m.want.seconds) <= 0.15 && seconds >= m.want.min - 0.15 && seconds <= m.want.max + 0.15,
      detail: `${seconds.toFixed(2)}s (target ${m.want.seconds}s, allowed ${m.want.min}-${m.want.max}s)` },
    { id: "size", name: "Frame size", blame: "edit", ok: v?.width === m.want.w && v?.height === m.want.h,
      detail: v ? `${v.width}x${v.height} (want ${m.want.w}x${m.want.h})` : "no video stream" },
    { id: "fps", name: "Frame rate", blame: "edit", ok: Math.abs(fps - m.want.fps) < 0.01, detail: `${fps.toFixed(2)} fps (want ${m.want.fps})` },
    { id: "codec", name: "Codecs and colour", blame: "edit",
      ok: v?.codec_name === "h264" && a?.codec_name === "aac" && v?.pix_fmt === "yuv420p" && !hdr && !fullRange,
      detail: `${v?.codec_name ?? "?"} ${v?.pix_fmt ?? "?"} + ${a?.codec_name ?? "no audio"}, ${hdr ? "HDR (not allowed)" : "SDR"}, ${fullRange ? "full range (needs TV range)" : `${v?.color_range ?? "unknown"} range`}` },
    { id: "bitrate", name: "Bitrate", blame: "edit", ok: vk > 0 && vk <= LIMITS.max_video_kbps && ak >= LIMITS.min_audio_kbps,
      detail: `video ${vk} kbps (max ${LIMITS.max_video_kbps}), audio ${ak} kbps (min ${LIMITS.min_audio_kbps})` },
    { id: "loudness", name: "Loudness", blame: "edit", ok: Math.abs(m.loud.lufs - LIMITS.lufs) <= LIMITS.lufs_tol,
      detail: `${m.loud.lufs.toFixed(1)} LUFS (target ${LIMITS.lufs} ±${LIMITS.lufs_tol})` },
    { id: "peak", name: "True peak", blame: "edit", ok: m.loud.true_peak <= LIMITS.true_peak,
      detail: `${m.loud.true_peak.toFixed(1)} dBTP (max ${LIMITS.true_peak})` },
    { id: "freeze", name: "No frozen picture", blame: m.blame.freeze, ok: longFreezes.length === 0,
      detail: longFreezes.length ? fmt(longFreezes) : "none found" },
    { id: "black", name: "No black gap", blame: m.blame.black, ok: m.blacks.length === 0, detail: m.blacks.length ? fmt(m.blacks) : "none found" },
    { id: "silence", name: "No unplanned silence", blame: m.blame.silence, ok: unplannedSilence.length === 0,
      detail: unplannedSilence.length ? fmt(unplannedSilence) : `none longer than ${LIMITS.silence_s}s` },
    { id: "zone", name: "Text inside the safe zone", blame: "edit", ok: m.zone.length === 0, detail: m.zone.length ? m.zone.join("; ") : m.zoneOk },
    { id: "licences", name: "Every asset has a licence", blame: null, ok: m.licences.unknown.length === 0,
      detail: m.licences.unknown.length ? `unknown: ${m.licences.unknown.join(", ")}` : `${m.licences.total} assets recorded` },
  ];
}

// the order stages run in; the earliest stage at fault is re-run first (its re-run redoes the later ones)
const ORDER = ["voice", "sound", "scene", "render", "look", "edit"];

export const qc: StageFn = async (ctx) => {
  const { tl } = timelineOf(ctx);
  const prof = profileOf(ctx);
  const ft = FORMAT_TIMING[ctx.job.format as keyof typeof FORMAT_TIMING]!;
  const video = need(path.join(ctx.dirOf("edit"), "edit.mp4"), "the edited video");
  const layout = readJson(need(path.join(ctx.dirOf("edit"), "layout.json"), "layout.json"));
  const ffprobe = await ctx.env.tool("ffprobe");

  ctx.progress(0.03, "reading the file");
  const probe = JSON.parse((await runTool(ctx, ffprobe, ["-v", "error", "-show_streams", "-show_format", "-of", "json", video],
    { capture: true, quiet: /./, label: "ffprobe" })).out) as Probe;
  const total = Number(probe.format.duration ?? tl.durationSeconds);

  ctx.progress(0.1, "measuring loudness");
  const loud = parseLoudness((await ffmpeg(ctx, ["-nostats", "-i", video, "-vn", "-af", `loudnorm=I=${TARGET_LUFS}:TP=-1.5:LRA=11:print_format=json`, "-f", "null", "-"], { capture: true })).out);

  ctx.progress(0.25, "looking for frozen pictures, black gaps and silence");
  const det = (await ffmpeg(ctx, ["-nostats", "-i", video,
    "-vf", `freezedetect=n=-60dB:d=${LIMITS.freeze_s},blackdetect=d=${LIMITS.black_s}:pix_th=0.06`,
    "-af", `silencedetect=n=${LIMITS.silence_db}dB:d=${LIMITS.silence_s}`, "-f", "null", "-"], { capture: true })).out;
  const freezes = parseFreezes(det, total).filter((f) => f.end - f.start > LIMITS.freeze_s);
  const blacks = parseBlacks(det);
  const silences = parseSilences(det, total);

  // where did a fault come from? look at the earlier stages' own files at the same moments
  const upstreamVideo = async (stage: string, file: string) => {
    const f = path.join(ctx.dirOf(stage), file);
    if (!existsSync(f)) return { stage, freezes: [] as Span[], blacks: [] as Span[] };
    const t = (await ffmpeg(ctx, ["-nostats", "-i", f, "-an", "-vf", `freezedetect=n=-60dB:d=${LIMITS.freeze_s},blackdetect=d=${LIMITS.black_s}:pix_th=0.06`, "-f", "null", "-"], { capture: true })).out;
    return { stage, freezes: parseFreezes(t, total), blacks: parseBlacks(t) };
  };
  const up = freezes.length || blacks.length ? [await upstreamVideo("render", "scene.mp4"), await upstreamVideo("look", "look.mp4")] : [];
  let musicSilence: Span[] = [];
  if (silences.length) {
    const m = path.join(ctx.dirOf("sound"), "music.wav");
    if (existsSync(m)) musicSilence = parseSilences((await ffmpeg(ctx, ["-nostats", "-i", m, "-af", `silencedetect=n=${LIMITS.silence_db}dB:d=${LIMITS.silence_s}`, "-f", "null", "-"], { capture: true })).out, total);
  }

  ctx.progress(0.45, "listening to the final mix");
  const voiceJson = readJson(need(path.join(ctx.dirOf("voice"), "voice.json"), "voice.json"));
  const wav = path.join(ctx.dir, "mix.wav");
  await ffmpeg(ctx, ["-y", "-loglevel", "error", "-i", video, "-vn", "-ac", "1", "-ar", "24000", wav]);
  let mix: { ratio: number; problems: unknown[] } | null = null;
  try {
    const r = await python(ctx, "qc_listen.py", {
      audio: wav, sentences: voiceJson.sentences, hint: ctx.outputs.script ? (ctx.outputs.script as any).whisper_hint : "", model: "small.en",
    }, [0.45, 0.92]);
    mix = { ratio: r.match, problems: r.problems };
  } catch (e) {
    ctx.log(`could not listen to the final mix: ${(e as Error).message}`);
    if (e instanceof BeeraError && e.kind === "tool_missing") throw e;
    // the listener broke, not the video: retry this stage instead of re-running the edit for nothing
    throw new BeeraError("tool_failed", `The listener could not check the final mix: ${(e as Error).message}`,
      { hint: "This is a fault in the listening tool, not in the video. Retry the quality checks." });
  }

  const licences = Object.values(ctx.outputs).flatMap((o: any) => o?.manifest?.licences ?? []);
  const unknown = licences.filter((l: any) => !l.licence || /unknown/i.test(l.licence) || !l.source).map((l: any) => String(l.asset));
  const zone = safeZoneProblems(layout.layout, layout.boxes);
  const checks = judge({
    probe, loud, freezes, blacks, silences, mix, zone,
    want: { w: Math.round(1080 * prof.editScale), h: Math.round(1920 * prof.editScale), fps: tl.fps, seconds: tl.durationSeconds, min: ft.min, max: ft.max },
    blame: {
      freeze: blameSpans(freezes, up.map((u) => ({ stage: u.stage, spans: u.freezes })), "edit"),
      black: blameSpans(blacks, up.map((u) => ({ stage: u.stage, spans: u.blacks })), "edit"),
      silence: blameSpans(silences, [{ stage: "sound", spans: musicSilence }], "edit"),
      mix: Number(voiceJson.check?.matchRatio ?? 0) >= 0.9 ? "edit" : "voice",
    },
    zoneOk: `clear of the bottom ${Math.round(layout.layout.safe.bottom * 100)}% and right ${Math.round(layout.layout.safe.right * 100)}%`,
    licences: { total: licences.length, unknown },
  });

  const failed = checks.filter((c) => !c.ok);
  const target = ORDER.find((s) => failed.some((c) => c.blame === s)) ?? null;
  const report = {
    at: new Date().toISOString(), passed: failed.length === 0, round: ctx.job.rework.rounds, checks,
    measurements: { loudness: loud, freezes, blacks, silences, mix, duration: total },
    sent_back_to: failed.length ? target : null,
  };
  const summary = [
    `Quality checks for ${ctx.job.title} (${ctx.job.id})`, "",
    ...checks.map((c) => `${c.ok ? "PASS" : "FAIL"}  ${c.name.padEnd(34)} ${c.detail}${c.ok ? "" : c.blame ? `  -> made by ${c.blame}` : "  -> needs you"}`),
    "", failed.length ? (target ? `Sent back to the ${target} stage.` : "Needs you: no stage can fix this by running again.") : "Every check passed.",
  ].join("\n");
  writeJson(path.join(ctx.dir, "qc_report.json"), report);
  writeFileSync(path.join(ctx.dir, "qc_summary.txt"), summary + "\n");
  for (const c of checks) ctx.log(`${c.ok ? "PASS" : "FAIL"}  ${c.name.padEnd(34)} ${c.detail}`);

  if (failed.length) {
    const names = failed.map((c) => c.name);
    const msg = `${failed.length} check(s) failed: ${names.join(", ")}.`;
    if (target) {
      throw new BeeraError("qc_failed", `${msg} The ${target} stage made it, so it runs again.`, {
        sendBack: { target, checks: failed.filter((c) => c.blame).map((c) => c.id) },
      });
    }
    throw new BeeraError("qc_failed", msg, { retryable: false, hint: "Open the QC report. No stage can fix this by running again; fix the cause, then retry." });
  }
  ctx.progress(1, "every check passed");
  return { report: "qc_report.json", summary: "qc_summary.txt", passed: true, round: ctx.job.rework.rounds, mix: mix?.ratio ?? null,
    lufs: loud.lufs, manifest: manifestPart({ files: [`${path.basename(ctx.dir)}/qc_report.json`, `${path.basename(ctx.dir)}/qc_summary.txt`] }) };
};
