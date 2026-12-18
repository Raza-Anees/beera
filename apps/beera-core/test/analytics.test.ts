// Phase 6: numbers in, drops next to the shot that caused them, scores against the channel, the bandit,
// the learnings file, and the next ideas batch reading it.
import { describe, expect, it } from "vitest";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { EXAMPLE_IDEA, GameProfile, type Job, type NewJob, type Stage } from "@beera/shared";
import {
  LEARN, attribute, findDrops, findings, parseRetention, parseTotals, rng, suggest, writeLearnings, zScores, type TimelineLite,
} from "../src/analytics.ts";
import { ideation } from "../src/creative.ts";
import { stageDir, type StageContext } from "../src/runner.ts";
import { REPO } from "../src/config.ts";
import type { LlmAnswer, LlmProvider, LlmRequest } from "../src/llm.ts";
import { tempHome } from "./helpers.ts";

// a 30-second video: 1% of viewers leave per second, and 15% leave between 9 and 10 seconds
const curve = (dropAt = 9, size = 0.15) => {
  const rows = ["Video position (%),Absolute audience retention (%),Relative audience retention"];
  for (let p = 0; p <= 100; p += 2) {
    const t = (p / 100) * 30;
    const y = 100 - t - (t >= dropAt + 1 ? size * 100 : t > dropAt ? (t - dropAt) * size * 100 : 0);
    rows.push(`${p},${y.toFixed(1)},0.5`);
  }
  return rows.join("\n");
};

const tl: TimelineLite = {
  durationSeconds: 30, endCardAt: 27.5,
  shots: [
    { start: 0, end: 5, beat: 0, camera: "push_in", subject: "steve", action: "idle", time: "sunset" },
    { start: 5, end: 12, beat: 1, camera: "track", subject: "steve", action: "walk", time: "sunset" },
    { start: 12, end: 30, beat: 2, camera: "wide", subject: "steve", action: "walk", time: "night" },
  ],
  sentences: [
    { i: 0, text: "Steve had one torch left.", start: 1.3, end: 4.6, label: "ONE TORCH" },
    { i: 1, text: "Home was a long walk away, so he started walking.", start: 5.1, end: 11.4, label: null },
    { i: 2, text: "By block forty, the sky was dark.", start: 12.2, end: 15, label: "UH OH" },
  ],
};

describe("reading YouTube Studio exports", () => {
  it("reads the audience retention curve in percent, as a ratio or by time", () => {
    const pts = parseRetention(curve(), 30);
    expect(pts[0]).toEqual({ x: 0, y: 1 });
    expect(pts.at(-1)!.x).toBeCloseTo(1, 5);
    const byTime = parseRetention("Video position,Audience watch ratio\n0:00,1.0\n0:15,0.6\n0:30,0.4", 30);
    expect(byTime).toEqual([{ x: 0, y: 1 }, { x: 0.5, y: 0.6 }, { x: 1, y: 0.4 }]);
    expect(() => parseRetention("a,b\n1,2\n3,4", 30)).toThrow(/position and retention columns/);
  });

  it("reads the totals row, and name,value lists", () => {
    const t = parseTotals([
      "Content,Video title,Views,Watch time (hours),Average view duration,Average percentage viewed (%),Likes,Shares,Subscribers",
      "Total,,1520,6.1,0:00:19,63.4,88,12,5",
    ].join("\n"));
    expect(t).toMatchObject({ views: 1520, avg_view_duration_s: 19, avg_pct_viewed: 63.4, likes: 88, shares: 12, subscribers: 5 });
    expect(parseTotals("Views,\"2,100\"\nAverage watch time,0:21\nShares,40")).toMatchObject({ views: 2100, avg_view_duration_s: 21, shares: 40 });
  });
});

