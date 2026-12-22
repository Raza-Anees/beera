// Phase 7: the weekly review and improvement proposals.
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { EXAMPLE_IDEA } from "@beera/shared";
import { Improver, dailyMarkdown, instructionFor, proposalsFrom, reportMarkdown, weekStart, type Week } from "../src/improve.ts";
import { openDb } from "../src/db.ts";
import { noModel } from "./helpers.ts";
import { tempHome } from "./helpers.ts";

const week = (o: Partial<Week> = {}): Week => ({
  from: "2026-12-07T00:00:00.000Z", to: "2026-12-14T00:00:00.000Z",
  jobs: { total: 6, done: 5, failed: 1, cancelled: 0, by_kind: { video: 5, ideas: 1 } },
  videos: { made: 4, approved: 2, rejected: 1, waiting: 1, reject_notes: ["the zombie walks through the wall"] },
  qc: { failures: { loudness: 3, freeze: 1 }, reruns: 4, jobs_with_reruns: 3, gave_up: 1 },
  stages: [{ name: "render", runs: 5, avg_s: 900, max_s: 1300, retries: 0, failed: 0 }, { name: "voice", runs: 5, avg_s: 60, max_s: 80, retries: 3, failed: 0 },
    { name: "edit", runs: 5, avg_s: 120, max_s: 140, retries: 0, failed: 0 }],
  errors: [{ kind: "tool_failed", stage: "voice", count: 3, example: "piper stopped" }, { kind: "qc_failed", stage: "qc", count: 4, example: "loudness" }],
  model: { calls: 10, failed: 5, usd: 0, by_prompt: { "ideation@1": { calls: 8, failed: 4 }, "metadata@1": { calls: 2, failed: 1 } } },
  ideas: { written: 10, duplicate: 5, approved: 2, rejected: 1, reject_reasons: ["too dark"] },
  analytics: { minecraft: { videos: 4, findings: ["viewers leave during track shots: 3 drops in 4 videos, 12% on average"], drops_by_camera: { track: 3, wide: 1 }, hook_drops: 2 } },
  ...o,
});

describe("proposals from the week", () => {
  it("turns repeated problems into ranked proposals, each with its numbers", () => {
    const ps = proposalsFrom(week());
    const titles = ps.map((p) => p.title);
    expect(titles).toContain('Stop the "loudness" check failing in the edit stage');
    expect(titles.some((t) => t.includes('"freeze"'))).toBe(false);                 // once is not a pattern
    expect(titles).toContain("Fix the repeated tool failed in voice");
    expect(titles.some((t) => t.includes("qc failed"))).toBe(false);                // already counted as check failures
    expect(titles).toContain("Make the render faster");                              // 900 of 1080 s
    expect(titles).toContain("Find why voice needs retries");
    expect(titles).toContain("Make the ideation@1 prompt easier for the model to follow");
    expect(titles.some((t) => t.startsWith("Make the metadata"))).toBe(false);      // 2 calls are too few
    expect(titles).toContain("Give the idea writer more to vary");
    expect(titles).toContain("Shorten track shots in minecraft videos");
    expect(titles).toContain("Try a new kind of hook for minecraft");
    expect(titles.some((t) => t.includes("the zombie walks through the wall"))).toBe(true);
    for (const p of ps) {
      expect(p.evidence.length).toBeGreaterThan(0);
      expect(p.slug).toMatch(/^[a-z0-9-]+$/);
    }
    const score = ps.map((p) => p.impact / p.effort);
    expect([...score].sort((a, b) => b - a)).toEqual(score);
  });

  it("proposes nothing on a quiet week, and says so in the report", () => {
    const quiet = week({ videos: { made: 3, approved: 3, rejected: 0, waiting: 0, reject_notes: [] }, qc: { failures: {}, reruns: 0, jobs_with_reruns: 0, gave_up: 0 },
      stages: [], errors: [], model: { calls: 0, failed: 0, usd: 0, by_prompt: {} }, ideas: { written: 3, duplicate: 0, approved: 3, rejected: 0, reject_reasons: [] }, analytics: {} });
    expect(proposalsFrom(quiet)).toEqual([]);
    const md = reportMarkdown(quiet, [], null);
    expect(md).toContain("# Weekly review, 2026-12-07 to 2026-12-14");
    expect(md).toContain("No published video has numbers yet.");
    expect(md).toContain("Nothing this week");
  });

  it("writes the report with the numbers, your notes, the direction and the proposals", () => {
    const w = week();
    const md = reportMarkdown(w, proposalsFrom(w), "- minecraft: more night chases");
    expect(md).toContain("- Videos: 4 made, 2 approved, 1 rejected, 1 waiting for you");
    expect(md).toContain("4 automatic re-runs in 3 videos (loudness 3, freeze 1); 1 gave up");
    expect(md).toContain("| render | 5 | 15 min | 22 min | 0 | 0 |");
    expect(md).toContain("- video rejected: the zombie walks through the wall");
    expect(md).toContain("- minecraft: more night chases");
    expect(md).toMatch(/1\. \*\*.+\*\* \(.+; impact \d\/5, effort \d\/5\)/);
    expect(md).toContain("Beera never merges it");
  });

  it("reviews the week before the one given, from Monday", () => {
    const d = weekStart(new Date(2026, 11, 18, 15));           // a Friday
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getDay(), d.getHours()]).toEqual([2026, 11, 14, 1, 0]);
    expect(weekStart(new Date(2026, 11, 14, 0, 5)).getDate()).toBe(14);
    expect(weekStart(new Date(2026, 11, 13, 23)).getDate()).toBe(7);
  });
});

