import { describe, expect, it } from "vitest";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { EXAMPLE_IDEA, GameProfile, type Job, type NewJob, type Stage } from "@beera/shared";
import { runTool } from "../src/stages/video/proc.ts";
import { brokenFrames, judgeThumb, judgeWords, parseSignalstats, pickDesign, pickVoice, script, THUMB_DESIGNS } from "../src/stages/video/index.ts";
import { VOICES } from "@beera/shared";
import type { StageContext } from "../src/runner.ts";
import { tempHome } from "./helpers.ts";

const minecraft = GameProfile.parse({ name: "Minecraft", slug: "minecraft", formats_enabled: ["short_30"] });

function fakeCtx(dir: string, input: Partial<NewJob> = {}, extra: Partial<StageContext> = {}): StageContext & { lines: string[]; marks: number[] } {
  mkdirSync(dir, { recursive: true });
  const lines: string[] = [];
  const marks: number[] = [];
  const job = { id: "j1", game_slug: "minecraft", kind: "video", format: "short_30", folder: path.dirname(dir), stages: [] } as unknown as Job;
  return {
    job, stage: { name: "script", idx: 0 } as Stage, input: { game: "minecraft", kind: "video", ...input } as NewJob,
    attempt: 1, dir, signal: new AbortController().signal,
    log: (l) => lines.push(l), progress: (f) => marks.push(f),
    env: { home: dir, repo: dir, settings: () => ({}) as never, tool: async () => "", versions: async () => ({}), game: (s) => (s === "minecraft" ? minecraft : null) },
    outputs: {}, dirOf: (n) => path.join(path.dirname(dir), n),
    lines, marks, ...extra,
  };
}

describe("script stage", () => {
  it("writes the idea and the shot list", async () => {
    const home = tempHome().dir;
    const ctx = fakeCtx(path.join(home, "01-script"), { idea: EXAMPLE_IDEA });
    const out = (await script(ctx)) as any;
    expect(out.words).toBeGreaterThan(50);
    expect(out.whisper_hint).toContain("Minecraft");
    expect(out.whisper_hint).toContain("Gary");
    expect(existsSync(path.join(ctx.dir, "shot_list.json"))).toBe(true);
  });

  it("refuses a zombie walking in full daylight (it would burn in the game)", async () => {
    const idea = structuredClone(EXAMPLE_IDEA) as any;
    idea.beats[2].shots[1].time = "day";
    const ctx = fakeCtx(path.join(tempHome().dir, "01-script"), { idea });
    await expect(script(ctx)).rejects.toMatchObject({ kind: "bad_input", message: expect.stringContaining("burn in daylight") });
  });

  it("refuses a script too long for the format, and says how much to cut", async () => {
    const idea = structuredClone(EXAMPLE_IDEA) as any;
    idea.beats.forEach((b: any) => (b.text = `${b.text} ${b.text} ${b.text}`.slice(0, 240)));
    const ctx = fakeCtx(path.join(tempHome().dir, "01-script"), { idea });
    await expect(script(ctx)).rejects.toMatchObject({ kind: "bad_input", message: expect.stringMatching(/Cut \d+/) });
  });

  it("refuses the Minecraft template for another game", async () => {
    const ctx = fakeCtx(path.join(tempHome().dir, "01-script"), { idea: EXAMPLE_IDEA, game: "other" });
    (ctx.job as any).game_slug = "other";
    ctx.env.game = () => GameProfile.parse({ name: "Road Runner", slug: "other" });
    await expect(script(ctx)).rejects.toMatchObject({ kind: "bad_input" });
  });
});

