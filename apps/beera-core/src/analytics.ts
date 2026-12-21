// Phase 6, the learning loop (BUILD_SPEC.md section 10):
//   import    the numbers and the retention curve of a published video (YouTube Studio CSV exports now;
//             the platform APIs fill the same tables once Phase 5 connects the accounts)
//   score     each video against its own channel: z-scores against the last 30 videos with numbers
//   drops     where the retention curve falls faster than usual, and the shot, line and label on screen then
//   bandit    Thompson sampling over the recipe: 70% the best-scoring choices, 30% something less tried
//   learnings games/<slug>/learnings.md: Beera's findings with evidence, your own notes kept as you wrote them;
//             the next ideas batch reads it
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Db } from "./db.ts";
import { now } from "./config.ts";
import { BeeraError } from "./errors.ts";

export const PLATFORMS = ["youtube", "instagram", "facebook"] as const;
export const AGES = ["1h", "24h", "72h", "7d", "28d"] as const;
export type Platform = (typeof PLATFORMS)[number];
export type Age = (typeof AGES)[number];

export const LEARN = {
  baseline: 30,          // videos in the channel baseline
  min_baseline: 3,       // fewer than this: no score yet
  drop_min: 0.03,        // a drop loses at least 3 points of audience within one second...
  drop_factor: 2.5,      // ...and at least 2.5x the video's usual loss per second
  explore: 0.3,          // the bandit tries something less tested 30% of the time
  finding_min_n: 2,      // a finding needs at least 2 videos
  finding_min_z: 0.3,    // and a difference of at least 0.3 sigma
};

export type Totals = {
  views?: number; avg_view_duration_s?: number; avg_pct_viewed?: number; likes?: number; shares?: number;
  comments?: number; subscribers?: number; impressions?: number; ctr?: number;
};
export type Point = { x: number; y: number };        // x: 0..1 of the video, y: share of viewers still watching (1 = 100%)

// ---------------------------------------------------------------- CSV
function rows(text: string) {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return [];
  const first = lines[0]!;
  const sep = first.includes("\t") ? "\t" : (first.split(";").length > first.split(",").length ? ";" : ",");
  const cell = (l: string) => {
    const out: string[] = [];
    let cur = "", q = false;
    for (const ch of l) {
      if (ch === '"') q = !q;
      else if (ch === sep && !q) { out.push(cur.trim()); cur = ""; }
      else cur += ch;
    }
    out.push(cur.trim());
    return out;
  };
  return lines.map(cell);
}

/** "1:05", "0:01:05" or "65" seconds. */
export function seconds(v: string) {
  const s = v.trim();
  if (/^\d+(:\d{1,2}){1,2}(\.\d+)?$/.test(s)) return s.split(":").reduce((a, p) => a * 60 + Number(p), 0);
  const n = Number(s.replace(/[^\d.\-]/g, ""));
  return Number.isFinite(n) ? n : NaN;
}

const num = (v: string | undefined) => {
  if (v === undefined) return NaN;
  if (!/\d/.test(v)) return NaN;
  return Number(v.replace(/,/g, "").replace(/[^\d.\-]/g, ""));
};

/**
 * A retention curve from a YouTube Studio export (Audience retention, "Video position" and "Absolute audience
 * retention"), or any two columns of position and share watching. Positions may be percent, a 0..1 ratio or
 * a time; shares may be percent or a 0..1 ratio.
 */
export function parseRetention(text: string, duration: number): Point[] {
  const r = rows(text);
  if (r.length < 3) throw new BeeraError("bad_input", "The retention file needs a header row and at least 2 rows of numbers.");
  const head = r[0]!.map((h) => h.toLowerCase());
  const xi = head.findIndex((h) => /position|elapsed|time|second|moment/.test(h));
  let yi = head.findIndex((h) => /absolute/.test(h) && /retention|watch/.test(h));
  if (yi < 0) yi = head.findIndex((h, i) => i !== xi && /retention|watch|audience|viewers/.test(h) && !/relative/.test(h));
  if (xi < 0 || yi < 0) throw new BeeraError("bad_input", `I could not find the position and retention columns in: ${r[0]!.join(", ")}`);
  const timeLike = r.slice(1).some((c) => /:/.test(c[xi] ?? ""));
  let pts = r.slice(1).map((c) => ({ x: timeLike ? seconds(c[xi] ?? "") : num(c[xi]), y: num(c[yi]) })).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (pts.length < 2) throw new BeeraError("bad_input", "The retention file has fewer than 2 rows of numbers.");
  const maxX = Math.max(...pts.map((p) => p.x)), maxY = Math.max(...pts.map((p) => p.y));
  const xIsTime = timeLike || /second|time/.test(head[xi]!) || (maxX > 100);
  pts = pts.map((p) => ({
    x: xIsTime ? p.x / duration : maxX > 1.0001 ? p.x / 100 : p.x,
    y: maxY > 1.5 ? p.y / 100 : p.y,
  }));
  return pts.filter((p) => p.x >= 0 && p.x <= 1.0001).sort((a, b) => a.x - b.x);
}