describe("the weekly review on real jobs", () => {
  it("counts the week's jobs, writes reports/weekly-<date>.md and stores its proposals", async () => {
    const { Core } = await import("../src/core.ts");
    const home = tempHome();
    const core = new Core(home.dir);
    noModel(core);
    try {
      const monday = weekStart(new Date(2026, 11, 14, 12));
      const inWeek = (h: number) => new Date(monday.getTime() - h * 3600_000).toISOString();
      for (let i = 0; i < 3; i++) {
        const j = core.createJob({ game: "minecraft", kind: "video", format: "short_30", title: `Video ${i}`, idea: EXAMPLE_IDEA, options: { profile: "smoke" } as never });
        core.queue.cancel(j.id);
        const rework = { rounds: 1, history: [{ checks: ["loudness"], target: "edit", at: inWeek(10) }] };
        core.db.$client.prepare("UPDATE jobs SET status = 'done', created_at = ?, rework_json = ?, review_status = ?, review_notes = ? WHERE id = ?")
          .run(inWeek(20 + i), JSON.stringify(rework), i === 0 ? "rejected" : "approved", i === 0 ? "too quiet at the start" : "", j.id);
        core.db.$client.prepare("UPDATE job_stages SET status = 'done', started_at = ?, finished_at = ? WHERE job_id = ? AND name = 'render'")
          .run(inWeek(19), inWeek(19 - 0.25), j.id);
      }
      const old = core.createJob({ game: "minecraft", kind: "video", format: "short_30", title: "Old", idea: EXAMPLE_IDEA, options: { profile: "smoke" } as never });
      core.db.$client.prepare("UPDATE jobs SET created_at = ? WHERE id = ?").run(inWeek(24 * 9), old.id);

      const r = await core.improver.review(new Date(2026, 11, 16));
      expect(r.week.jobs.total).toBe(3);
      expect(r.week.qc).toMatchObject({ failures: { loudness: 3 }, reruns: 3, jobs_with_reruns: 3 });
      expect(r.week.videos.reject_notes).toEqual(["too quiet at the start"]);
      expect(r.week.stages.find((s) => s.name === "render")).toMatchObject({ runs: 3, avg_s: 900 });
      expect(r.report).toBe("weekly-2026-12-14.md");                                  // the local Monday, not the UTC date
      const md = readFileSync(r.file, "utf8");
      expect(md).toContain('Stop the "loudness" check failing in the edit stage');
      expect(md).toContain("- video rejected: too quiet at the start");
      expect(r.proposals.length).toBeGreaterThanOrEqual(2);
      expect(core.improver.reports()[0]).toMatchObject({ report: r.report, exists: true });

      // a decision survives the review being run again; open proposals are replaced
      const first = r.proposals[0]!;
      core.improver.reject(first.id, "not now");
      const again = await core.improver.review(new Date(2026, 11, 16));
      expect(again.proposals.find((p) => p.id === first.id)).toMatchObject({ status: "rejected", notes: "not now" });
      expect(again.proposals.length).toBe(r.proposals.length);
      expect(() => core.improver.reject(first.id, "x")).toThrow(/already rejected/);
      expect(core.improver.due(new Date(2026, 11, 16))).toBe(false);                   // this week's is written
    } finally {
      core.db.$client.close();
      home.cleanup();
    }
  });
});

