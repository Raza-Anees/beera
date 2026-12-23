// Step 2 of getting better every day: the learning loop and the ideas writer know story from gameplay.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { EXAMPLE_IDEA, EXAMPLE_PLAYED, Idea, IdeaDraft, viewOf } from "@beera/shared";
import { findings, rng, suggest, type Scoredrecipe } from "../src/analytics.ts";
import { fillKind, guessSite, keepTitle, wrapLines, kindRules, kindsText, shotListProblems } from "../src/creative.ts";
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
    expect(kindRules("story", undefined, "long")).toMatch(/mc_world/);              // long stories are still told by a camera
    expect(kindRules("story")).toMatch(/"template": "mc_play".*\n.*"fight"/);         // short ones are played
    expect(kindRules("story", "mine")).toMatch(/Only "eat" works in the mine/);
    expect(kindsText("short_60")).toMatch(/told by PLAYING/);
    expect(kindsText("long")).not.toMatch(/told by PLAYING/);
    expect(kindRules("gameplay", "mine")).toMatch(/"site": "mine".*entrance, stairs, coal/);
  });
  it("checks the shot list against the idea's kind", () => {
    const house = Idea.parse(read("one-day-house.json"));
    expect(shotListProblems(house, "short_60", { kind: "gameplay", site: "house" })).toEqual([]);
    expect(shotListProblems(house, "short_60", { kind: "gameplay", site: "mine" }).join(" ")).toMatch(/set "site": "mine"/);
    expect(shotListProblems(house, "short_60", { kind: "story" }).join(" ")).toMatch(/at least one moment/);
    expect(shotListProblems(house, "long", { kind: "story" }).join(" ")).toMatch(/mc_world/);
    expect(shotListProblems(Idea.parse(EXAMPLE_IDEA), "short_30", { kind: "story" }).join(" ")).toMatch(/told by playing: set "template": "mc_play"/);
    expect(shotListProblems(Idea.parse(EXAMPLE_PLAYED), "short_30", { kind: "story", site: "house" })).toEqual([]);
    expect(shotListProblems(Idea.parse(EXAMPLE_IDEA), "short_30", { kind: "gameplay", site: "house" }).join(" ")).toMatch(/mc_play/);
    const missing = structuredClone(read("one-day-house.json"));
    delete missing.beats[5].shots[0].part;                  // no roof
    expect(shotListProblems(Idea.parse(missing), "short_60", { kind: "gameplay", site: "house" }).join(" ")).toMatch(/every part of the house/);
  });
  it("fills in the template and site the kind decides, which a small model leaves out", () => {
    const raw = { title: ["X"], beats: [{ text: "a", shots: [{ camera: "first_person", moment: "eat" }] }] };
    expect(fillKind(raw, { kind: "story", site: "mine" }, "short_60")).toMatchObject({ template: "mc_play", site: "mine" });
    expect(fillKind(raw, { kind: "story", site: "house" }, "short_60")).toMatchObject({ template: "mc_play", site: "house", built: true });
    const building = { beats: [{ text: "a", shots: [{ part: "walls" }] }] };
    expect(fillKind(building, { kind: "story", site: "house" }, "short_60")).not.toHaveProperty("built");
    expect(fillKind({ ...raw, template: "mc_play" }, { kind: "story" }, "long")).toMatchObject({ template: "mc_world" });
    expect(fillKind(raw, { kind: "gameplay", site: "house" }, "short_30")).toMatchObject({ template: "mc_play" });
    const fight = { beats: [{ text: "a", shots: [{ camera: "first_person", moment: "fight", time: "day" }, { moment: "hurt", subject: "steve", time: "night" }] }] };
    expect((fillKind(fight, { kind: "story", site: "house" }, "short_60") as any).beats[0].shots).toMatchObject([
      { subject: "zombie", time: "sunset" }, { subject: "zombie", time: "night" }]);
    expect(kindRules("story")).toMatch(/A correct example.*"moment":"fight"/s);
    expect(kindRules("story", "mine")).toMatch(/A correct example.*"site":"mine"/s);
    const many = structuredClone(EXAMPLE_PLAYED) as any;
    many.beats[0].shots[0].moment = "eat";                                   // 5 moments: too many
    expect(shotListProblems(Idea.parse(many), "short_30", { kind: "story", site: "house" }).join(" ")).toMatch(/5 moments is too many/);
    const twice = structuredClone(EXAMPLE_PLAYED) as any;
    twice.beats[3] = { text: "Another zombie comes out of the dark and gets me again.",            // hit twice: fine
      shots: [{ camera: "first_person", subject: "zombie", time: "sunset", moment: "hurt" }] };
    expect(shotListProblems(Idea.parse(twice), "short_30", { kind: "story", site: "house" }).join(" ")).not.toMatch(/moment/);
  });
  it("puts back a title the model cut off, split into lines that fit", () => {
    expect(wrapLines("THE FIVE MINUTE HOUSE")).toEqual(["THE FIVE MINUTE", "HOUSE"]);
    expect(keepTitle({ title: ["THE FIVE MINUTE HO"] }, ["THE FIVE MINUTE HOUSE"])).toEqual({ title: ["THE FIVE MINUTE", "HOUSE"] });
    expect(keepTitle({ title: ["A NEW", "TITLE"] }, ["THE FIVE MINUTE HOUSE"])).toEqual({ title: ["A NEW", "TITLE"] });   // its own title stays
    expect(wrapLines("SUPERCALIFRAGILISTICEXPIALIDOCIOUS")).toBeNull();
  });
  it("guesses the site of a story that does not say", () => {
    const d = (premise: string) => ({ premise, hook: { visual: "", text: "", hook_type: "pov" }, beats: [] }) as unknown as IdeaDraft;
    expect(guessSite(d("Steve digs for diamonds with one pickaxe."))).toBe("mine");
    expect(guessSite(d("Steve has five minutes to build a house before dark."))).toBe("house");
  });
  it("keeps a played story honest and playable", () => {
    const want = { kind: "story", site: "house" } as const;
    const said = (i: number, text: string) => { const x = structuredClone(EXAMPLE_PLAYED) as any; x.beats[i].text = text; return Idea.parse(x); };
    expect(shotListProblems(said(0, "The sun is going down. I eat a loaf of bread by the door."), "short_30", want).join(" ")).toMatch(/needs an eat moment/);
    expect(shotListProblems(said(3, "I'm starving, so I grab my sword and hit it hard again."), "short_30", want).join(" ")).toMatch(/needs a fight moment/);
    expect(shotListProblems(said(0, "A zombie is out there somewhere, I can feel it."), "short_30", want).join(" ")).toMatch(/names a zombie/);
    expect(shotListProblems(said(2, "Sword out. It falls."), "short_30", want).join(" ")).toMatch(/"fight" needs about 12 words/);
    // the model's FIVE MINUTE HOUSE: a fight on "lights a torch", a screen label, and "Steve" for the player
    expect(shotListProblems(said(2, "The clock hits zero. I light a torch and wait for the night."), "short_30", want).join(" ")).toMatch(/plays "fight" but its narration doesn't say so/);
    expect(shotListProblems(said(0, "The sun sets. Text: 5 MINUTES LEFT."), "short_30", want).join(" ")).toMatch(/screen label/);
    expect(shotListProblems(said(0, "Steve stands in front of an empty field at sunset."), "short_30", want).join(" ")).toMatch(/the player talking: "I", not "Steve"/);
    const bad = structuredClone(EXAMPLE_PLAYED) as any;
    bad.built = false;                                                        // no door to hide behind
    expect(Idea.safeParse(bad).error?.issues.map((x) => x.message).join(" ")).toMatch(/hide needs the door/);
    bad.built = true; bad.beats[0].shots[0].part = "walls";                    // a built house is not built again
    expect(Idea.safeParse(bad).error?.issues.map((x) => x.message).join(" ")).toMatch(/already built/);
    const late = structuredClone(EXAMPLE_PLAYED) as any;
    late.beats[5].shots[0].moment = "hurt";                                   // after hiding he opens the door and steps out
    expect(Idea.safeParse(late).success).toBe(true);
    const world = structuredClone(EXAMPLE_IDEA) as any;
    world.beats[0].shots[0].moment = "eat";
    expect(Idea.safeParse(world).error?.issues.map((x) => x.message).join(" ")).toMatch(/moments need the mc_play template/);
  });
  it("counts story or gameplay as a change between ideas, and old recipes as stories", () => {
    const base = { hook_type: "pov", structure: "build", opening_shot: "a tree", camera_language: "first person", pacing: "steady",
      narration_style: "player", music_mood: "warm", grade_preset: "vivid", cta_type: "ask", thumbnail_style: "big text", title_pattern: "ONE X" };
    const old = IdeaDraft.shape.recipe.parse(base);
    expect(recipeChanges(old, IdeaDraft.shape.recipe.parse({ ...base, kind: "story" }))).toEqual([]);
    expect(recipeChanges(old, IdeaDraft.shape.recipe.parse({ ...base, kind: "gameplay", site: "house" }))).toEqual(["kind", "site"]);
  });
});