const TOTAL_NAMES: [keyof Totals, RegExp][] = [
  ["avg_pct_viewed", /average percentage viewed|avg\.? (%|percent)|percentage viewed/],
  ["avg_view_duration_s", /average view duration|avg\.? (view|watch) (duration|time)|average watch time/],
  ["ctr", /click.?through/],
  ["impressions", /^impressions$|impressions(?! click)/],
  ["subscribers", /subscribers/],
  ["comments", /comment/],
  ["shares", /share/],
  ["likes", /like/],
  ["views", /^views$|^plays$|views|plays/],
];

/** Totals from a YouTube Studio "Totals" export: a header row and one row of values, or name,value rows. */
export function parseTotals(text: string): Totals {
  const r = rows(text);
  const pairs: [string, string][] = [];
  const isNameValue = r.length >= 2 && r.every((c) => c.length === 2) && r.slice(0, 3).some((c) => Number.isFinite(num(c[1])) && !Number.isFinite(num(c[0])));
  if (isNameValue) r.forEach((c) => pairs.push([c[0]!, c[1]!]));
  else {
    const head = r[0] ?? [];
    const val = r.find((c, i) => i > 0 && /^total/i.test(c[0] ?? "")) ?? r[1] ?? [];
    head.forEach((h, i) => pairs.push([h, val[i] ?? ""]));
  }
  const out: Totals = {};
  for (const [name, value] of pairs) {
    const n = name.toLowerCase();
    const key = TOTAL_NAMES.find(([, re]) => re.test(n))?.[0];
    if (!key || out[key] !== undefined) continue;
    const v = key === "avg_view_duration_s" ? seconds(value) : num(value);
    if (Number.isFinite(v)) out[key] = key === "avg_pct_viewed" || key === "ctr" ? (v > 1.0001 ? v : v * 100) : v;
  }
  if (!Object.keys(out).length) throw new BeeraError("bad_input", "I found no views, watch time or percentage viewed in the totals file.");
  return out;
}

// ---------------------------------------------------------------- drops and what was on screen
export type Drop = { start: number; end: number; loss: number; kind: "hook" | "middle" | "ending" };

/** The curve sampled every `step` seconds (straight lines between the points). */
export function resample(pts: Point[], duration: number, step = 0.5) {
  const out: { t: number; y: number }[] = [];
  for (let t = 0; t <= duration + 1e-6; t += step) {
    const x = t / duration;
    let k = pts.findIndex((p) => p.x >= x);
    if (k < 0) k = pts.length - 1;
    const b = pts[k]!, a = pts[Math.max(0, k - 1)]!;
    const y = b.x === a.x ? b.y : a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
    out.push({ t: Number(t.toFixed(3)), y });
  }
  return out;
}

/** Where the audience leaves faster than this video usually loses it (1-second windows, joined when they touch). */
export function findDrops(pts: Point[], duration: number, o = LEARN): Drop[] {
  const s = resample(pts, duration, 0.5);
  const loss: number[] = [];
  for (let i = 0; i + 2 < s.length; i++) loss.push(s[i]!.y - s[i + 2]!.y);            // loss over 1 s
  const sorted = [...loss].map((v) => Math.max(0, v)).sort((a, b) => a - b);
  const usual = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const limit = Math.max(o.drop_min, o.drop_factor * usual);
  const drops: Drop[] = [];
  loss.forEach((v, i) => {
    if (v < limit) return;
    const start = s[i]!.t, end = s[i + 2]!.t;
    const last = drops[drops.length - 1];
    if (last && start <= last.end) {
      last.end = end;
      last.loss = Number((pointAt(s, last.start) - pointAt(s, end)).toFixed(4));
    } else drops.push({ start, end, loss: Number(v.toFixed(4)), kind: "middle" });
  });
  for (const d of drops) d.kind = d.start < 3 ? "hook" : d.end > duration - 1.5 ? "ending" : "middle";
  return drops;
}
const pointAt = (s: { t: number; y: number }[], t: number) => (s.find((p) => p.t >= t - 1e-6) ?? s[s.length - 1]!).y;