describe("starting a video job", () => {
  it("refuses a broken idea straight away and makes 11 stages for a good one", async () => {
    const { Core } = await import("../src/core.ts");
    const home = tempHome();
    const core = new Core(home.dir);
    try {
      const bad = structuredClone(EXAMPLE_IDEA) as any;
      bad.beats[2].shots[1].at = "banana";
      expect(() => core.createJob({ game: "minecraft", kind: "video", format: "short_30", idea: bad }))
        .toThrow(/"banana" is not in this beat's narration/);
      const job = core.createJob({ game: "minecraft", kind: "video", format: "short_30", idea: EXAMPLE_IDEA, options: { profile: "smoke" } as never });
      expect(job.stages.map((s) => s.name)).toEqual(["script", "voice", "sound", "scene", "render", "look", "edit", "qc", "thumbnail", "metadata", "package"]);
      expect(job.stages.find((s) => s.name === "render")!.pool).toBe("gpu");
      core.queue.cancel(job.id);
    } finally {
      core.db.$client.close();
      home.cleanup();
    }
  });
});

describe("running a tool", () => {
  const node = process.execPath;
  it("reads progress, the result and the log from the tool's output", async () => {
    const ctx = fakeCtx(path.join(tempHome().dir, "x"));
    const code = `console.log("hello"); console.log("@@PROGRESS 0.5 half"); console.log('@@RESULT {"n": 3}')`;
    const r = await runTool(ctx, node, ["-e", code], { span: [0.2, 0.4] });
    expect(r.result).toEqual({ n: 3 });
    expect(ctx.lines.some((l) => l === "hello")).toBe(true);
    expect(ctx.marks[0]).toBeCloseTo(0.3, 5);
  });

  it("turns @@ERROR into a clear error of that kind", async () => {
    const ctx = fakeCtx(path.join(tempHome().dir, "x"));
    await expect(runTool(ctx, node, ["-e", `console.log("@@ERROR qc_failed only 70% heard"); process.exit(2)`]))
      .rejects.toMatchObject({ kind: "qc_failed", message: "only 70% heard" });
  });

  it("reports a crash with the last lines it printed", async () => {
    const ctx = fakeCtx(path.join(tempHome().dir, "x"));
    await expect(runTool(ctx, node, ["-e", `console.log("something broke"); process.exit(3)`]))
      .rejects.toMatchObject({ kind: "tool_failed", message: expect.stringContaining("something broke") });
  });

  it("stops the tool when the stage is cancelled", async () => {
    const ac = new AbortController();
    const ctx = fakeCtx(path.join(tempHome().dir, "x"), {}, { signal: ac.signal });
    const t0 = Date.now();
    const p = runTool(ctx, node, ["-e", `console.log("@@PROGRESS 0.1"); setInterval(() => {}, 1000)`]);
    setTimeout(() => ac.abort("cancelled"), 500);
    await expect(p).rejects.toBe("cancelled");
    expect(Date.now() - t0).toBeLessThan(10_000);
  });
});

describe("render frames", () => {
  it("finds frames cut off by a crash", () => {
    const dir = path.join(tempHome().dir, "frames");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "f_0001.jpg"), Buffer.from([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]));
    writeFileSync(path.join(dir, "f_0002.jpg"), Buffer.from([0xff, 0xd8, 1, 2, 3]));
    writeFileSync(path.join(dir, "f_0003.jpg"), Buffer.alloc(0));
    expect(brokenFrames(dir).map((f) => path.basename(f)).sort()).toEqual(["f_0002.jpg", "f_0003.jpg"]);
  });
});

// the template's motion logic is plain Python; run its checks with the sidecar venv when it is there
const venv = path.resolve(import.meta.dirname, "../../../../climb-short/.venv/Scripts/python.exe");
const python = process.env.BEERA_PYTHON || (existsSync(venv) ? venv : "");
describe.skipIf(!python)("mc_world motion logic (Python)", () => {
  it("passes its own checks", () => {
    const test = path.resolve(import.meta.dirname, "../../../blender/templates/test_mc_world_logic.py");
    const out = execFileSync(python, [test], { encoding: "utf8" });
    expect(out).toContain("all mc_world logic checks passed");
  });
});

describe.skipIf(!python)("mc_play game rules (Python)", () => {
  it("keeps the game's rules on both sites", () => {
    const test = path.resolve(import.meta.dirname, "../../../blender/templates/test_mc_play_logic.py");
    const out = execFileSync(python, [test], { encoding: "utf8", timeout: 120_000 });
    expect(out).toContain("all mc_play logic checks passed");
  }, 130_000);
});

describe("mastering keeps sharp clicks under the true-peak limit", () => {
  const hasFfmpeg = (() => { try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); return true; } catch { return false; } })();
  it.skipIf(!hasFfmpeg)("dig and break clicks stay under -1 dBTP after AAC encoding", async () => {
    const { PEAK_GUARD } = await import("../src/stages/video/index.ts");
    const home = tempHome();
    const out = path.join(home.dir, "clicks.m4a");
    // a quiet tone with one-sample full-scale clicks every 0.1 s: the worst case for the AAC encoder
    const src = "aevalsrc='0.2*sin(2*PI*220*t)+if(lt(mod(n\\,4800)\\,2)\\,0.9*(1-2*mod(n\\,2))\\,0)':s=48000:d=4";
    const peakAfter = (af: string | null) => {
      execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", src, ...(af ? ["-af", af] : []), "-ar", "48000", "-c:a", "aac", "-b:a", "192k", out]);
      const r = spawnSync("ffmpeg", ["-nostats", "-i", out, "-af", "loudnorm=print_format=json", "-f", "null", "-"], { encoding: "utf8" });
      return Number(JSON.parse(r.stderr.match(/\{[^{}]*"input_tp"[^{}]*\}/)![0]).input_tp);
    };
    expect(peakAfter(null)).toBeGreaterThan(-1);       // without the guard the clicks go over the limit
    expect(peakAfter(PEAK_GUARD)).toBeLessThanOrEqual(-1.5);
    home.cleanup();
  });
});