describe("drops next to the shot that caused them", () => {
  it("finds the 15% drop at 0:09 and names the track shot and its line", () => {
    const drops = findDrops(parseRetention(curve(), 30), 30);
    expect(drops).toHaveLength(1);
    expect(drops[0]!.start).toBeGreaterThanOrEqual(8);
    expect(drops[0]!.end).toBeLessThanOrEqual(11);
    expect(drops[0]!.loss).toBeGreaterThan(0.1);
    const [a] = attribute(drops, tl);
    expect(a).toMatchObject({ shot: 1, camera: "track", kind: "middle", line: "Home was a long walk away, so he started walking." });
    expect(a!.text).toMatch(/^drop of 1\d% at 0:09 during shot 2, track on steve \(walk, sunset\): "Home was a long walk away/);
  });

  it("calls a drop in the first 3 seconds the hook, and leaves the usual slow loss alone", () => {
    const d = findDrops(parseRetention(curve(1, 0.2), 30), 30);
    expect(d.map((x) => x.kind)).toEqual(["hook"]);
    const smooth = findDrops(parseRetention(curve(9, 0), 30), 30);
    expect(smooth).toEqual([]);
  });
});

describe("scores and the bandit", () => {
  it("scores a video against its own channel", () => {
    const base = [40, 50, 60].map((p) => ({ avg_pct_viewed: p, views: 100, shares: 1 }));
    const r = zScores({ avg_pct_viewed: 70, views: 100, shares: 1 }, base);
    expect(r.z.avg_pct_viewed).toBe(2);
    expect(r.z.shares_per_view).toBe(0);
    expect(r.score).toBe(1);
    expect(zScores({ avg_pct_viewed: 70 }, base.slice(0, 2)).score).toBeNull();      // fewer than 3: no score yet
  });

  const videos = [
    ...Array.from({ length: 5 }, () => ({ recipe: { hook_type: "countdown" }, score: 1.2 })),
    ...Array.from({ length: 5 }, () => ({ recipe: { hook_type: "question" }, score: -0.8 })),
  ];
  it("exploits the best hook when it does not explore", () => {
    const s = suggest(videos, { hook_type: ["countdown", "question", "pov"] }, rng(7), { ...LEARN, explore: 0 });
    expect(s).toEqual([{ dimension: "hook_type", value: "countdown", mode: "exploit", n: 5, mean: 1.2 }]);
  });
  it("tries the least-tested hook when it explores", () => {
    const s = suggest(videos, { hook_type: ["countdown", "question", "pov"] }, rng(7), { ...LEARN, explore: 1 });
    expect(s[0]).toMatchObject({ mode: "explore" });
    expect(["pov", "countdown", "question"]).toContain(s[0]!.value);
    expect(suggest(videos, { hook_type: ["countdown", "question", "pov"] }, () => 0, { ...LEARN, explore: 1 })[0]!.value).toBe("pov");
  });
  it("writes findings with their evidence", () => {
    const f = findings(videos, []);
    expect(f).toContain("countdown hooks beat the channel average: +1.2σ, n=5");
    expect(f).toContain("question hooks trail the channel average: -0.8σ, n=5");
  });
});

describe("the learnings file", () => {
  it("rewrites Beera's findings and keeps your notes exactly", () => {
    const home = tempHome();
    try {
      const f = path.join(home.dir, "games", "minecraft", "learnings.md");
      mkdirSync(path.dirname(f), { recursive: true });
      writeFileSync(f, "# old\n\n## Beera's findings\n\n- stale\n\n## Your notes\n\nGary is the star. Keep him in every video.\n");
      const t = writeLearnings(f, "minecraft", ["countdown hooks beat the channel average: +1.2σ, n=5"], [], 10);
      expect(t).not.toMatch(/stale/);
      expect(t).toMatch(/- countdown hooks beat/);
      expect(readFileSync(f, "utf8")).toMatch(/## Your notes\n\nGary is the star\. Keep him in every video\./);
    } finally {
      home.cleanup();
    }
  });
});

class FakeLlm implements LlmProvider {
  name = "fake"; model = "fake-7b"; embedModel = "fake-embed"; price = { input: 0, output: 0 };
  asked: LlmRequest[] = [];
  async chat(req: LlmRequest): Promise<LlmAnswer> {
    this.asked.push(req);
    return { text: JSON.stringify({ ideas: [] }), input_tokens: 1, output_tokens: 1, ms: 1, model: this.model };
  }
  async embed(t: string[]) { return t.map(() => [1]); }
}

describe("from imported numbers to the next ideas", () => {
  it("imports 4 videos, attributes the drop, scores the newest and hands the learnings to the idea writer", async () => {
    const { Core } = await import("../src/core.ts");
    const home = tempHome();
    const core = new Core(home.dir);
    try {
      const jobs: Job[] = [];
      for (let i = 0; i < 4; i++) {
        const j = core.createJob({ game: "minecraft", kind: "video", format: "short_30", title: `Video ${i}`, idea: EXAMPLE_IDEA, options: { profile: "smoke" } as never });
        core.queue.cancel(j.id);
        core.db.$client.prepare("UPDATE jobs SET status = 'done', created_at = ? WHERE id = ?").run(`2026-12-0${i + 1}T10:00:00.000Z`, j.id);
        mkdirSync(path.join(j.folder, "02-voice"), { recursive: true });
        writeFileSync(path.join(j.folder, "02-voice", "timeline.json"), JSON.stringify(tl));
        jobs.push(core.queue.job(j.id)!);
      }
      const pct = [50, 55, 60, 75];
      jobs.forEach((j, i) => core.learning.import(j.id, {
        age: "7d", totals_csv: `Views,1000\nAverage percentage viewed,${pct[i]}\nShares,${10 + i}`, retention_csv: curve(9, 0.15),
      }));
      const last = core.learning.analyse(jobs[3]!.id);
      expect(last.score).toBeGreaterThan(1);
      expect(last.baseline).toBe(3);
      expect(last.drops[0]!.text).toMatch(/at 0:09 during shot 2, track on steve/);
      expect(() => core.learning.import(jobs[0]!.id, {})).toThrow(/Paste the totals/);

      const o = core.learning.overview("minecraft");
      expect(o.videos).toHaveLength(4);
      expect(o.findings.join("\n")).toMatch(/viewers leave during track shots: 4 drops in 4 videos/);
      expect(readFileSync(path.join(home.dir, "games", "minecraft", "learnings.md"), "utf8")).toMatch(/## Suggested for the next batch/);

      // the next ideas batch: the writer's prompt carries the learnings
      const ideas = core.createJob({ game: "minecraft", kind: "ideas", format: "short_30", title: "Ideas", options: { count: 3 } as never });
      core.queue.cancel(ideas.id);
      const st = ideas.stages[0]!;
      const dir = stageDir(ideas.folder, st.idx, st.name);
      mkdirSync(dir, { recursive: true });
      const llm = new FakeLlm();
      const game = GameProfile.parse({ name: "Minecraft", slug: "minecraft", genre: "sandbox", formats_enabled: ["short_30"] });
      const ctx = {
        job: ideas, stage: st as Stage, input: core.queue.input(ideas.id) as NewJob, attempt: 1, dir, signal: new AbortController().signal,
        log: () => {}, progress: () => {}, outputs: {}, dirOf: (n: string) => path.join(ideas.folder, n),
        env: { home: home.dir, repo: REPO, settings: () => core.settings(), tool: async () => "", versions: async () => ({}), game: () => game,
          creative: core.creative, llm: () => llm, learnings: (g: string) => core.learning.forIdeas(g) },
      } as StageContext;
      await expect(ideation(ctx)).rejects.toThrow();       // the fake writes no ideas; we only read what it was told
      const told = llm.asked[0]!.messages.map((m) => m.content).join("\n");
      expect(told).toMatch(/viewers leave during track shots/);
      expect(told).toMatch(/Suggested for the next batch/);
    } finally {
      core.db.$client.close();
      home.cleanup();
    }
  });
});