type Shot = { start: number; end: number; beat: number; camera: string; subject: string; action: string; time: string };
type Sentence = { i: number; text: string; start: number; end: number; label?: string | null };
export type TimelineLite = { durationSeconds: number; shots: Shot[]; sentences: Sentence[]; endCardAt?: number };

export type Attribution = Drop & {
  at: number; shot: number; beat: number; camera: string; subject: string; action: string; time: string;
  line: string | null; label: string | null; text: string;
};

const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

/** Each drop next to the shot, the line and the label on screen at its steepest moment. */
export function attribute(drops: Drop[], tl: TimelineLite): Attribution[] {
  return drops.map((d) => {
    const at = Number(((d.start + d.end) / 2).toFixed(2));
    const k = Math.max(0, tl.shots.findIndex((s) => at >= s.start && at < s.end));
    const shot = tl.shots[k] ?? tl.shots[tl.shots.length - 1]!;
    const sen = tl.sentences.find((s) => at >= s.start - 0.2 && at <= s.end + 0.35) ?? null;
    const label = tl.sentences.find((s) => s.i === shot.beat)?.label ?? null;
    const onEnd = tl.endCardAt !== undefined && at >= tl.endCardAt;
    const what = onEnd ? "the end card" : `shot ${k + 1}, ${shot.camera.replace("_", " ")} on ${shot.subject} (${shot.action}, ${shot.time})`;
    const text = `drop of ${Math.round(d.loss * 100)}% at ${clock(at)} during ${what}${sen ? `: "${sen.text}"` : ""}${label ? ` [${label}]` : ""}`;
    return { ...d, at, shot: k, beat: shot.beat, camera: shot.camera, subject: shot.subject, action: shot.action, time: shot.time,
      line: sen?.text ?? null, label, text };
  });
}

// ---------------------------------------------------------------- scoring against the channel
export const SCORED = ["avg_pct_viewed", "avg_view_duration_s", "shares_per_view"] as const;
export type Scored = (typeof SCORED)[number];

export const metricOf = (t: Totals, k: Scored) =>
  k === "shares_per_view" ? (t.shares !== undefined && t.views ? t.shares / t.views : undefined) : t[k];

/** z-score of each metric against the baseline videos (at least `min` of them), and their mean. */
export function zScores(mine: Totals, baseline: Totals[], o = LEARN) {
  const z: Partial<Record<Scored, number>> = {};
  for (const k of SCORED) {
    const v = metricOf(mine, k);
    const xs = baseline.map((b) => metricOf(b, k)).filter((x): x is number => x !== undefined && Number.isFinite(x));
    if (v === undefined || xs.length < o.min_baseline) continue;
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1));
    z[k] = Number((sd > 0 ? (v - mean) / sd : 0).toFixed(3));
  }
  const vals = Object.values(z);
  return { z, score: vals.length ? Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(3)) : null, n: baseline.length };
}

// ---------------------------------------------------------------- the bandit over recipes
// kind, site and view tell story videos from gameplay, the house from the mine, the player's view from the camera's
export const DIMENSIONS = ["kind", "site", "view", "hook_type", "pacing", "structure", "music_mood", "length", "thumbnail_style"] as const;
export type Dimension = (typeof DIMENSIONS)[number];
export type Scoredrecipe = { recipe: Partial<Record<Dimension, string>>; score: number };

