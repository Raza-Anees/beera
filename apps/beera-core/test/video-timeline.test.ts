import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { EXAMPLE_IDEA, Idea, maxWords, minWords, wordCount } from "@beera/shared";
import { buildTimeline, safeZoneProblems, toSrt, wordTime, type VoiceResult } from "../src/stages/video/timeline.ts";
// @ts-expect-error plain JavaScript shared with the Remotion project
import { layout, textBoxes } from "../../../remotion/src/layout.js";

/** A pretend voice result: each beat starts 4 s after the last, each word takes 0.3 s. */
function fakeVoice(idea: Idea, start = 1.3, gap = 0.5): VoiceResult {
  const sentences: VoiceResult["sentences"] = [];
  const words: VoiceResult["words"] = [];
  let t = start;
  idea.beats.forEach((b, i) => {
    const s0 = t;
    for (const w of b.text.split(/\s+/)) {
      words.push({ text: w, start: t, end: t + 0.28, si: i });
      t += 0.3;
    }
    sentences.push({ i, text: b.text, start: s0, end: t, label: b.label ?? null });
    t += gap;
  });
  return { sentences, words, check: { matchRatio: 1, problems: [] } };
}

describe("the idea", () => {
  it("accepts the example and fills in defaults", () => {
    const idea = Idea.parse(EXAMPLE_IDEA);
    expect(idea.template).toBe("mc_world");
    expect(idea.beats[0]!.shots[0]!.weather).toBe("clear");
    expect(wordCount(idea)).toBeLessThanOrEqual(maxWords("short_30", idea.beats.length));
  });

  it("needs the word a second shot starts on, and that word must be in the line", () => {
    const base = structuredClone(EXAMPLE_IDEA) as any;
    base.beats[0].shots.push({ camera: "close" });
    expect(Idea.safeParse(base).success).toBe(false);
    base.beats[0].shots[1].at = "banana";
    const r = Idea.safeParse(base);
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toContain("banana");
    base.beats[0].shots[1].at = "torch";
    expect(Idea.safeParse(base).success).toBe(true);
  });

  it("rejects a thumbnail beat that does not exist", () => {
    expect(Idea.safeParse({ ...EXAMPLE_IDEA, thumb_beat: 99 }).success).toBe(false);
  });

  it("knows roughly how many words fit", () => {
    expect(maxWords("short_30", 6)).toBeGreaterThan(70);
    expect(maxWords("short_30", 6)).toBeLessThan(maxWords("short_60", 6));
    // a long video (Phase 8) has a floor as well as a ceiling; shorts have no floor
    expect(minWords("long")).toBeGreaterThan(900);
    expect(maxWords("long", 40)).toBeGreaterThan(minWords("long") * 2);
    expect(minWords("short_60")).toBe(0);
  });
});

describe("the timeline", () => {
  const idea = Idea.parse(EXAMPLE_IDEA);
  const voice = fakeVoice(idea);
  const tl = buildTimeline(idea, "short_30", voice);

  it("covers the whole video with shots, in order, with no gaps", () => {
    expect(tl.shots[0]!.start).toBe(0);
    expect(tl.shots[tl.shots.length - 1]!.end).toBeCloseTo(tl.durationSeconds, 3);
    for (let k = 1; k < tl.shots.length; k++) expect(tl.shots[k]!.start).toBeCloseTo(tl.shots[k - 1]!.end, 3);
  });

  it("cuts a second shot on its word", () => {
    const gary = wordTime(voice.words, 2, "Gary")!;
    const low = tl.shots.find((s) => s.camera === "low")!;
    expect(low.subject).toBe("zombie");
    expect(low.start).toBeCloseTo(gary - 0.05, 3);
  });

  it("puts sound cues on their words", () => {
    const groan = tl.events.find((e) => e.type === "groan")!;
    expect(groan.t).toBeCloseTo(wordTime(voice.words, 2, "Gary")!, 3);
    expect(tl.events.map((e) => e.t)).toEqual([...tl.events.map((e) => e.t)].sort((a, b) => a - b));
  });

  it("ends the video a little after the last word, within the format's limits", () => {
    const last = voice.sentences[voice.sentences.length - 1]!.end;
    expect(tl.durationSeconds).toBeGreaterThanOrEqual(25);
    expect(tl.durationSeconds).toBeLessThanOrEqual(35);
    expect(tl.durationSeconds).toBeGreaterThanOrEqual(Math.min(35, last + 2.5));
    expect(tl.frames).toBe(Math.round(tl.durationSeconds * 30));
    expect(tl.endCardAt).toBeGreaterThan(last);
  });

  it("drops a shot too short to see", () => {
    const quick = structuredClone(EXAMPLE_IDEA) as any;
    quick.beats[3].shots.push({ camera: "close", at: "Gary" });     // 0.3 s after "Steve ran." starts
    quick.beats[3].text = "Steve ran. Gary followed. Nobody was having a good time tonight.";
    const i2 = Idea.parse(quick);
    const t2 = buildTimeline(i2, "short_30", fakeVoice(i2));
    for (const s of t2.shots) expect(s.end - s.start).toBeGreaterThanOrEqual(0.59);
  });

  it("joins rainy shots into one stretch of rain", () => {
    const wet = structuredClone(EXAMPLE_IDEA) as any;
    wet.beats[2].shots.forEach((s: any) => (s.weather = "rain"));
    wet.beats[3].shots.forEach((s: any) => (s.weather = "rain"));
    const i3 = Idea.parse(wet);
    const t3 = buildTimeline(i3, "short_30", fakeVoice(i3));
    expect(t3.rain).toHaveLength(1);
  });
});

