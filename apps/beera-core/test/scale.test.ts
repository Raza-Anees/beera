// Phase 8: the long format, the daily plan, the night window, the disk clean-up and the backup.
import { describe, expect, it } from "vitest";
import { copyFileSync, existsSync, linkSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { REPO } from "../src/config.ts";
import path from "node:path";
import { BEAT_LIMIT, EXAMPLE_IDEA, FORMAT_TIMING, GameProfile, Idea, frameSize, maxWords, minWords, type IdeaDraft, type Job } from "@beera/shared";
import { backupDb, backups, cleanable, deletable, inWindow, nextOpen, runCleanup, scanCleanup, wantedAhead, wantedToday } from "../src/planner.ts";
import { buildTimeline, safeZoneProblems } from "../src/stages/video/timeline.ts";
import { chapters } from "../src/stages/video/index.ts";
import { shotListProblems } from "../src/creative.ts";
import { openDb } from "../src/db.ts";
import { tempHome } from "./helpers.ts";
// @ts-expect-error plain JavaScript, shared with the Remotion project
import { layout, textBoxes } from "../../../remotion/src/layout.js";
import { noModel } from "./helpers.ts";

const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m);       // December 2026, local time

describe("the long format", () => {
  it("is wide, 5 to 10 minutes, with a floor of words and room for chapters", () => {
    expect(FORMAT_TIMING.long).toMatchObject({ min: 300, max: 600, landscape: true });
    expect(frameSize("long")).toEqual([1920, 1080]);
    expect(frameSize("short_60")).toEqual([1080, 1920]);
    expect(BEAT_LIMIT.long).toBeGreaterThan(BEAT_LIMIT.short_60);
    expect(minWords("long")).toBeGreaterThan(900);
    expect(maxWords("long", 50)).toBeGreaterThan(1800);
  });

  it("sends back a long script that is too short, and a short with too many beats", () => {
    const idea = Idea.parse(EXAMPLE_IDEA);
    expect(shotListProblems(idea, "long").join(" ")).toMatch(/needs at least \d+\. Add \d+ words/);
    expect(shotListProblems(idea, "short_30")).toEqual([]);
    const many = Idea.parse({ ...EXAMPLE_IDEA, beats: Array.from({ length: 20 }, (_, i) => ({ text: `Beat number ${i} goes here.` })) });
    expect(shotListProblems(many, "short_60").join(" ")).toMatch(/20 beats is too many: at most 16/);
  });

  it("lays a 6-minute timeline out to the last word, not to 10 minutes", () => {
    const beats = Array.from({ length: 40 }, (_, i) => ({ text: `Chapter line ${i} with a few more words in it.`, label: i % 8 === 0 ? `PART ${i / 8 + 1}` : undefined }));
    const idea = Idea.parse({ ...EXAMPLE_IDEA, beats, thumb_beat: 3 });
    const sentences = beats.map((b, i) => ({ i, text: b.text, start: 2 + i * 9, end: 2 + i * 9 + 8, label: b.label ?? null }));
    const words = sentences.map((s) => ({ text: "Chapter", start: s.start, end: s.start + 0.4, si: s.i }));
    const tl = buildTimeline(idea, "long", { sentences, words, check: { matchRatio: 1, problems: [] } });
    expect(tl.durationSeconds).toBeCloseTo(2 + 39 * 9 + 8 + 6, 1);                    // the last word + the tail
    expect(tl.shots.length).toBe(40);
    expect(chapters(tl.sentences)).toEqual(["0:00 Part 1", "1:14 Part 2", "2:26 Part 3", "3:38 Part 4", "4:50 Part 5"]);
    expect(chapters(tl.sentences.slice(0, 9))).toEqual([]);                               // fewer than 3: no chapters
  });

  it("keeps every piece of text inside the wide frame's safe zone", () => {
    const L = layout(1920, 1080);
    expect(L.wide).toBe(true);
    expect(safeZoneProblems(L, textBoxes(L))).toEqual([]);
    const tall = layout(1080, 1920);
    expect(tall.wide).toBeUndefined();
    expect(safeZoneProblems(tall, textBoxes(tall))).toEqual([]);
  });
});

