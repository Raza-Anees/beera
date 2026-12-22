// Phase 4: ideas from a language model, checked by the gate, approved into a video job, and written into
// a shot list. A fake model stands in for Ollama, so these run without it.
import { describe, expect, it } from "vitest";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { EXAMPLE_IDEA, EXAMPLE_PLAYED, GameProfile, Idea, type IdeaDraft, type Job, type NewJob, type Stage } from "@beera/shared";
import type { LlmAnswer, LlmProvider, LlmRequest } from "../src/llm.ts";
import { providerFor } from "../src/llm.ts";
import { askJson, ideation, metadataFromModel, shotListFromIdea, shotListProblems, uniqueness } from "../src/creative.ts";
import { stageDir, type StageContext } from "../src/runner.ts";
import { REPO } from "../src/config.ts";
import { tempHome } from "./helpers.ts";

/** Answers from a list, and embeddings from word counts (similar words, similar meaning). */
class FakeLlm implements LlmProvider {
  name = "fake";
  model = "fake-7b";
  embedModel = "fake-embed";
  price = { input: 0, output: 0 };
  asked: LlmRequest[] = [];
  answers: string[];
  constructor(answers: string[]) {
    this.answers = answers;
  }
  async chat(req: LlmRequest): Promise<LlmAnswer> {
    this.asked.push(structuredClone({ ...req, signal: undefined }));
    const text = this.answers.shift();
    if (text === undefined) throw new Error("the fake model has no more answers");
    return { text, input_tokens: 100, output_tokens: 50, ms: 5, model: this.model };
  }
  async embed(texts: string[]) {
    return texts.map((t) => {
      const v = new Array(64).fill(0);
      for (const w of t.toLowerCase().match(/[a-z]+/g) ?? []) {
        let h = 0;
        for (const c of w) h = (h * 31 + c.charCodeAt(0)) % 64;
        v[h] += 1;
      }
      return v;
    });
  }
}

const recipe = (over: Partial<IdeaDraft["recipe"]> = {}): IdeaDraft["recipe"] => ({
  kind: "story", site: "house", hook_type: "danger_reveal", structure: "story", opening_shot: "push in on steve at sunset", camera_language: "slow pushes",
  pacing: "steady", narration_style: "dry and funny", music_mood: "tense", grade_preset: "vivid",
  caption_style: "bold-outline-yellow-active", cta_type: "follow for part two", thumbnail_style: "big face and torch",
  title_pattern: "the last x", ...over,
});

const draft = (title: string[], words: string, over: Partial<IdeaDraft["recipe"]> = {}): IdeaDraft => ({
  title_lines: title,
  hook: { visual: `${words} in the first second`, text: title[0]!, hook_type: over.hook_type ?? "danger_reveal" },
  premise: `A short story where ${words}.`,
  beats: [1, 2, 3, 4, 5].map((i) => ({ text: `${words} part ${i}`, on_screen: `${words} shot ${i}` })),
  recipe: recipe(over),
  why_better: "It has a clearer hook than the last batch.",
});

const minecraft = GameProfile.parse({ name: "Minecraft", slug: "minecraft", genre: "sandbox", formats_enabled: ["short_30"],
  bible: { core_loop: "Explore, build, survive the night.", mechanics: ["zombies burn in daylight unless shaded or in rain"] } });

async function setup() {
  const { Core } = await import("../src/core.ts");
  const home = tempHome();
  const core = new Core(home.dir);
  const ctxFor = (job: Job, name: string, llm: LlmProvider): StageContext & { lines: string[] } => {
    const folder = (n: string) => {
      const s = job.stages.find((x) => x.name === n);
      return s ? stageDir(job.folder, s.idx, n) : path.join(job.folder, n);
    };
    const dir = folder(name);
    mkdirSync(dir, { recursive: true });
    const lines: string[] = [];
    return {
      job, stage: { name, idx: 0 } as Stage, input: core.queue.input(job.id) as NewJob, attempt: 1, dir,
      signal: new AbortController().signal, log: (l) => lines.push(l), progress: () => {},
      env: { home: home.dir, repo: REPO, settings: () => core.settings(), tool: async () => "", versions: async () => ({}),
        game: (s) => (s === "minecraft" ? minecraft : null), creative: core.creative, llm: () => llm },
      outputs: {}, dirOf: folder, lines,
    };
  };
  return { core, ctxFor, close: () => { core.db.$client.close(); home.cleanup(); } };
}

