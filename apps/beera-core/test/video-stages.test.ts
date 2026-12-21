import { describe, expect, it } from "vitest";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { EXAMPLE_IDEA, GameProfile, type Job, type NewJob, type Stage } from "@beera/shared";
import { runTool } from "../src/stages/video/proc.ts";
import { brokenFrames, script } from "../src/stages/video/index.ts";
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
