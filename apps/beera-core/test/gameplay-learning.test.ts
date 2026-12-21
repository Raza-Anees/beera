// Step 2 of getting better every day: the learning loop and the ideas writer know story from gameplay.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { EXAMPLE_IDEA, Idea, IdeaDraft, viewOf } from "@beera/shared";
import { findings, rng, suggest, type Scoredrecipe } from "../src/analytics.ts";
import { kindRules, kindsText, shotListProblems } from "../src/creative.ts";
import { recipeChanges } from "../src/uniqueness.ts";

const read = (f: string) => JSON.parse(readFileSync(path.resolve(import.meta.dirname, "../../../scripts/ideas", f), "utf8"));

describe("whose view a video is", () => {
  it("goes by the share of time in first person", () => {
    expect(viewOf([{ start: 0, end: 8, camera: "first_person" }, { start: 8, end: 10, camera: "orbit" }])).toBe("first_person");
    expect(viewOf([{ start: 0, end: 4, camera: "first_person" }, { start: 4, end: 10, camera: "orbit" }])).toBe("mixed");
    expect(viewOf([{ start: 0, end: 10, camera: "orbit" }])).toBe("third_person");
    expect(viewOf([])).toBe("third_person");
  });
});

describe("the bandit and the findings", () => {
  const videos: Scoredrecipe[] = [
    { recipe: { kind: "gameplay", site: "house", view: "first_person" }, score: 0.9 },
    { recipe: { kind: "gameplay", site: "mine", view: "first_person" }, score: 0.7 },
    { recipe: { kind: "story", view: "third_person" }, score: -0.6 },
    { recipe: { kind: "story", view: "third_person" }, score: -0.8 },
  ];
  it("suggests a kind, a site and a view", () => {
    const s = suggest(videos, { kind: ["story", "gameplay"], site: ["house", "mine"], view: ["first_person", "mixed", "third_person"] }, rng(3), { explore: 0, finding_min_n: 2, finding_min_z: 0.3 } as never);
    expect(s.map((x) => x.dimension).slice(0, 3)).toEqual(["kind", "site", "view"]);
    expect(s[0]!.value).toBe("gameplay");
  });
  it("says when gameplay beats stories", () => {
    const f = findings(videos, []).join("\n");
    expect(f).toMatch(/gameplay videos beat the channel average/);
    expect(f).toMatch(/story videos trail the channel average/);
    expect(f).toMatch(/first person view beat/);
  });
});

describe("the ideas writer", () => {
  it("offers gameplay for shorts only", () => {
    expect(kindsText("short_60")).toMatch(/about a third gameplay/);
    expect(kindsText("short_60")).toMatch(/tree → table → foundation/);
    expect(kindsText("long")).toMatch(/story ideas only/);
  });
  it("gives the shot-list writer the kind's rules", () => {
    expect(kindRules("story")).toMatch(/mc_world/);
    expect(kindRules("gameplay", "mine")).toMatch(/"site": "mine".*entrance, stairs, coal/);
  });
  it("checks the shot list against the idea's kind", () => {
    const house = Idea.parse(read("one-day-house.json"));
    expect(shotListProblems(house, "short_60", { kind: "gameplay", site: "house" })).toEqual([]);
    expect(shotListProblems(house, "short_60", { kind: "gameplay", site: "mine" }).join(" ")).toMatch(/set "site": "mine"/);
    expect(shotListProblems(house, "short_60", { kind: "story" }).join(" ")).toMatch(/mc_world/);
    expect(shotListProblems(Idea.parse(EXAMPLE_IDEA), "short_30", { kind: "gameplay", site: "house" }).join(" ")).toMatch(/mc_play/);
    const missing = structuredClone(read("one-day-house.json"));
    delete missing.beats[5].shots[0].part;                  // no roof
    expect(shotListProblems(Idea.parse(missing), "short_60", { kind: "gameplay", site: "house" }).join(" ")).toMatch(/every part of the house/);
  });
  it("counts story or gameplay as a change between ideas, and old recipes as stories", () => {
    const base = { hook_type: "pov", structure: "build", opening_shot: "a tree", camera_language: "first person", pacing: "steady",
      narration_style: "player", music_mood: "warm", grade_preset: "vivid", cta_type: "ask", thumbnail_style: "big text", title_pattern: "ONE X" };
    const old = IdeaDraft.shape.recipe.parse(base);
    expect(recipeChanges(old, IdeaDraft.shape.recipe.parse({ ...base, kind: "story" }))).toEqual([]);
    expect(recipeChanges(old, IdeaDraft.shape.recipe.parse({ ...base, kind: "gameplay", site: "house" }))).toEqual(["kind", "site"]);
  });
});
