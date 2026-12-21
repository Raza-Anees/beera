// Phase 6: ties the analytics to Beera's jobs, ideas and game folders. Which recipe a video had, what was on
// screen when, how it scored against the channel, and the learnings file the next ideas batch reads.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { FORMAT_TIMING, HOOK_TYPES, KINDS, MOODS, SITES, STRUCTURES, VIEWS, viewOf, type Job } from "@beera/shared";
import { BeeraError } from "./errors.ts";
import type { Queue } from "./queue.ts";
import type { CreativeStore } from "./creative.ts";
import {
  AGES, LEARN, MetricStore, PLATFORMS, attribute, findDrops, findings, learningsFor, parseRetention, parseTotals, rng, suggest,
  writeLearnings, zScores, type Age, type Attribution, type Dimension, type Platform, type Point, type Scoredrecipe, type TimelineLite, type Totals,
} from "./analytics.ts";

export type VideoAnalysis = {
  job: string; title: string; created_at: string; platform: Platform; age: Age | null; source: string | null;
  totals: Totals | null; retention: Point[] | null; duration: number;
  z: Record<string, number>; score: number | null; baseline: number;
  drops: Attribution[]; recipe: Partial<Record<Dimension, string>>;
  timeline: TimelineLite | null;
};

const readJson = (f: string) => JSON.parse(readFileSync(f, "utf8"));

export class Learning {
  metrics: MetricStore;
  private queue: Queue;
  private creative: CreativeStore;
  private gamesDir: string;

  constructor(metrics: MetricStore, queue: Queue, creative: CreativeStore, gamesDir: string) {
    this.metrics = metrics;
    this.queue = queue;
    this.creative = creative;
    this.gamesDir = gamesDir;
  }

  learningsFile(game: string) {
    return path.join(this.gamesDir, game, "learnings.md");
  }

  timeline(job: Job): TimelineLite | null {
    const f = path.join(job.folder, "02-voice", "timeline.json");
    if (!existsSync(f)) return null;
    const t = readJson(f);
    return { durationSeconds: t.durationSeconds, shots: t.shots, sentences: t.sentences, endCardAt: t.endCardAt };
  }

  /** The recipe a video was made with: the idea's recipe when the model wrote it, else what a typed idea says. */
  recipe(job: Job): Partial<Record<Dimension, string>> {
    const out: Partial<Record<Dimension, string>> = { length: job.format };
    const from = this.queue.input(job.id).options?.from_idea;
    const idea = from ? this.creative.get(from) : null;
    if (idea) {
      const r = idea.draft.recipe;
      Object.assign(out, { hook_type: r.hook_type, pacing: r.pacing, structure: r.structure, music_mood: r.music_mood, thumbnail_style: r.thumbnail_style });
    }
    // what the video really was, from its shot list: story or gameplay, where, and whose view
    const f = path.join(job.folder, "01-script", "idea.json");
    if (existsSync(f)) {
      const made = readJson(f);
      if (!idea) out.music_mood = made.mood;
      out.kind = made.template === "mc_play" ? "gameplay" : "story";
      if (out.kind === "gameplay") out.site = made.site ?? "house";
    }
    const tl = this.timeline(job);
    if (tl?.shots?.length) out.view = viewOf(tl.shots);
    return out;
  }

  private videoJob(id: string) {
    const job = this.queue.job(id);
    if (!job || job.kind !== "video") throw new BeeraError("bad_input", "No such video job.");
    return job;
  }

  /** Numbers, score against the channel and drops next to their shots, for one video. */
  analyse(id: string, platform: Platform = "youtube"): VideoAnalysis {
    const job = this.videoJob(id);
    const tl = this.timeline(job);
    const row = this.metrics.best(id, platform);
    const others = this.metrics.jobsWithNumbers(job.game_slug, platform).filter((j) => j !== id).slice(0, LEARN.baseline);
    const baseline = others.map((j) => this.metrics.best(j, platform)?.totals).filter((t): t is Totals => !!t);
    const zs = row ? zScores(row.totals, baseline) : { z: {}, score: null, n: baseline.length };
    const duration = tl?.durationSeconds ?? 30;
    const retention = row?.retention ?? this.metrics.of(id).find((m) => m.platform === platform && m.retention)?.retention ?? null;
    const drops = retention && tl ? attribute(findDrops(retention, duration), tl) : [];
    return {
      job: id, title: job.title, created_at: job.created_at, platform, age: row?.age ?? null, source: row?.source ?? null,
      totals: row?.totals ?? null, retention, duration, z: zs.z as Record<string, number>, score: zs.score, baseline: zs.n,
      drops, recipe: this.recipe(job), timeline: tl,
    };
  }