describe("asking the model for JSON", () => {
  it("sends the problems back and logs every call", async () => {
    const { core, close } = await setup();
    try {
      const llm = new FakeLlm(["Sure! Here it is: {not json", '```json\n{"n": 2}\n```', '{"n": 4}']);
      const r = await askJson({
        provider: llm, store: core.creative, budget: 0, messages: [{ role: "user", content: "a number" }],
        schema: z.object({ n: z.number() }), prompt: "test@1", check: (v) => (v.n % 4 ? [`n must be a multiple of 4, not ${v.n}`] : []),
      });
      expect(r).toEqual({ value: { n: 4 }, tries: 3 });
      expect(llm.asked[2]!.messages.at(-1)!.content).toMatch(/n must be a multiple of 4, not 2/);
      expect(llm.asked[0]!.schema).toMatchObject({ type: "object" });
      expect(core.creative.month().calls).toBe(3);
    } finally {
      close();
    }
  });

  it("gives up after 3 tries with the last problems", async () => {
    const { core, close } = await setup();
    try {
      const llm = new FakeLlm(['{"n":"a"}', '{"n":"b"}', '{"n":"c"}']);
      await expect(askJson({ provider: llm, store: core.creative, budget: 0, messages: [], schema: z.object({ n: z.number() }), prompt: "t@1" }))
        .rejects.toMatchObject({ kind: "tool_failed", message: expect.stringContaining("after 3 tries") });
    } finally {
      close();
    }
  });

  it("refuses Claude, which costs money and is not set up", () => {
    expect(() => providerFor({ provider: "claude", ollama_url: "", model: "x", embed_model: "y", monthly_budget_usd: 0 }))
      .toThrow(/costs money/);
  });
});

