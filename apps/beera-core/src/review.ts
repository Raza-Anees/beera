// The approval queue (Phase 3): what a finished video is made of (its recipe), and how it differs from
// the last five videos of the same game. Phase 4 replaces these hand-read fields with the full
// recipe record from BUILD_SPEC.md section 5 and feeds your notes into the next ideas.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { Idea, type Job } from "@beera/shared";
import { stageDir } from "./runner.ts";

export type Recipe = Record<string, string>;

const uniq = (xs: string[]) => [...new Set(xs)].sort().join(", ");
const bucket = (n: number, steps: number[]) => {
  const i = steps.findIndex((s) => n <= s);
  return i === -1 ? `more than ${steps[steps.length - 1]}` : `up to ${steps[i]}`;
};

export function recipeOf(job: Job, idea: Idea): Recipe {
  const shots = idea.beats.flatMap((b) => b.shots);
  const words = idea.beats.reduce((n, b) => n + b.text.split(/\s+/).filter(Boolean).length, 0);
  const cuts = shots.length;
  return {
    format: job.format,
    template: idea.template,
    mood: idea.mood,
    look: idea.look,
    voice: `${idea.voice} at ${idea.voice_speed}x`,
    beats: String(idea.beats.length),
    shots: bucket(cuts, [6, 9, 12, 16]),
    opening_shot: `${shots[0]?.camera ?? "?"} on ${shots[0]?.subject ?? "?"}`,
    cameras: uniq(shots.map((s) => s.camera)),
    subjects: uniq(shots.map((s) => s.subject)),
    time_of_day: uniq(shots.map((s) => s.time)),
    weather: uniq(shots.map((s) => s.weather)),
    words: bucket(words, [50, 70, 90, 120, 160]),
    labels: String(idea.beats.filter((b) => b.label).length),
  };
}

export function readIdea(job: Job): Idea | null {
  const s = job.stages.find((x) => x.name === "script");
  if (!s) return null;
  const f = path.join(stageDir(job.folder, s.idx, s.name), "idea.json");
  if (!existsSync(f)) return null;
  const r = Idea.safeParse(JSON.parse(readFileSync(f, "utf8")));
  return r.success ? r.data : null;
}

export const LABELS: Record<string, string> = {
  format: "Format", template: "Scene template", mood: "Music mood", look: "Colour look", voice: "Voice",
  beats: "Beats", shots: "Number of shots", opening_shot: "Opening shot", cameras: "Camera moves",
  subjects: "Who is on screen", time_of_day: "Time of day", weather: "Weather", words: "Narration length", labels: "On-screen labels",
};

/** For each earlier video: which recipe fields changed. Fewer than 3 changes is flagged (spec section 7, stage 2). */
export function compare(job: Job, earlier: Job[]) {
  const idea = readIdea(job);
  if (!idea) return { recipe: null, labels: LABELS, others: [] };
  const recipe = recipeOf(job, idea);
  const others = earlier.flatMap((o) => {
    const oi = readIdea(o);
    if (!oi) return [];
    const r = recipeOf(o, oi);
    const changed = Object.keys(recipe).filter((k) => recipe[k] !== r[k]);
    const same = Object.keys(recipe).filter((k) => recipe[k] === r[k]);
    return [{ id: o.id, title: o.title, finished_at: o.finished_at, review: o.review.status, changed, same, too_similar: changed.length < 3 }];
  });
  return { recipe, labels: LABELS, others };
}