/** A seeded random number generator, so tests and a given day's suggestions repeat. */
export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 1_000_000) / 1_000_000; };
}
function gauss(r: () => number) {
  const u = Math.max(1e-9, r()), v = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export function armStats(videos: Scoredrecipe[]) {
  const arms: Record<string, Record<string, number[]>> = {};
  for (const v of videos) for (const d of DIMENSIONS) {
    const val = v.recipe[d];
    if (!val) continue;
    ((arms[d] ??= {})[val] ??= []).push(v.score);
  }
  return arms;
}

export type Suggestion = { dimension: Dimension; value: string; mode: "exploit" | "explore"; n: number; mean: number | null };

/** Thompson sampling: each choice's score is drawn from N(mean, 1/sqrt(n+1)) (prior 0); 30% of the time the least-tried choice. */
export function suggest(videos: Scoredrecipe[], options: Partial<Record<Dimension, readonly string[]>>, r: () => number, o = LEARN): Suggestion[] {
  const arms = armStats(videos);
  const out: Suggestion[] = [];
  for (const d of DIMENSIONS) {
    const values = [...new Set([...(options[d] ?? []), ...Object.keys(arms[d] ?? {})])];
    if (!values.length) continue;
    const stat = (v: string) => {
      const xs = arms[d]?.[v] ?? [];
      return { n: xs.length, sum: xs.reduce((a, b) => a + b, 0) };
    };
    if (r() < o.explore) {
      const least = [...values].sort((a, b) => stat(a).n - stat(b).n || a.localeCompare(b));
      const pick = least[Math.floor(r() * Math.min(3, least.length))]!;
      const s = stat(pick);
      out.push({ dimension: d, value: pick, mode: "explore", n: s.n, mean: s.n ? Number((s.sum / s.n).toFixed(3)) : null });
      continue;
    }
    let best = { v: values[0]!, draw: -Infinity };
    for (const v of values) {
      const s = stat(v);
      const draw = s.sum / (s.n + 1) + gauss(r) / Math.sqrt(s.n + 1);
      if (draw > best.draw) best = { v, draw };
    }
    const s = stat(best.v);
    // a choice with no scores yet is a test, not the best so far
    out.push({ dimension: d, value: best.v, mode: s.n ? "exploit" : "explore", n: s.n, mean: s.n ? Number((s.sum / s.n).toFixed(3)) : null });
  }
  return out;
}

// ---------------------------------------------------------------- findings and the learnings file
const DIM_WORD: Record<Dimension, string> = {
  hook_type: "hooks", pacing: "pacing", structure: "structure", music_mood: "music", length: "length", thumbnail_style: "thumbnails",
  kind: "videos", site: "gameplay videos", view: "view",
};
const DIM_NOTE: Partial<Record<Dimension, string>> = { site: " (gameplay only)" };

export function findings(videos: Scoredrecipe[], drops: Attribution[][], o = LEARN): string[] {
  const out: { line: string; weight: number }[] = [];
  const arms = armStats(videos);
  for (const d of DIMENSIONS) {
    for (const [v, xs] of Object.entries(arms[d] ?? {})) {
      if (xs.length < o.finding_min_n) continue;
      const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
      if (Math.abs(mean) < o.finding_min_z) continue;
      out.push({ line: `${v.replace(/_/g, " ")} ${DIM_WORD[d]} ${mean > 0 ? "beat" : "trail"} the channel average: ${mean > 0 ? "+" : ""}${mean.toFixed(1)}σ, n=${xs.length}`, weight: Math.abs(mean) * Math.sqrt(xs.length) });
    }
  }
  // where people leave, by camera move and by part of the video
  const all = drops.flat().filter((d) => d.kind !== "ending");
  const byCam: Record<string, number[]> = {};
  for (const d of all) (byCam[d.camera] ??= []).push(d.loss);
  const vids = drops.filter((x) => x.length).length;
  for (const [cam, ls] of Object.entries(byCam)) {
    if (ls.length < o.finding_min_n) continue;
    const avg = ls.reduce((a, b) => a + b, 0) / ls.length;
    out.push({ line: `viewers leave during ${cam.replace("_", " ")} shots: ${ls.length} drops in ${vids} videos, ${Math.round(avg * 100)}% on average`, weight: ls.length * avg * 10 });
  }
  const hooks = all.filter((d) => d.kind === "hook");
  if (hooks.length >= o.finding_min_n) {
    out.push({ line: `the first 3 seconds lose viewers in ${hooks.length} videos: show the danger or the goal in the first second`, weight: hooks.length });
  }
  return out.sort((a, b) => b.weight - a.weight).map((x) => x.line);
}

export const NOTES_HEADING = "## Your notes";
const MINE = "## Beera's findings";

/** Rewrites Beera's part of learnings.md and keeps your notes exactly as you wrote them. */
export function writeLearnings(file: string, game: string, lines: string[], suggestions: Suggestion[], videos: number) {
  const old = existsSync(file) ? readFileSync(file, "utf8").replace(/\r\n/g, "\n") : "";
  const i = old.indexOf(NOTES_HEADING);
  const notes = i >= 0 ? old.slice(i).trimEnd() : `${NOTES_HEADING}\n\nAnything you write under this heading stays; Beera never changes it.`;
  const body = [
    `# What we have learned about ${game} videos`,
    "",
    `${MINE} (updated ${now().slice(0, 10)}, from ${videos} video${videos === 1 ? "" : "s"} with numbers)`,
    "",
    ...(lines.length ? lines.map((l) => `- ${l}`) : ["- Not enough numbers yet. Findings need scored videos (4 or more with numbers), and at least 2 of them sharing a choice."]),
    "",
    "## Suggested for the next batch",
    "",
    ...(suggestions.length ? suggestions.map((s) => `- ${s.dimension}${DIM_NOTE[s.dimension] ?? ""}: ${s.value} (${s.mode === "exploit" ? "best so far" : s.n ? "worth testing" : "not tried yet"}${s.n ? `, n=${s.n}, ${s.mean! > 0 ? "+" : ""}${s.mean!.toFixed(1)}σ` : ""})`)
      : ["- Nothing yet."]),
    "",
    notes,
    "",
  ].join("\n");
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, body);
  return body;
}