describe("an approved proposal gets its own branch, and is never merged", () => {
  const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...a], { cwd, encoding: "utf8" }).trim();

  it("makes a worktree with the brief, checks the committed change, and leaves the merge to you", async () => {
    const home = tempHome();
    const repo = path.join(home.dir, "repo");
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    writeFileSync(path.join(repo, "a.txt"), "one\n");
    git(repo, "add", "a.txt");
    git(repo, "commit", "-q", "-m", "start");
    const mainBefore = git(repo, "rev-parse", "main");
    const db = openDb(path.join(home.dir, "beera.db"));
    let ran = 0;
    const imp = new Improver({ db, home: home.dir, repo, learning: null, coder: () => "",
      tests: async () => { ran++; return { ok: true, passed: 5, failed: 0, tail: "Tests  5 passed (5)" }; } });
    try {
      db.$client.prepare(`INSERT INTO proposals (id, report, rank, kind, title, why, evidence_json, impact, effort, files_json, slug, status, created_at, notes)
        VALUES ('p1', 'weekly-2026-12-14.md', 0, 'qc_rule', 'A rule', 'because', '["n=3"]', 3, 1, '["a.txt"]', 'a-rule', 'proposed', '2026-12-14T09:00:00Z', '')`).run();
      const p = await imp.approve("p1");
      expect(p.status).toBe("waiting");
      expect(p.branch).toMatch(/^auto\/improve-\d{8}-a-rule$/);
      expect(existsSync(path.join(p.worktree!, "a.txt"))).toBe(true);
      const brief = readFileSync(path.join(p.worktree!, ".beera-proposal.md"), "utf8");
      expect(brief).toContain("# Improvement proposal: A rule");
      expect(brief).toContain("Do not merge, push or deploy.");
      await expect(imp.approve("p1")).rejects.toThrow(/already waiting/);

      await expect(imp.check("p1")).resolves.toMatchObject({ status: "failed", notes: "The branch has no commits yet." });
      writeFileSync(path.join(p.worktree!, "a.txt"), "one\ntwo\n");
      await expect(imp.check("p1")).rejects.toThrow(/not committed/);
      git(p.worktree!, "commit", "-q", "-am", "add two");
      const c = await imp.check("p1");
      expect(c.status).toBe("ready");
      expect(c.check!.diff).toMatchObject({ files: 1, added: 1, removed: 0 });
      expect(c.check!.diff.patch).toContain("+two");
      expect(c.check!.tests).toMatchObject({ ok: true, passed: 5 });
      expect(ran).toBe(2);
      expect(git(repo, "rev-parse", "main")).toBe(mainBefore);                         // never merged

      const closed = await imp.close("p1");
      expect(closed.status).toBe("closed");
      expect(existsSync(p.worktree!)).toBe(false);
      expect(git(repo, "branch", "--list", p.branch!)).toContain(p.branch!);           // the branch stays for you
    } finally {
      db.$client.close();
      home.cleanup();
    }
  });
});

describe("daily notes and instructions for Claude", () => {
  it("writes each proposal as an instruction you can paste to Claude, with the rules", () => {
    const p = proposalsFrom(week())[0]!;
    const t = instructionFor(p, "C:/beera");
    expect(t).toMatch(/^In my Beera project \(C:\/beera\), please: /);
    expect(t).toContain(`Why: ${p.why}`);
    expect(t).toMatch(/ask me before deleting files, rewriting my own tools, changing Git history, publishing anything, or adding anything that costs money/);
    expect(t).toMatch(/don't merge or push without asking me/);
    const r = reportMarkdown(week(), [p], null, "C:/beera");
    expect(r).toContain("Give this to Claude:");
    expect(r).toContain("   ```text");
  });
  it("makes the morning note short, with at most 3 fixes", () => {
    const d = dailyMarkdown(week(), proposalsFrom(week()), "2026-12-20");
    expect(d).toMatch(/^# Daily note, 2026-12-20/);
    expect(d).toContain("Slowest stage: render, 15 min");
    expect(d).toContain("You said: the zombie walks through the wall");
    expect((d.match(/Give this to Claude:/g) ?? []).length).toBeLessThanOrEqual(3);
    const quiet = week({ jobs: { total: 0, done: 0, failed: 0, cancelled: 0, by_kind: {} }, stages: [], errors: [], analytics: {} });
    expect(dailyMarkdown(quiet, [], "2026-12-20")).toContain("Nothing ran yesterday.");
  });
  it("writes yesterday's note once from 09:00, and lists it with the weekly reviews", () => {
    const home = tempHome();
    const db = openDb(path.join(home.dir, "beera.db"));
    const imp = new Improver({ db, home: home.dir, repo: "C:/beera", learning: null, coder: () => "" });
    try {
      expect(imp.dailyDue(new Date(2026, 11, 21, 8, 30))).toBe(false);                // before 09:00
      expect(imp.dailyDue(new Date(2026, 11, 21, 9, 5))).toBe(true);
      const r = imp.daily(new Date(2026, 11, 21, 9, 5));
      expect(r.report).toBe("daily-2026-12-20.md");
      expect(readFileSync(r.file, "utf8")).toMatch(/^# Daily note, 2026-12-20/);
      expect(imp.dailyDue(new Date(2026, 11, 21, 15, 0))).toBe(false);               // written already
      expect(imp.reports().map((x) => x.report)).toContain("daily-2026-12-20.md");
    } finally {
      db.$client.close();
    }
  });
});