describe("the night window", () => {
  it("knows when the GPU may take planned jobs, across midnight too", () => {
    expect(inWindow(at(21, 0, 30), "01:00", "09:00")).toBe(false);
    expect(inWindow(at(21, 1), "01:00", "09:00")).toBe(true);
    expect(inWindow(at(21, 9), "01:00", "09:00")).toBe(false);
    expect(inWindow(at(21, 23), "22:00", "06:00")).toBe(true);
    expect(inWindow(at(21, 5, 59), "22:00", "06:00")).toBe(true);
    expect(inWindow(at(21, 12), "22:00", "06:00")).toBe(false);
    expect(nextOpen(at(21, 14), "01:00", "09:00")).toEqual(at(22, 1));
    expect(nextOpen(at(21, 0, 20), "01:00", "09:00")).toEqual(at(21, 1));
  });

  it("lets the GPU pool skip night jobs in the daytime, but not other pools or your own jobs", async () => {
    const { Core } = await import("../src/core.ts");
    const home = tempHome();
    const core = new Core(home.dir);
    noModel(core);
    try {
      const mine = core.createJob({ game: "minecraft", kind: "dummy", title: "mine" });
      const night = core.createJob({ game: "minecraft", kind: "dummy", title: "night", options: { night: true } as never });
      expect(night.night).toBe(true);
      const ids = (dayOnly: boolean) => {
        const q = core.db.$client;
        q.prepare("UPDATE job_stages SET pool = 'gpu' WHERE idx = 0").run();
        const c = core.queue.claim("gpu", "test", dayOnly);
        if (c) q.prepare("UPDATE job_stages SET status = 'queued', lease_owner = NULL WHERE id = ?").run(c.stage.id);
        return c?.job.id;
      };
      core.queue.cancel(mine.id);
      expect(ids(true)).toBeUndefined();                     // daytime: the night job waits
      expect(ids(false)).toBe(night.id);                     // night: it runs
      expect(core.queue.runNow(night.id)!.night).toBe(false);
      expect(ids(true)).toBe(night.id);                      // "Render now"
      core.settings();
      expect(core.planner.nightNow(at(21, 3))).toBe(true);
      expect(core.planner.nightNow(at(21, 15))).toBe(false);
    } finally {
      core.db.$client.close();
      home.cleanup();
    }
  });
});

