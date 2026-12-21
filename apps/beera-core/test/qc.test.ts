// Phase 3: the quality checks, the send-back to the stage at fault, and the approval queue.
import { afterAll, beforeEach, afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import type { StageDef } from "@beera/shared";
import { MAX_REWORK } from "@beera/shared";
import { LIMITS, blameSpans, judge, parseBlacks, parseFreezes, parseLoudness, parseSilences } from "../src/stages/video/qc.ts";
import { testQueue, tempHome } from "./helpers.ts";
import { detect } from "../src/tools.ts";
import { Settings } from "@beera/shared";

// ---------------------------------------------------------------- the rules, from numbers
const good = {
  probe: {
    streams: [
      { codec_type: "video", codec_name: "h264", width: 1080, height: 1920, r_frame_rate: "30/1", pix_fmt: "yuv420p", color_transfer: "bt709", color_range: "tv", bit_rate: "9000000" },
      { codec_type: "audio", codec_name: "aac", bit_rate: "192000" },
    ],
    format: { duration: "30.1" },
  },
  want: { w: 1080, h: 1920, fps: 30, seconds: 30.1, min: 25, max: 35 },
  loud: { lufs: -14.2, true_peak: -1.6 },
  freezes: [], blacks: [], silences: [],
  blame: { freeze: "edit", black: "edit", silence: "edit", mix: "edit" },
  mix: { ratio: 0.97, problems: [] }, zone: [], zoneOk: "clear", licences: { total: 29, unknown: [] },
};

describe("quality check rules", () => {
  it("a good video passes every check", () => {
    const c = judge(good);
    expect(c.filter((x) => !x.ok).map((x) => x.name)).toEqual([]);
    expect(c.length).toBe(13);
  });

  it("catches wrong loudness, a freeze, silence, black and a quiet narration, each with the stage at fault", () => {
    const c = judge({
      ...good, loud: { lufs: -26, true_peak: -12 },
      freezes: [{ start: 10, end: 11.6 }], blacks: [{ start: 18, end: 19 }], silences: [{ start: 9, end: 10.5 }],
      blame: { freeze: "render", black: "edit", silence: "sound", mix: "edit" }, mix: { ratio: 0.6, problems: [] },
    });
    const bad = Object.fromEntries(c.filter((x) => !x.ok).map((x) => [x.id, x.blame]));
    expect(bad).toEqual({ loudness: "edit", freeze: "render", black: "edit", silence: "sound", mix: "edit" });
  });

  it("allows the planned fade at the very end, and short freezes", () => {
    const c = judge({ ...good, silences: [{ start: 29.4, end: 30.1 }], freezes: [{ start: 3, end: 3.4 }] });
    expect(c.find((x) => x.id === "silence")!.ok).toBe(true);
    expect(c.find((x) => x.id === "freeze")!.ok).toBe(true);
  });

  it("refuses HDR, the wrong size, too high a bitrate and an unknown licence (that one needs you, not a re-run)", () => {
    const p = structuredClone(good.probe);
    p.streams[0]!.color_transfer = "smpte2084";
    p.streams[0]!.width = 720;
    p.streams[0]!.bit_rate = "60000000";
    const c = judge({ ...good, probe: p, licences: { total: 3, unknown: ["mystery.wav"] } });
    const bad = c.filter((x) => !x.ok);
    expect(bad.map((x) => x.id).sort()).toEqual(["bitrate", "codec", "licences", "size"]);
    expect(bad.find((x) => x.id === "licences")!.blame).toBeNull();
  });

  it("refuses full-range colour (yuvj420p), which phones show too dark or washed out", () => {
    const p = structuredClone(good.probe);
    p.streams[0]!.pix_fmt = "yuvj420p";
    p.streams[0]!.color_range = "pc";
    const c = judge({ ...good, probe: p }).find((x) => x.id === "codec")!;
    expect(c.ok).toBe(false);
    expect(c.detail).toMatch(/full range/);
  });

  it("blames the earliest stage whose own file shows the fault", () => {
    const found = [{ start: 10, end: 11.5 }];
    expect(blameSpans(found, [{ stage: "render", spans: [{ start: 10.1, end: 11.4 }] }, { stage: "look", spans: [{ start: 10, end: 11.5 }] }], "edit")).toBe("render");
    expect(blameSpans(found, [{ stage: "render", spans: [] }, { stage: "look", spans: [{ start: 10, end: 11.5 }] }], "edit")).toBe("look");
    expect(blameSpans(found, [{ stage: "render", spans: [{ start: 20, end: 21 }] }], "edit")).toBe("edit");
  });
});

// ---------------------------------------------------------------- a broken clip made by ffmpeg
const home = tempHome();
afterAll(() => home.cleanup());
const ffmpeg = (await detect("ffmpeg", { home: home.dir, settings: Settings.parse({}) })).path;

describe.skipIf(!ffmpeg)("ffmpeg finds the faults in a deliberately broken clip", () => {
  const clip = path.join(home.dir, "broken.mp4");
  const run = (args: string[]) => spawnSync(ffmpeg!, ["-hide_banner", ...args], { encoding: "utf8" });

  it("makes a 6 s clip with silence at 1-2.5 s, a freeze at 3-4.5 s, black at 5-5.6 s and quiet sound", () => {
    mkdirSync(home.dir, { recursive: true });
    const r = run(["-y", "-loglevel", "error",
      "-f", "lavfi", "-i", "testsrc2=size=270x480:rate=30:duration=6", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=6",
      "-filter_complex", "[0:v]split[a][b];[a][b]freezeframes=first=90:last=135:replace=90,drawbox=color=black:t=fill:enable='between(t,5,5.6)'[v];[1:a]volume=-30dB,volume=0:enable='between(t,1,2.5)'[s]",
      "-map", "[v]", "-map", "[s]", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", clip]);
    expect(r.status, r.stderr).toBe(0);
    expect(existsSync(clip)).toBe(true);
  });

  it("the detectors and their parsers find each fault at the right time", () => {
    const det = run(["-nostats", "-i", clip,
      "-vf", `freezedetect=n=-60dB:d=${LIMITS.freeze_s},blackdetect=d=${LIMITS.black_s}:pix_th=0.06`,
      "-af", `silencedetect=n=${LIMITS.silence_db}dB:d=${LIMITS.silence_s}`, "-f", "null", "-"]).stderr;
    const fr = parseFreezes(det, 6);
    const bl = parseBlacks(det);
    const si = parseSilences(det, 6);
    expect(fr.some((f) => Math.abs(f.start - 3) < 0.15 && f.end - f.start > 1.2)).toBe(true);
    expect(bl.some((b) => Math.abs(b.start - 5) < 0.1)).toBe(true);
    expect(si.some((s) => Math.abs(s.start - 1) < 0.1 && Math.abs(s.end - 2.5) < 0.1)).toBe(true);
    const loud = parseLoudness(run(["-nostats", "-i", clip, "-vn", "-af", "loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json", "-f", "null", "-"]).stderr);
    expect(loud.lufs).toBeLessThan(-30);
  });
});

// ---------------------------------------------------------------- send-back and approval in the queue
const VIDEO: StageDef[] = ["voice", "sound", "render", "edit", "qc", "package"].map((name) => ({ name, title: name, pool: "cpu", weight: 1, max_attempts: 2 }));
const qcErr = { kind: "qc_failed" as const, message: "Loudness failed", hint: "h", retryable: true };

describe("the checks send a job back to the stage at fault", () => {
  let q: ReturnType<typeof testQueue>;
  beforeEach(() => { q = testQueue(1000); });
  afterEach(() => q.close());
  const make = () => q.queue.create({ game: "g", kind: "video", format: "short_30", title: "t" }, (id) => path.join(q.home.dir, id), VIDEO);
  const runUntil = (name: string) => {
    for (;;) {
      const c = q.queue.claim("cpu", "w")!;
      if (c.stage.name === name) return c;
      q.queue.complete(c.stage.id, "w", { ok: true });
    }
  };

  it("re-runs the edit and everything after it, keeps what came before, and counts the rounds", () => {
    const j = make();
    const c = runUntil("qc");
    expect(q.queue.sendBack(c.stage.id, "w", "edit", ["loudness"], qcErr)).toBe("rework");
    const after = q.queue.job(j.id)!;
    expect(after.stages.map((s) => s.status)).toEqual(["done", "done", "done", "queued", "waiting", "waiting"]);
    expect(after.stages.find((s) => s.name === "edit")!.note).toMatch(/re-run 1: the checks found the wrong loudness/);
    expect(after.rework).toMatchObject({ rounds: 1, history: [{ round: 1, target: "edit", checks: ["loudness"] }] });
    expect(q.queue.outputs(j.id).edit).toBeUndefined();
    expect(q.queue.outputs(j.id).render).toEqual({ ok: true });
  });

  it(`gives up after ${MAX_REWORK} rounds: the job fails and waits for you`, () => {
    const j = make();
    for (let i = 0; i < MAX_REWORK; i++) {
      const c = runUntil("qc");
      expect(q.queue.sendBack(c.stage.id, "w", "edit", ["silence"], qcErr)).toBe("rework");
    }
    const c = runUntil("qc");
    expect(q.queue.sendBack(c.stage.id, "w", "edit", ["silence"], qcErr)).toBe("failed");
    const after = q.queue.job(j.id)!;
    expect(after.status).toBe("failed");
    expect(after.error!.hint).toMatch(/still fail after 2 re-runs/);
    // you re-run it: the count starts again
    expect(q.queue.retryFrom(j.id, after.stages.find((s) => s.name === "edit")!.idx)).toBe(true);
    expect(q.queue.job(j.id)!.rework.rounds).toBe(0);
  });

  it("refuses a stage that is not earlier in the job", () => {
    const j = make();
    const c = runUntil("qc");
    expect(q.queue.sendBack(c.stage.id, "w", "package", ["x"], qcErr)).toBe("failed");
    expect(q.queue.job(j.id)!.status).toBe("failed");
  });

  it("a finished video waits for your approval; you approve or reject it with notes", () => {
    const j = make();
    const c = runUntil("package");
    q.queue.complete(c.stage.id, "w", {});
    expect(q.queue.job(j.id)!.review.status).toBe("pending");
    expect(q.queue.reviews({ status: "pending" }).map((x) => x.id)).toEqual([j.id]);
    const r = q.queue.review(j.id, "rejected", "The hook is too slow; show Gary in the first second.");
    expect(r.review).toMatchObject({ status: "rejected", notes: "The hook is too slow; show Gary in the first second." });
    expect(q.queue.reviews({ status: "pending" })).toEqual([]);
    expect(() => q.queue.review(make().id, "approved", "")).toThrow(/finished video/);
  });
});
