// Phase 4: the uniqueness gate's rules, without a language model.
import { describe, expect, it } from "vitest";
import type { IdeaDraft, Recipe } from "@beera/shared";
import { closestTitle, gateReasons, hamming, phash, recipeChanges, titleSimilarity, type Past } from "../src/uniqueness.ts";
import { cosine, parseJsonAnswer } from "../src/llm.ts";

const recipe: Recipe = {
  hook_type: "danger_reveal", structure: "story", opening_shot: "close on Steve", camera_language: "push ins and low angles",
  pacing: "fast", narration_style: "warm storyteller", music_mood: "tense", grade_preset: "vivid", caption_style: "bold-outline-yellow-active",
  cta_type: "follow for part 2", thumbnail_style: "face plus big words", title_pattern: "ONE X. ONE Y.",
};
const draft = (r: Partial<Recipe> = {}): IdeaDraft => ({
  title_lines: ["THE LAST", "TORCH"], hook: { visual: "Steve holds one torch as the sun sets", text: "ONE TORCH LEFT", hook_type: r.hook_type ?? "danger_reveal" },
  premise: "Steve has one torch and one night to get home.", beats: [{ text: "Steve had one torch left.", on_screen: "close on Steve" },
    { text: "Gary was not far behind.", on_screen: "zombie walks" }, { text: "He made it home.", on_screen: "dawn" }],
  recipe: { ...recipe, ...r }, why_better: "Danger hooks held viewers longer last week.",
});
const past = (title: string, r: Partial<Recipe> | null, created_at: string, vec?: number[]): Past =>
  ({ id: title, title, text: title, recipe: r ? { ...recipe, ...r } : null, created_at, vec });

describe("uniqueness gate", () => {
  it("passes an idea that differs enough from everything before", () => {
    const g = gateReasons(draft({ hook_type: "countdown" }), [1, 0, 0], [
      past("Creeper Party", { hook_type: "question", structure: "challenge", pacing: "steady", music_mood: "funny", grade_preset: "warm" }, "2026-12-10", [0, 1, 0]),
    ]);
    expect(g.reasons).toEqual([]);
    expect(g.similarity).toBe(0);
  });

  it("turns away a near-duplicate, with the reason and the closest title", () => {
    const g = gateReasons(draft({ hook_type: "countdown" }), [1, 0.1, 0], [past("The Last Torch", null, "2026-12-10", [1, 0.12, 0])]);
    expect(g.reasons[0]).toMatch(/Too close to "The Last Torch" \(similarity 1\.00/);
    expect(g.closest).toBe("The Last Torch");
  });

  it("turns away a recipe that changes fewer than 3 things", () => {
    const g = gateReasons(draft({ hook_type: "countdown", pacing: "steady" }), null, [past("Night Walk", { hook_type: "question" }, "2026-12-11")]);
    expect(g.reasons.some((r) => /changes only 2 thing\(s\) against "Night Walk" \(hook_type, pacing\)/.test(r))).toBe(true);
  });

  it("turns away the same hook type as either of the last 2 videos, but not the third", () => {
    const list = [
      past("A", { hook_type: "question", structure: "loop", pacing: "calm", music_mood: "x" }, "2026-12-12"),
      past("B", { hook_type: "countdown", structure: "loop", pacing: "calm", music_mood: "y" }, "2026-12-11"),
      past("C", { hook_type: "pov", structure: "loop", pacing: "calm", music_mood: "z" }, "2026-12-10"),
    ];
    expect(gateReasons(draft({ hook_type: "countdown" }), null, list).reasons.join(" ")).toMatch(/Same hook type \(countdown\) as "B"/);
    expect(gateReasons(draft({ hook_type: "pov" }), null, list).reasons.join(" ")).not.toMatch(/Same hook type/);
  });

  it("turns away a title that leans on a worn-out word, but not a common one", () => {
    const list = ["THE TORCH TRICK", "ONE TORCH LEFT", "TORCHES AT NIGHT", "THE LAST DOOR", "A NEW DAY"].map((t, i) => past(t, null, `2026-12-1${i}`));
    const g = gateReasons(draft({ hook_type: "countdown" }), null, list);            // "THE LAST TORCH": torch is in 3 of them
    expect(g.reasons.join(" ")).toMatch(/leans on "torch"/);
    const fresh = { ...draft({ hook_type: "countdown" }), title_lines: ["THE LAST", "NIGHT"] };
    expect(gateReasons(fresh, null, list).reasons.join(" ")).not.toMatch(/leans on/);   // "last" twice, "night" is common
    const old = list.map((p, i) => ({ ...p, created_at: `2026-11-0${i}` }));
    const newer = Array.from({ length: 15 }, (_, i) => past(`STORY ${i} OF MANY`, null, `2026-12-${10 + i}`));
    expect(gateReasons(draft({ hook_type: "countdown" }), null, [...old, ...newer]).reasons.join(" ")).not.toMatch(/leans on/);   // only the last 15 count
  });

  it("counts recipe changes without caring about case or punctuation", () => {
    expect(recipeChanges(recipe, { ...recipe, opening_shot: "Close on Steve!", pacing: "steady" })).toEqual(["pacing"]);
  });
});

describe("titles and thumbnails", () => {
  it("finds a near-duplicate title", () => {
    expect(titleSimilarity("The Last Torch", "the last torch!")).toBe(1);
    expect(titleSimilarity("The Last Torch", "Gary Learns to Swim")).toBe(0);
    expect(closestTitle("The Last Torch Part 2", ["Creeper Party", "The Last Torch"]).title).toBe("The Last Torch");
  });

  it("gives the same picture the same hash, a changed picture a far one", () => {
    const img = new Uint8Array(1024).map((_, i) => ((i % 32) * 8 + Math.floor(i / 32) * 2) % 256);
    const flipped = img.map((v) => 255 - v);
    const same = phash(img);
    expect(hamming(same, phash(img.slice()))).toBe(0);
    expect(hamming(same, phash(img.map((v) => Math.min(255, v + 3))))).toBeLessThanOrEqual(2);
    expect(hamming(same, phash(flipped))).toBeGreaterThan(30);
  });

  it("reads a model's JSON even inside a fence or after a sentence", () => {
    expect(parseJsonAnswer('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseJsonAnswer('Here you go: {"a":[1,2]} hope it helps')).toEqual({ a: [1, 2] });
    expect(() => parseJsonAnswer("no json here")).toThrow(/not valid JSON/);
    expect(cosine([1, 0], [0, 1])).toBe(0);
  });
});