describe("captions file", () => {
  it("writes numbered SubRip cues that never cross a beat", () => {
    const idea = Idea.parse(EXAMPLE_IDEA);
    const srt = toSrt(fakeVoice(idea).words);
    const cues = srt.trim().split(/\n\n/);
    expect(cues[0]).toMatch(/^1\n00:00:01,300 --> 00:00:0\d,\d{3}\n\S/);
    for (const c of cues) expect(c.split("\n")[2]!.length).toBeLessThanOrEqual(40);
    expect(srt).toContain("Gary was back.");
  });
});

describe("safe zones", () => {
  it("keeps every text box out of the bottom 25% and the right 15%", () => {
    const L = layout(1080, 1920);
    expect(L.zone.bottom).toBe(1440);
    expect(L.zone.right).toBe(918);
    expect(safeZoneProblems(L, textBoxes(L))).toEqual([]);
  });

  it("reports a box that crosses the zone", () => {
    const L = layout(1080, 1920);
    const boxes = [...textBoxes(L), ["caption", 70, 1500, 1010, 1700]];
    expect(safeZoneProblems(L, boxes as never)).toHaveLength(1);
  });
});

describe("mc_play ideas (gameplay)", () => {
  const read = (f: string) => JSON.parse(readFileSync(path.resolve(import.meta.dirname, "../../../scripts/ideas", f), "utf8"));
  const play = (beats: { part?: string; camera?: string; subject?: string; time?: string; weather?: string }[], site = "house") => ({
    ...structuredClone(EXAMPLE_IDEA), template: "mc_play", site, thumb_beat: 0,
    beats: beats.map((s) => ({ text: "A short line for this beat of the story.", shots: [{ camera: "first_person", subject: "steve", action: "idle", time: "day", ...s }] })),
  });
  it("accepts the two gameplay shorts", () => {
    for (const f of ["one-day-house.json", "down-to-diamonds.json"]) expect(Idea.safeParse(read(f)).success, f).toBe(true);
  });
  it("keeps first person and parts to mc_play", () => {
    const world = { ...structuredClone(EXAMPLE_IDEA) } as any;
    world.beats[0].shots[0].camera = "first_person";
    expect(Idea.safeParse(world).success).toBe(false);
    world.beats[0].shots[0].camera = "orbit";
    world.beats[0].shots[0].part = "walls";
    expect(Idea.safeParse(world).success).toBe(false);
  });
  it("wants a site's parts in the game's order, each once", () => {
    expect(Idea.safeParse(play([{ part: "tree" }, { part: "table" }, { part: "foundation" }])).success).toBe(true);
    expect(Idea.safeParse(play([{ part: "walls" }, { part: "foundation" }])).success).toBe(false);   // walls need a floor first
    expect(Idea.safeParse(play([{ part: "tree" }, { part: "tree" }])).success).toBe(false);
    expect(Idea.safeParse(play([{ part: "coal" }])).success).toBe(false);                          // coal is the mine's
    expect(Idea.safeParse(play([{ part: "stairs" }, { part: "coal" }], "mine")).success).toBe(true);
  });
  it("brings zombies out only when it is dark", () => {
    expect(Idea.safeParse(play([{}, { subject: "zombie", time: "day" }])).success).toBe(false);
    expect(Idea.safeParse(play([{}, { subject: "zombie", time: "night" }])).success).toBe(true);
  });
  it("has no rain in gameplay (the scene does not draw it)", () => {
    expect(Idea.safeParse(play([{}, { weather: "rain" }])).success).toBe(false);
  });
  it("passes the site and each shot's part to the renderer", () => {
    const idea = Idea.parse(read("down-to-diamonds.json"));
    const words = idea.beats.flatMap((b, si) => b.text.split(" ").map((text, k) => ({ text, start: si * 6 + k * 0.3, end: si * 6 + k * 0.3 + 0.25, si })));
    const voice = { duration: 50, words, sentences: idea.beats.map((b, i) => ({ text: b.text, start: i * 6, end: i * 6 + 5.5 })), check: null } as any;
    const tl = buildTimeline(idea, "short_60", voice);
    expect(tl.site).toBe("mine");
    expect(tl.shots.map((s) => s.part)).toEqual(["entrance", "stairs", "coal", "torch", "iron", "deep", "lava", "diamonds"]);
  });
});
