// Phase 4: ideas written by the language model, the recipe (the creative DNA of a video), and the
// uniqueness gate's verdict. An approved idea becomes a video job; the script stage turns it into the
// Idea shot list (idea.ts) that the later stages follow exactly.
import { z } from "zod";
import { Format } from "./game.ts";
import { SITES } from "./idea.ts";

export const STRUCTURES = ["story", "challenge", "countdown", "before_after", "journey", "loop", "ranking", "build"] as const;
export const HOOK_TYPES = ["danger_reveal", "impossible_build", "countdown", "question", "before_after", "cold_open", "pov", "fail"] as const;
// what kind of video: a story (short ones played in mc_play with story moments, long ones told by a camera in mc_world), or a site built or dug in full (mc_play)
export const KINDS = ["story", "gameplay"] as const;
// how much of a video is the player's own view (worked out from the shot list, for the learning loop)
export const VIEWS = ["first_person", "mixed", "third_person"] as const;
export function viewOf(shots: { start: number; end: number; camera: string }[]): (typeof VIEWS)[number] {
  const all = shots.reduce((n, s) => n + Math.max(0, s.end - s.start), 0);
  const fp = shots.filter((s) => s.camera === "first_person").reduce((n, s) => n + Math.max(0, s.end - s.start), 0);
  const share = all > 0 ? fp / all : 0;
  return share >= 0.6 ? "first_person" : share > 0.15 ? "mixed" : "third_person";
}

// BUILD_SPEC.md section 5: the recipe. The gate compares these between videos.
export const Recipe = z.object({
  kind: z.enum(KINDS).optional(),             // missing: a story (every recipe from before gameplay)
  site: z.enum(SITES).optional(),             // gameplay, and short stories: house or mine
  hook_type: z.enum(HOOK_TYPES),
  structure: z.enum(STRUCTURES),
  opening_shot: z.string().min(2).max(80),
  camera_language: z.string().min(2).max(80),
  pacing: z.enum(["calm", "steady", "fast"]),
  narration_style: z.string().min(2).max(60),
  music_mood: z.string().min(2).max(30),
  grade_preset: z.string().min(2).max(30),
  caption_style: z.string().max(40).default("bold-outline-yellow-active"),
  cta_type: z.string().min(2).max(40),
  thumbnail_style: z.string().min(2).max(60),
  title_pattern: z.string().min(2).max(60),
});
export type Recipe = z.infer<typeof Recipe>;
export const RECIPE_KEYS = Object.keys(Recipe.shape) as (keyof Recipe)[];

export const IdeaDraft = z.object({
  title_lines: z.array(z.string().min(1).max(24)).min(1).max(3),
  hook: z.object({ visual: z.string().min(4).max(240), text: z.string().min(1).max(40), hook_type: z.enum(HOOK_TYPES) }),
  premise: z.string().min(10).max(400),
  beats: z.array(z.object({ text: z.string().min(3).max(240), on_screen: z.string().min(3).max(240) })).min(3).max(10),
  recipe: Recipe,
  why_better: z.string().min(10).max(500),
});
export type IdeaDraft = z.infer<typeof IdeaDraft>;

// what goes around a finished video on each platform (prompts/metadata.md); the metadata stage writes it
export const VideoMetadata = z.object({
  youtube: z.object({
    title: z.string().trim().min(5).max(100),
    description: z.string().trim().min(10).max(5000),
    tags: z.array(z.string().trim().min(1).max(40)).max(15),
    pinned_comment: z.string().trim().max(500).default(""),
  }),
  instagram: z.object({ caption: z.string().trim().min(5).max(2200), hashtags: z.array(z.string().trim().min(2).max(40)).max(30) }),
  facebook: z.object({ title: z.string().trim().min(5).max(100), description: z.string().trim().max(5000) }),
  thumbnail_text: z.array(z.string().trim().min(2).max(30)).min(1).max(3),
});
export type VideoMetadata = z.infer<typeof VideoMetadata>;

// a check done before posting that only warns: you decide on the Approve screen
export const Warning = z.object({ id: z.string(), name: z.string(), ok: z.boolean(), detail: z.string() });
export type Warning = z.infer<typeof Warning>;

export const IDEA_STATUS = ["proposed", "duplicate", "approved", "rejected", "used"] as const;

export const IdeaRecord = z.object({
  id: z.string(),
  game_slug: z.string(),
  batch_job: z.string(),
  format: Format,
  status: z.enum(IDEA_STATUS),
  draft: IdeaDraft,
  // why the gate stopped it, or your reason for rejecting it
  reasons: z.array(z.string()),
  similarity: z.number().nullable(),       // highest similarity to anything earlier, 0..1
  video_job: z.string().nullable(),
  prompt: z.string(),                      // e.g. "ideation@1"
  model: z.string(),
  created_at: z.string(),
});
export type IdeaRecord = z.infer<typeof IdeaRecord>;