describe("thumbnail checks", () => {
  // what ffmpeg's signalstats printed for the old dark thumbnail and the new one
  const old = parseSignalstats("lavfi.signalstats.YLOW=6\nlavfi.signalstats.YAVG=31.48\nlavfi.signalstats.YHIGH=51\nlavfi.signalstats.SATAVG=8.9");
  const now = parseSignalstats("lavfi.signalstats.YLOW=22\nlavfi.signalstats.YAVG=93.95\nlavfi.signalstats.YHIGH=205\nlavfi.signalstats.SATAVG=37.13");
  const big = { width: 1920, height: 1080, bytes: 241_243 };
  const failed = (w: { id: string; ok: boolean }[]) => w.filter((x) => !x.ok).map((x) => x.id);

  it("reads brightness, contrast and colour", () => {
    expect(now.bright).toBeCloseTo(0.368, 2);
    expect(now.contrast).toBeCloseTo(0.718, 2);
    expect(now.colour).toBeCloseTo(0.205, 2);
  });

  it("warns about a dark, flat picture and passes a bright, clear one", () => {
    expect(failed(judgeThumb({ ...big, ...old }, undefined))).toEqual(["thumb_bright", "thumb_contrast", "thumb_colour"]);
    expect(failed(judgeThumb({ ...big, ...now }, { in_frame: 1, clear: 1 }))).toEqual([]);
  });

  it("holds YouTube's limits and flags a hidden subject", () => {
    const w = judgeThumb({ width: 1280, height: 719, bytes: 3_000_000, ...now }, { in_frame: 1, clear: 0.5 });
    expect(failed(w)).toEqual(["thumb_size", "thumb_bytes", "thumb_subject"]);
    expect(failed(judgeThumb({ width: 640, height: 360, bytes: 50_000, ...now }, undefined, true))).toEqual([]);   // smoke pictures are small on purpose
  });
});

describe("thumbnail design", () => {
  it("is repeatable for one video and differs from the last videos", () => {
    expect(pickDesign("job-1", [], true)).toEqual(pickDesign("job-1", [], true));
    const recent = [{ design: "classic", accent: "yellow" }, { design: "sticker", accent: "red" }, { design: "giant", accent: "lime" }];
    for (let i = 0; i < 40; i++) {
      const p = pickDesign(`job-${i}`, recent, true);
      expect(["classic", "sticker", "giant"]).not.toContain(p.design);
      expect(["yellow", "red"]).not.toContain(p.accent);
    }
  });

  it("uses every design over many videos, and the ring only when it knows where the subject is", () => {
    const seen = new Set(Array.from({ length: 60 }, (_, i) => pickDesign(`v${i}`, [], true).design));
    expect([...seen].sort()).toEqual(THUMB_DESIGNS.filter((d) => d !== "split").sort());
    for (let i = 0; i < 40; i++) expect(pickDesign(`v${i}`, [], false).design).not.toBe("ring");
  });

  it("picks the split (before | after) when there is a before picture, but not three times running", () => {
    for (let i = 0; i < 20; i++) expect(pickDesign(`s${i}`, [], true, true).design).toBe("split");
    for (let i = 0; i < 20; i++) expect(pickDesign(`s${i}`, [{ design: "classic" }, { design: "split" }], true, true).design).not.toBe("split");
    for (let i = 0; i < 20; i++) expect(pickDesign(`s${i}`, [], true, false).design).not.toBe("split");
  });

  it("warns when a thumbnail carries too many words", () => {
    expect(judgeWords(["BUILT BEFORE", "DARK?"]).ok).toBe(true);
    expect(judgeWords(["ONE DAY ONE HOUSE", "BEFORE THE ZOMBIES"]).ok).toBe(false);
    expect(judgeWords([]).detail).toMatch(/^0 words/);
  });
});

describe("narrator voice", () => {
  const moodOf = (id: string) => VOICES.find((v) => v.id === id)!.moods as readonly string[];
  it("picks a voice that suits the mood, and the same one again for the same job", () => {
    for (let i = 0; i < 30; i++) {
      expect(moodOf(pickVoice(`j${i}`, "tense", []))).toContain("tense");
      expect(moodOf(pickVoice(`j${i}`, "warm", []))).toContain("warm");
      expect(pickVoice(`j${i}`, "warm", [])).toBe(pickVoice(`j${i}`, "warm", []));
    }
  });
  it("does not use the voices of the last two videos, and uses several over many videos", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const recent = ["am_fenrir", "bm_george"];
      const v = pickVoice(`k${i}`, "tense", recent);
      expect(recent).not.toContain(v);
      seen.add(pickVoice(`k${i}`, "warm", []));
    }
    expect(seen.size).toBeGreaterThanOrEqual(4);
  });
});