describe("an ideas job", () => {
  it("asks the writer for a new idea in place of one too close to earlier work", async () => {
    const { core, ctxFor, close } = await setup();
    try {
      const job = core.createJob({ game: "minecraft", kind: "ideas", format: "short_30", title: "Ideas", options: { count: 2 } as never });
      core.queue.cancel(job.id);
      const first = [
        draft(["THE LAST", "TORCH"], "steve has one torch and the night is coming fast"),
        draft(["ONE TORCH", "LEFT"], "steve has one torch and the night is coming fast", { hook_type: "countdown" }),
      ];
      const fresh = [draft(["A BOAT", "TO NOWHERE"], "steve sails a tiny boat across a huge dark ocean to a far island", { hook_type: "question", structure: "journey" })];
      const llm = new FakeLlm([JSON.stringify({ ideas: first }), JSON.stringify({ ideas: fresh })]);
      await ideation(ctxFor(job, "ideation", llm));
      expect(await uniqueness(ctxFor(job, "uniqueness", llm))).toEqual({ proposed: 2, duplicate: 1 });
      const asked = llm.asked[1]!.messages.map((m) => m.content).join("\n");
      expect(asked).toMatch(/turned away for being too close:\n- ONE TORCH LEFT: Too close to "THE LAST TORCH"/);
      const list = core.creative.list({ batch: job.id });
      expect(list.find((r) => r.draft.title_lines[0] === "A BOAT")!.status).toBe("proposed");
      expect(list.find((r) => r.draft.title_lines[0] === "ONE TORCH")!.status).toBe("duplicate");
    } finally { close(); }
  });


  it("writes ideas, turns away the near copy, and an approved idea becomes a video job", async () => {
    const { core, ctxFor, close } = await setup();
    try {
      const job = core.createJob({ game: "minecraft", kind: "ideas", format: "short_30", title: "Ideas", options: { count: 3 } as never });
      expect(job.stages.map((s) => s.name)).toEqual(["ideation", "uniqueness"]);
      core.queue.cancel(job.id);
      const ideas = [
        draft(["THE LAST", "TORCH"], "steve has one torch and the night is coming fast"),
        draft(["ONE TORCH", "LEFT"], "steve has one torch and the night is coming fast", { hook_type: "countdown" }),
        draft(["GARY BUILDS", "A HOUSE"], "gary wants a cosy cottage with flowers and windows", { hook_type: "impossible_build", structure: "build" }),
      ];
      const llm = new FakeLlm([JSON.stringify({ ideas })]);
      const out = await ideation(ctxFor(job, "ideation", llm));
      expect(out).toMatchObject({ count: 3, prompt: "ideation@4", model: "fake-7b" });
      const sent = llm.asked[0]!.messages.map((m) => m.content).join("\n");
      expect(sent).toMatch(/zombies burn in daylight/);         // the game bible goes to the writer
      expect(sent).not.toMatch(/\{\{\w+\}\}/);                    // every variable is filled

      // the gate asks for a different idea in place of the copy; this fake writer has none left, so it keeps what it has
      const gate = await uniqueness(ctxFor(job, "uniqueness", llm));
      expect(gate).toEqual({ proposed: 2, duplicate: 1 });
      const list = core.creative.list({ batch: job.id });
      const copy = list.find((r) => r.draft.title_lines[0] === "ONE TORCH")!;
      expect(copy.status).toBe("duplicate");
      expect(copy.reasons.join(" ")).toMatch(/Too close to "THE LAST TORCH"/);

      const first = list.find((r) => r.draft.title_lines[0] === "THE LAST")!;
      expect(() => core.rejectIdea(first.id, "")).not.toThrow();      // the route asks for a reason; the store keeps it
      const gary = list.find((r) => r.draft.title_lines[0] === "GARY BUILDS")!;
      const approved = core.approveIdea(gary.id, "smoke");
      expect(approved.status).toBe("approved");
      const video = core.queue.job(approved.video_job!)!;
      expect(video.kind).toBe("video");
      expect(video.title).toBe("GARY BUILDS A HOUSE");
      expect(core.queue.input(video.id).options).toMatchObject({ from_idea: gary.id, profile: "smoke" });
      expect(() => core.approveIdea(gary.id)).toThrow(/already approved/);
      core.queue.cancel(video.id);

      // the script stage: the model writes the shot list; a zombie in daylight is sent back and fixed
      // a short story is played (mc_play): the writer is told the moments, and sent back for a zombie in daylight
      const bad = structuredClone(EXAMPLE_PLAYED) as any;
      bad.beats[5].shots[0].time = "day";                       // the zombie at the window (a fight or hurt shot is put at sunset by itself)
      const good = Idea.parse(EXAMPLE_PLAYED);
      const writer = new FakeLlm([JSON.stringify(bad), JSON.stringify(good)]);
      const shot = await shotListFromIdea(ctxFor(video, "script", writer));
      expect(Idea.parse(shot).beats.length).toBe(6);
      expect(writer.asked[1]!.messages.at(-1)!.content).toMatch(/zombies burn in daylight/);
      expect(writer.asked[0]!.messages[0]!.content).toMatch(/told by playing.*\n.*"fight"/);
      expect(core.creative.get(gary.id)!.status).toBe("used");
      // a retry keeps the shot list it already has
      expect(await shotListFromIdea(ctxFor(video, "script", new FakeLlm([])))).toEqual(shot);
    } finally {
      close();
    }
  });

  it("has the model write titles, and sends back a title that copies an old one", async () => {
    const { core, ctxFor, close } = await setup();
    try {
      const job = core.createJob({ game: "minecraft", kind: "video", format: "short_30", idea: EXAMPLE_IDEA, options: { profile: "smoke" } as never });
      core.queue.cancel(job.id);
      const words = (title: string) => JSON.stringify({
        youtube: { title, description: "Steve has one torch.", tags: ["minecraft"], pinned_comment: "Part two?" },
        instagram: { caption: "One torch, one night.", hashtags: ["#shorts"] }, facebook: { title, description: "Steve has one torch." },
        thumbnail_text: ["ONE TORCH"],
      });
      const llm = new FakeLlm([words("Gary Builds A House"), words("One Torch, One Long Night")]);
      const r = await metadataFromModel(ctxFor(job, "metadata", llm), { narration: "Steve had one torch left.", title_card: "THE LAST TORCH", game: minecraft, used: ["GARY BUILDS A HOUSE"] });
      expect(r).toMatchObject({ prompt: "metadata@1", tries: 2 });
      expect(r.metadata.youtube.title).toBe("One Torch, One Long Night");
      expect(llm.asked[1]!.messages.at(-1)!.content).toMatch(/too close to the used title "GARY BUILDS A HOUSE"/);
    } finally {
      close();
    }
  });

  it("knows the shot-list rules the schema can't say", () => {
    const long = structuredClone(EXAMPLE_IDEA) as any;
    long.beats[0].text = "go ".repeat(70).trim();
    long.beats[1].text = "go ".repeat(70).trim();
    expect(shotListProblems(Idea.parse(long), "short_30").join(" ")).toMatch(/Cut \d+ words/);
    expect(shotListProblems(Idea.parse(EXAMPLE_IDEA), "short_30")).toEqual([]);
  });
});