describe("the daily plan", () => {
  const game = GameProfile.parse({ name: "G", slug: "gg", genre: "sandbox", formats_enabled: ["short_60", "long"], schedule: [
    { platform: "youtube", format: "long", per: "day", count: 1, daily_cap: 1 },
    { platform: "youtube", format: "short_60", per: "day", count: 2, daily_cap: 2 },
    { platform: "instagram", format: "short_60", per: "day", count: 2, daily_cap: 2 },   // the same shorts go there too
    { platform: "facebook", format: "short_30", per: "week", count: 3 },                // short_30 is not enabled
  ] });

  it("counts each format once across platforms, and spreads weekly rules over the week", () => {
    expect(wantedToday(game, at(21, 12))).toEqual({ long: 1, short_60: 2 });
    const weekly = GameProfile.parse({ name: "W", slug: "ww", genre: "sandbox", formats_enabled: ["short_30"],
      schedule: [{ platform: "youtube", format: "short_30", per: "week", count: 3, daily_cap: 1 }] });
    const week = [21, 22, 23, 24, 25, 26, 27].map((d) => wantedToday(weekly, at(d, 12)).short_30 ?? 0);    // Monday 21st
    expect(week.reduce((a, b) => a + b, 0)).toBe(3);
    expect(week.every((n) => n <= 1)).toBe(true);
    expect(wantedAhead(game, at(21, 12), 3)).toEqual({ long: 3, short_60: 6 });
  });

  it("turns approved ideas into night jobs, only once, and says what is missing", async () => {
    const { Core } = await import("../src/core.ts");
    const home = tempHome();
    // the real Minecraft profile: 1 long and 2 shorts a day
    mkdirSync(path.join(home.dir, "games", "minecraft"), { recursive: true });
    copyFileSync(path.join(REPO, "games", "minecraft", "game.yaml"), path.join(home.dir, "games", "minecraft", "game.yaml"));
    const core = new Core(home.dir);
    noModel(core);
    try {
      const draft = (t: string): IdeaDraft => ({
        title_lines: [t], hook: { visual: "a zombie at the door", text: t, hook_type: "danger_reveal" }, premise: `A story about ${t}.`,
        beats: [1, 2, 3].map((i) => ({ text: `${t} part ${i}`, on_screen: `shot ${i}` })),
        recipe: { hook_type: "danger_reveal", structure: "build", opening_shot: "wide", camera_language: "slow", pacing: "steady",
          narration_style: "warm", music_mood: "warm", grade_preset: "vivid", caption_style: "x", cta_type: "follow", thumbnail_style: "face", title_pattern: "the X" },
        why_better: "It has a clearer hook than the last batch.",
      });
      const add = (t: string, status: "approved" | "proposed", format: "short_60" | "long") =>
        core.creative.add({ game_slug: "minecraft", batch_job: "b", format, status, draft: draft(t), reasons: [], similarity: 0.1, video_job: null, prompt: "ideation@2", model: "m" }, null);
      add("ONE", "approved", "short_60");
      add("TWO", "approved", "short_60");
      add("THREE", "approved", "short_60");
      add("FOUR", "proposed", "short_60");

      const rows = await core.planner.plan(at(21, 0, 40));
      const shorts = rows.find((r) => r.format === "short_60")!;
      const long = rows.find((r) => r.format === "long")!;
      expect(shorts).toMatchObject({ game: "minecraft", wanted: 2 });
      expect(shorts.made).toHaveLength(2);
      const made = shorts.made.map((id) => core.queue.job(id)!);
      expect(made.every((j) => j.night && j.kind === "video" && j.format === "short_60")).toBe(true);
      expect(made.map((j) => j.title)).toEqual(["ONE", "TWO"]);                          // the oldest ideas first
      expect(core.queue.input(made[0]!.id).options).toMatchObject({ night: true, profile: "test" });
      // 1 approved + 1 proposed left for 6 shorts in 3 days, and no model on this PC: no batch, and it says so
      expect(shorts.notes.join(" ")).toMatch(/Only 2 short_60 ideas ahead for 6 videos in 3 days, and the language model is not ready/);
      expect(long).toMatchObject({ wanted: 1, made: [] });
      expect(long.notes.join(" ")).toMatch(/no approved long idea is waiting/);

      const again = await core.planner.plan(at(21, 5));
      expect(again.find((r) => r.format === "short_60")!.made).toEqual(shorts.made);    // nothing made twice
      expect(core.planner.approvedWaiting("minecraft", "short_60").map((i) => i.draft.title_lines[0])).toEqual(["THREE"]);

      // with the model ready, a short backlog gets a batch of ideas (once)
      core.planner.o.modelReady = async () => true;
      const withModel = await core.planner.plan(at(21, 6));
      const batch = core.queue.jobs({ game: "minecraft" }).filter((j) => j.kind === "ideas");
      expect(batch).toHaveLength(2);                                                      // short_60 and long
      expect(withModel.find((r) => r.format === "long")!.notes.join(" ")).toMatch(/writing 10 new ones/);
      await core.planner.plan(at(21, 7));
      expect(core.queue.jobs({ game: "minecraft" }).filter((j) => j.kind === "ideas")).toHaveLength(2);

      // with the plan on, approving an idea leaves it for the plan instead of starting a job
      const p = add("FIVE", "proposed", "long");
      const approved = core.approveIdea(p.id, "test", true);
      expect(approved).toMatchObject({ status: "approved", video_job: null });
    } finally {
      core.db.$client.close();
      home.cleanup();
    }
  });
});