/** The part of learnings.md the idea writer gets: everything, or a plain "none yet". */
export function learningsFor(file: string) {
  if (!existsSync(file)) return "None yet: no published video has numbers.";
  return readFileSync(file, "utf8").replace(/\r\n/g, "\n").replace(/^# .*\n+/, "").trim();
}

// ---------------------------------------------------------------- storage
export type MetricRow = { job_id: string; platform: Platform; age: Age; at: string; source: string; totals: Totals; retention: Point[] | null };

export class MetricStore {
  private db: Db;
  constructor(db: Db) {
    this.db = db;
  }
  private get sql() {
    return this.db.$client;
  }

  put(r: Omit<MetricRow, "at">) {
    this.sql.prepare(`INSERT INTO metrics (job_id, platform, age, at, source, totals_json, retention_json) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(job_id, platform, age) DO UPDATE SET at = excluded.at, source = excluded.source,
      totals_json = excluded.totals_json, retention_json = COALESCE(excluded.retention_json, metrics.retention_json)`)
      .run(r.job_id, r.platform, r.age, now(), r.source, JSON.stringify(r.totals), r.retention ? JSON.stringify(r.retention) : null);
  }

  of(jobId: string): MetricRow[] {
    const rs = this.sql.prepare("SELECT * FROM metrics WHERE job_id = ? ORDER BY platform, at").all(jobId) as
      { job_id: string; platform: Platform; age: Age; at: string; source: string; totals_json: string; retention_json: string | null }[];
    return rs.map((x) => ({ job_id: x.job_id, platform: x.platform, age: x.age, at: x.at, source: x.source,
      totals: JSON.parse(x.totals_json), retention: x.retention_json ? JSON.parse(x.retention_json) : null }));
  }

  /** The row a score uses: the 7-day numbers when there are some (final), else the newest (early signal). */
  best(jobId: string, platform: Platform = "youtube"): MetricRow | null {
    const mine = this.of(jobId).filter((m) => m.platform === platform);
    const order: Age[] = ["7d", "28d", "72h", "24h", "1h"];
    return order.map((a) => mine.find((m) => m.age === a)).find(Boolean) ?? null;
  }

  /** Jobs of a game that have numbers, newest first. */
  jobsWithNumbers(game: string, platform: Platform = "youtube", limit = 200): string[] {
    return (this.sql.prepare(`SELECT m.job_id FROM metrics m JOIN jobs j ON j.id = m.job_id WHERE j.game_slug = ? AND m.platform = ?
      GROUP BY m.job_id ORDER BY MAX(j.created_at) DESC LIMIT ?`).all(game, platform, limit) as { job_id: string }[]).map((r) => r.job_id);
  }
}