describe("the model status", () => {
  it("says what is missing when Ollama is not running", async () => {
    const { core, close } = await setup();
    try {
      core.saveSettings({ llm: { provider: "ollama", ollama_url: "http://127.0.0.1:9", model: "qwen2.5:7b", embed_model: "nomic-embed-text", monthly_budget_usd: 0 } });
      const s = await core.llmStatus();
      expect(s).toMatchObject({ running: false, ready: false, missing: ["qwen2.5:7b", "nomic-embed-text"], spent_this_month_usd: 0 });
    } finally {
      close();
    }
  });
});

describe("writing checks", () => {
  it("sends back narration in capitals and cut-off lines", async () => {
    const { textProblems } = await import("../src/creative.ts");
    const p = textProblems("", ["ZOMBIE FIGHT AT THE DOOR", "The zombie waits at the window."], { thumb: ["ZOMBIE BREAKING TH"], title: ["DAY 1 IN A", "THE LAST ZOMBIE", "TOP 10"] });
    expect(p).toHaveLength(2);
    expect(p[0]).toContain("capitals");
    expect(p[1]).toContain("cut off");
  });
});

describe("honest narration", () => {
  it("sends back a line that names a mob or a fight the shots don't show", async () => {
    const { shotListProblems } = await import("../src/creative.ts");
    const { EXAMPLE_IDEA, Idea } = await import("@beera/shared");
    const base = Idea.parse(EXAMPLE_IDEA);
    const idea = { ...base, template: "mc_world" as const, beats: [
      { ...base.beats[0]!, text: "The zombie fights Steve at the door.", shots: [{ ...base.beats[0]!.shots[0]!, subject: "steve" as const }] },
      { ...base.beats[0]!, text: "A zombie waits by the window.", shots: [{ ...base.beats[0]!.shots[0]!, subject: "zombie" as const, time: "night" as const }] },
    ] };
    const p = shotListProblems(idea, "nope").filter((x) => x.startsWith("beats."));
    expect(p.some((x) => x.startsWith("beats.0") && x.includes("names a zombie"))).toBe(true);
    expect(p.some((x) => x.startsWith("beats.0") && x.includes('"fights"'))).toBe(true);
    expect(p.some((x) => x.startsWith("beats.1"))).toBe(false);
  });
});

describe("tidy shot list", () => {
  it("drops house parts from a story's shots and keeps them for gameplay", async () => {
    const { tidyShotList } = await import("../src/creative.ts");
    const story = { template: "mc_world", beats: [{ text: "x", shots: [{ camera: "orbit", part: "walls" }] }] };
    expect(tidyShotList(story)).toEqual({ template: "mc_world", beats: [{ text: "x", shots: [{ camera: "orbit" }] }] });
    const play = { template: "mc_play", beats: [{ text: "x", shots: [{ part: "walls" }] }] };
    expect(tidyShotList(play)).toEqual(play);
  });
});

describe("tidy shot list: cut words", () => {
  it("gives a second shot with no word, or a wrong one, a word from the line", async () => {
    const { tidyShotList } = await import("../src/creative.ts");
    const raw = { template: "mc_world", beats: [
      { text: "Steve runs to the door, and the zombie waits.", shots: [{ camera: "orbit" }, { camera: "push_in" }] },
      { text: "Night falls fast here.", shots: [{}, { at: "moon" }] },
      { text: "He waits by the window.", shots: [{}, { at: "window" }] },
    ] } as const;
    const out = tidyShotList(raw) as { beats: { shots: { at?: string }[] }[] };
    expect(out.beats[0]!.shots[1]!.at).toBe("and");   // half of 9 words
    expect(out.beats[1]!.shots[1]!.at).toBe("fast");
    expect(out.beats[2]!.shots[1]!.at).toBe("window");
    expect(out.beats[0]!.shots[0]!.at).toBeUndefined();
  });
});