describe("the disk clean-up", () => {
  const job = (o: Partial<Job> & { folder: string }): Job => ({
    id: o.id ?? "j", game_slug: "minecraft", kind: "video", format: "short_60", title: "T", status: "done", created_at: "2026-11-01T10:00:00Z",
    started_at: null, finished_at: "2026-11-01T11:00:00Z", error: null, stages: [], review: { status: "approved", notes: "", at: null },
    rework: { rounds: 0, history: [] }, night: false, ...o,
  });

  it("keeps final/ and every record, deletes renders, frames and sound, and only for old decided jobs", () => {
    const home = tempHome();
    try {
      const folder = path.join(home.dir, "work", "minecraft", "j1");
      const put = (rel: string, bytes = 1000) => { const f = path.join(folder, rel); mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, Buffer.alloc(bytes)); return f; };
      put("manifest.json");
      put("02-voice/timeline.json");
      put("02-voice/narration.wav", 5000);
      for (let i = 1; i <= 3; i++) put(`05-render/frames/f_000${i}.jpg`, 2000);
      put("05-render/scene.mp4", 8000);
      const edit = put("07-edit/edit.mp4", 9000);
      mkdirSync(path.join(folder, "final"), { recursive: true });
      linkSync(edit, path.join(folder, "final", "video.mp4"));                             // the package stage hard-links
      put("final/metadata.json");

      expect(deletable(folder, path.join(folder, "final", "video.mp4"))).toBe(false);
      expect(deletable(folder, path.join(folder, "02-voice", "timeline.json"))).toBe(false);
      expect(deletable(folder, path.join(folder, "05-render", "scene.mp4"))).toBe(true);

      const now = new Date("2026-12-21T12:00:00Z");
      const jobs = [
        job({ id: "j1", folder }),
        job({ id: "pending", folder, review: { status: "pending", notes: "", at: null } }),
        job({ id: "failed", folder, status: "failed" }),
        job({ id: "recent", folder, finished_at: "2026-12-15T10:00:00Z" }),
      ];
      expect(cleanable(jobs, 14, now).map((j) => j.id)).toEqual(["j1"]);
      const scan = scanCleanup(jobs, 14, now);
      expect(scan).toHaveLength(1);
      expect(scan[0]!.files).toHaveLength(6);
      expect(scan[0]!.freed).toBe(5000 + 6000 + 8000);                                   // edit.mp4 frees nothing: final/ keeps it
      const r = runCleanup(scan);
      expect(r).toMatchObject({ jobs: 1, files: 6, freed: 19000 });
      expect(existsSync(path.join(folder, "final", "video.mp4"))).toBe(true);
      expect(existsSync(path.join(folder, "02-voice", "timeline.json"))).toBe(true);
      expect(existsSync(path.join(folder, "manifest.json"))).toBe(true);
      expect(existsSync(path.join(folder, "05-render"))).toBe(false);                      // emptied folders go too
      expect(scanCleanup(jobs, 14, now)).toEqual([]);
    } finally {
      home.cleanup();
    }
  });
});

describe("the database backup", () => {
  it("copies the database once a day and keeps the newest ones", async () => {
    const home = tempHome();
    const db = openDb(path.join(home.dir, "beera.db"));
    const dir = path.join(home.dir, "backups");
    try {
      writeFileSync(path.join(dir + "-x"), "");
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, "notes.txt"), "mine");                                   // not Beera's: never touched
      for (const d of [17, 18, 19, 20, 21]) await backupDb(db, dir, 3, at(d, 2));
      expect(backups(dir).map((b) => b.day)).toEqual(["2026-12-21", "2026-12-20", "2026-12-19"]);
      expect(readdirSync(dir).sort()).toEqual(["beera-2026-12-19.db", "beera-2026-12-20.db", "beera-2026-12-21.db", "notes.txt"]);
      const copy = openDb(backups(dir)[0]!.file);
      expect((copy.$client.prepare("SELECT MAX(version) AS v FROM schema_version").get() as { v: number }).v).toBe(6);
      copy.$client.close();
    } finally {
      db.$client.close();
      home.cleanup();
    }
  });
});

describe("frames on disk", () => {
  it("are reused only when they would show the same pictures", async () => {
    const { framesRecipe } = await import("../src/stages/video/index.ts");
    const home = tempHome();
    try {
      const repo = path.join(home.dir, "repo");
      mkdirSync(path.join(repo, "blender", "templates"), { recursive: true });
      const tpl = path.join(repo, "blender", "templates", "mc_world_logic.py");
      writeFileSync(tpl, "low = 1\n");
      writeFileSync(path.join(repo, "blender", "templates", "test_mc_world_logic.py"), "a = 1\n");
      const tl = path.join(home.dir, "timeline.json");
      writeFileSync(tl, '{"shots":[]}');
      const r = { res: [1920, 1080] };
      const a = framesRecipe(repo, tl, r);
      expect(framesRecipe(repo, tl, r)).toBe(a);
      writeFileSync(path.join(repo, "blender", "templates", "test_mc_world_logic.py"), "a = 2\n");   // tests don't draw
      expect(framesRecipe(repo, tl, r)).toBe(a);
      writeFileSync(tpl, "low = 2\n");                                                              // a changed camera does
      expect(framesRecipe(repo, tl, r)).not.toBe(a);
      writeFileSync(tpl, "low = 1\n");
      expect(framesRecipe(repo, tl, { res: [1080, 1920] })).not.toBe(a);
      writeFileSync(tl, '{"shots":[1]}');
      expect(framesRecipe(repo, tl, r)).not.toBe(a);
    } finally {
      home.cleanup();
    }
  });
});