  /** Add the numbers of one published video from YouTube Studio exports (or typed in). */
  import(id: string, b: { platform?: string; age?: string; totals_csv?: string; retention_csv?: string; totals?: Totals }) {
    const job = this.videoJob(id);
    if (job.status !== "done") throw new BeeraError("bad_input", "Only a finished video can have numbers.");
    const platform = (PLATFORMS as readonly string[]).includes(b.platform ?? "") ? (b.platform as Platform) : "youtube";
    const age = (AGES as readonly string[]).includes(b.age ?? "") ? (b.age as Age) : "7d";
    const tl = this.timeline(job);
    const totals: Totals = { ...(b.totals_csv?.trim() ? parseTotals(b.totals_csv) : {}), ...(b.totals ?? {}) };
    const retention = b.retention_csv?.trim() ? parseRetention(b.retention_csv, tl?.durationSeconds ?? 30) : null;
    if (!Object.keys(totals).length && !retention) throw new BeeraError("bad_input", "Paste the totals, the retention curve, or both.");
    if (!Object.keys(totals).length) {
      const had = this.metrics.of(id).find((m) => m.platform === platform && m.age === age);
      Object.assign(totals, had?.totals ?? {});
    }
    this.metrics.put({ job_id: id, platform, age, source: "csv import", totals, retention });
    this.refresh(job.game_slug);
    return this.analyse(id, platform);
  }

  /** Every video with numbers, recipe performance, the bandit's suggestions; rewrites learnings.md. */
  overview(game: string, platform: Platform = "youtube", seed = Number(new Date().toISOString().slice(0, 10).replace(/-/g, ""))) {
    const videos = this.metrics.jobsWithNumbers(game, platform).map((id) => this.analyse(id, platform));
    const scored: Scoredrecipe[] = videos.filter((v) => v.score !== null).map((v) => ({ recipe: v.recipe, score: v.score! }));
    const options: Partial<Record<Dimension, readonly string[]>> = {
      kind: KINDS, site: SITES, view: VIEWS,
      hook_type: HOOK_TYPES, structure: STRUCTURES, pacing: ["calm", "steady", "fast"], music_mood: MOODS, // only the lengths the pipeline can make
      length: Object.entries(FORMAT_TIMING).filter(([, t]) => t).map(([f]) => f),
    };
    const suggestions = suggest(scored, options, rng(seed));
    const lines = findings(scored, videos.map((v) => v.drops));
    const text = writeLearnings(this.learningsFile(game), game, lines, suggestions, videos.length);
    const perf: { dimension: string; value: string; n: number; mean: number }[] = [];
    for (const v of scored) for (const [d, val] of Object.entries(v.recipe)) {
      if (!val) continue;
      let p = perf.find((x) => x.dimension === d && x.value === val);
      if (!p) perf.push(p = { dimension: d, value: val, n: 0, mean: 0 });
      p.mean = (p.mean * p.n + v.score) / (p.n + 1);
      p.n++;
    }
    return { game, platform, videos, recipe: perf.sort((a, b) => a.dimension.localeCompare(b.dimension) || b.mean - a.mean),
      suggestions, findings: lines, learnings: text, file: this.learningsFile(game) };
  }

  refresh(game: string) {
    return this.overview(game);
  }

  /** What the idea writer reads: learnings.md, brought up to date first. */
  forIdeas(game: string) {
    if (!this.metrics.jobsWithNumbers(game).length) return learningsFor(this.learningsFile(game));
    try {
      this.refresh(game);
    } catch {
      // the file as it is is still better than nothing
    }
    return learningsFor(this.learningsFile(game));
  }
}
