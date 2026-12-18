// Phase 4: ideas written by the language model, the recipe (the creative DNA of a video), and the
// uniqueness gate's verdict. An approved idea becomes a video job; the script stage turns it into the
// Idea shot list (idea.ts) that the later stages follow exactly.
import { z } from "zod";
import { Format } from "./game.ts";

export const STRUCTURES = ["story", "challenge", "countdown", "before_after", "journey", "loop", "ranking", "build"] as const;
export const HOOK_TYPES = ["danger_reveal", "impossible_build", "countdown", "question", "before_after", "cold_open", "pov", "fail"] as const;

// BUILD_SPEC.md section 5: the recipe. The gate compares these between videos.
export const Recipe = z.object({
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
