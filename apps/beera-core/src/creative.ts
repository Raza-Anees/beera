// Phase 4, the creative engine (BUILD_SPEC.md section 7, stages 1 to 3):
//   ideation    the language model writes a batch of ideas for one game
//   uniqueness  the gate turns away ideas too close to earlier ideas, titles or recipes
//   script      an approved idea becomes the Idea shot list the later stages follow exactly
//
// Every model call is logged in llm_calls with the prompt id@version, tokens, time and cost.
// The model answers JSON against a schema; when the answer breaks a rule, the problems are sent
// back to it, up to 3 tries, before the stage fails.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  ACTIONS, BUILT_PARTS, CAMERAS, EXAMPLE_PLAYED, KINDS, MOMENTS, MOMENT_LABEL, SITE_PARTS, SITES, WORLD_CAMERAS, FORMAT_TIMING, Idea, IdeaDraft, LOOKS, MOODS, SFX, SUBJECTS, TIMES, VideoMetadata, WEATHER,
  BEAT_LIMIT, maxWords, minWords, wordCount, type FormatName, type GameProfile, type IdeaRecord,
} from "@beera/shared";
import type { Db } from "./db.ts";
import { now } from "./config.ts";
import { BeeraError } from "./errors.ts";
import { parseJsonAnswer, type LlmProvider, type Message } from "./llm.ts";
import { fill, loadPrompt } from "./prompts.ts";
import { GATE, closestTitle, gateReasons, ideaText, type Past } from "./uniqueness.ts";
import type { StageContext, StageFn } from "./runner.ts";

type Status = IdeaRecord["status"];
type Row = {
  id: string; game_slug: string; batch_job: string; format: string; status: string; draft_json: string;
  reasons_json: string; similarity: number | null; embedding_json: string | null; video_job: string | null;
  prompt: string; model: string; created_at: string; decided_at: string | null;
};

const toRecord = (r: Row): IdeaRecord => ({
  id: r.id, game_slug: r.game_slug, batch_job: r.batch_job, format: r.format as IdeaRecord["format"],
  status: r.status as Status, draft: JSON.parse(r.draft_json), reasons: JSON.parse(r.reasons_json),
  similarity: r.similarity, video_job: r.video_job, prompt: r.prompt, model: r.model, created_at: r.created_at,
});

export type CallLog = {
  job_id?: string | null; stage?: string | null; prompt: string; provider: string; model: string;
  input_tokens?: number; output_tokens?: number; cost_usd?: number; ms?: number; ok: boolean; error?: string | null;
};

/** Ideas and model calls, kept in the Beera database. */
export class CreativeStore {
  private db: Db;
  constructor(db: Db) {
    this.db = db;
  }
  private get sql() {
    return this.db.$client;
  }

  add(r: Omit<IdeaRecord, "id" | "created_at">, vec: number[] | null): IdeaRecord {
    const id = `idea-${now().slice(0, 10).replace(/-/g, "")}-${randomBytes(3).toString("hex")}`;
    const at = now();
    this.sql.prepare(`INSERT INTO ideas (id, game_slug, batch_job, format, status, draft_json, reasons_json, similarity,
      embedding_json, video_job, prompt, model, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      id, r.game_slug, r.batch_job, r.format, r.status, JSON.stringify(r.draft), JSON.stringify(r.reasons), r.similarity,
      vec ? JSON.stringify(vec) : null, r.video_job, r.prompt, r.model, at);
    return { ...r, id, created_at: at };
  }

  get(id: string): IdeaRecord | null {
    const r = this.sql.prepare("SELECT * FROM ideas WHERE id = ?").get(id) as Row | undefined;
    return r ? toRecord(r) : null;
  }

  list(q: { status?: string; game?: string; batch?: string; limit?: number } = {}): IdeaRecord[] {
    const where: string[] = [], args: unknown[] = [];
    if (q.status) { where.push("status = ?"); args.push(q.status); }
    if (q.game) { where.push("game_slug = ?"); args.push(q.game); }
    if (q.batch) { where.push("batch_job = ?"); args.push(q.batch); }
    const rows = this.sql.prepare(`SELECT * FROM ideas ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY created_at DESC, id LIMIT ?`).all(...args, q.limit ?? 100) as Row[];
    return rows.map(toRecord);
  }

  decide(id: string, status: Status, reasons: string[] | null, videoJob: string | null = null) {
    const r = this.get(id);
    if (!r) throw new BeeraError("bad_input", `No idea ${id}.`);
    this.sql.prepare("UPDATE ideas SET status = ?, reasons_json = ?, video_job = COALESCE(?, video_job), decided_at = ? WHERE id = ?")
      .run(status, JSON.stringify(reasons ?? r.reasons), videoJob, now(), id);
    return this.get(id)!;
  }

  /** What the gate compares against: earlier ideas of the game (with their meaning) and the videos made from them. */
  past(game: string): Past[] {
    const rows = this.sql.prepare(`SELECT * FROM ideas WHERE game_slug = ? AND status IN ('proposed','approved','used')
      ORDER BY created_at DESC LIMIT 500`).all(game) as Row[];
    return rows.map((r) => {
      const d = JSON.parse(r.draft_json) as z.infer<typeof IdeaDraft>;
      const made = r.status === "approved" || r.status === "used";
      return {
        id: r.id, title: d.title_lines.join(" "), text: ideaText(d), created_at: r.created_at,
        // only videos count for the recipe and hook rules; waiting ideas only count for meaning
        recipe: made ? d.recipe : null,
        vec: r.embedding_json ? (JSON.parse(r.embedding_json) as number[]) : undefined,
      };
    });
  }

  /** Every title used by this game: video jobs and ideas that were not turned away. */
  usedTitles(game: string): string[] {
    const jobs = this.sql.prepare("SELECT title FROM jobs WHERE game_slug = ? AND kind = 'video' ORDER BY created_at DESC LIMIT 300")
      .all(game) as { title: string }[];
    const ideas = this.past(game).map((p) => p.title);
    return [...new Set([...jobs.map((j) => j.title), ...ideas])];
  }

  /** Finished videos of the game other than this job, newest first (for the title and thumbnail checks). */
  earlierVideos(game: string, notJob: string, limit = 20) {
    return this.sql.prepare(`SELECT id, title, folder FROM jobs WHERE game_slug = ? AND kind = 'video' AND status = 'done' AND id <> ?
      ORDER BY created_at DESC LIMIT ?`).all(game, notJob, limit) as { id: string; title: string; folder: string }[];
  }

  /** The newest videos of the game, for the writer to know what the channel already made. */
  recentVideos(game: string, limit = 10) {
    return this.sql.prepare(`SELECT id, title, status, review_status, review_notes, created_at FROM jobs
      WHERE game_slug = ? AND kind = 'video' ORDER BY created_at DESC LIMIT ?`).all(game, limit) as
      { id: string; title: string; status: string; review_status: string; review_notes: string; created_at: string }[];
  }

  log(c: CallLog) {
    this.sql.prepare(`INSERT INTO llm_calls (at, job_id, stage, prompt, provider, model, input_tokens, output_tokens, cost_usd, ms, ok, error)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(now(), c.job_id ?? null, c.stage ?? null, c.prompt, c.provider, c.model,
      c.input_tokens ?? 0, c.output_tokens ?? 0, c.cost_usd ?? 0, c.ms ?? 0, c.ok ? 1 : 0, c.error ?? null);
  }

  /** Money spent on model calls since the first of this month (local models cost nothing). */
  month(): { usd: number; calls: number } {
    const start = `${now().slice(0, 7)}-01`;
    const r = this.sql.prepare("SELECT COALESCE(SUM(cost_usd),0) AS usd, COUNT(*) AS calls FROM llm_calls WHERE at >= ?").get(start) as
      { usd: number; calls: number };
    return { usd: Number(r.usd.toFixed(4)), calls: r.calls };
  }
}

// ---------------------------------------------------------------- asking for JSON
export type Ask<T> = {
  provider: LlmProvider;
  store: CreativeStore;
  budget: number;
  messages: Message[];
  schema: z.ZodType<T>;
  prompt: string;                       // "ideation@1"
  check?: (value: T) => string[];       // rules the schema can't say; each problem is sent back to the model
  tidy?: (raw: unknown) => unknown;      // drops fields that can only be a slip (never changes what is said or shown)
  tries?: number;
  temperature?: number;
  job?: string;
  stage?: string;
  signal?: AbortSignal;
  log?: (line: string) => void;
};

const issues = (e: z.ZodError) => e.issues.slice(0, 12).map((i) => `${i.path.join(".") || "answer"}: ${i.message}`);

/** Ask the model for JSON that passes the schema and the checks, sending the problems back up to `tries` times. */
export async function askJson<T>(a: Ask<T>): Promise<{ value: T; tries: number }> {
  const tries = a.tries ?? 3;
  const messages = [...a.messages];
  const jsonSchema = z.toJSONSchema(a.schema, { io: "input", unrepresentable: "any" });
  let last: string[] = [];
  for (let t = 1; t <= tries; t++) {
    if (a.provider.price.input + a.provider.price.output > 0 && a.store.month().usd >= a.budget) {
      throw new BeeraError("out_of_budget", `This month's model budget ($${a.budget}) is used up.`,
        { hint: "Raise it in Settings > Models, or switch to Ollama, which is free.", retryable: false });
    }
    const base = { job_id: a.job, stage: a.stage, prompt: a.prompt, provider: a.provider.name, model: a.provider.model };
    let answer;
    try {
      answer = await a.provider.chat({ messages, schema: jsonSchema, temperature: a.temperature, signal: a.signal });
    } catch (e) {
      a.store.log({ ...base, ok: false, error: (e as Error).message.slice(0, 500) });
      throw e;
    }
    const cost = (answer.input_tokens * a.provider.price.input + answer.output_tokens * a.provider.price.output) / 1e6;
    let problems: string[];
    let value: T | undefined;
    try {
      const raw = parseJsonAnswer(answer.text);
      const r = a.schema.safeParse(a.tidy ? a.tidy(raw) : raw);
      if (r.success) {
        value = r.data;
        problems = a.check ? a.check(r.data) : [];
      } else problems = issues(r.error);
    } catch (e) {
      problems = [(e as Error).message];
    }
    a.store.log({ ...base, input_tokens: answer.input_tokens, output_tokens: answer.output_tokens, cost_usd: cost, ms: answer.ms,
      ok: problems.length === 0, error: problems.length ? problems.join(" | ").slice(0, 500) : null });
    a.log?.(`${a.prompt} try ${t}: ${answer.output_tokens} tokens in ${(answer.ms / 1000).toFixed(1)}s` +
      (problems.length ? `, ${problems.length} problem(s): ${problems.slice(0, 3).join("; ")}` : ", ok"));
    if (!problems.length && value !== undefined) return { value, tries: t };
    last = problems;
    messages.push({ role: "assistant", content: answer.text },
      { role: "user", content: `Your answer has these problems:\n- ${problems.join("\n- ")}\nAnswer again with the whole JSON, fixed.` });
  }
  throw new BeeraError("tool_failed", `The model's answer still broke the rules after ${tries} tries:\n${last.join("\n")}`,
    { hint: "Retry, or choose a bigger model in Settings > Models." });
}

// ---------------------------------------------------------------- what the writer is told
const lines = (xs: string[], empty = "none yet") => (xs.length ? xs.map((x) => `- ${x}`).join("\n") : empty);

function readPlaybook(repo: string, game: GameProfile) {
  for (const name of [game.slug, game.genre]) {
    const f = path.join(repo, "playbooks", `${name}.yaml`);
    if (existsSync(f)) return readFileSync(f, "utf8");
  }
  return "none";
}

function bibleText(game: GameProfile) {
  return JSON.stringify(game.bible, null, 1);
}

function need<T>(v: T | undefined | null, what: string): T {
  if (v === undefined || v === null) throw new BeeraError("internal", `${what} is not available in this runner.`);
  return v;
}

function creative(ctx: StageContext) {
  return { store: need(ctx.env.creative, "The ideas store"), provider: need(ctx.env.llm, "The language model")() };
}

/** What the ideas writer is told about the kinds of video it may suggest for this format. */
export function kindsText(format: string) {
  const long = FORMAT_TIMING[format as keyof typeof FORMAT_TIMING]?.landscape;
  const which = long
    ? "This batch is for a long video: write story ideas only (a gameplay site is over in about a minute)."
    : "Mix the two kinds. When the learnings suggest a kind or a site, follow that for most ideas; otherwise make about a third gameplay.";
  const story = long
    ? `- story (recipe.kind "story"): an animated story the narrator tells; Steve, zombies and creepers act it out in a Minecraft world, filmed by a camera.`
    : `- story (recipe.kind "story", recipe.site "house" or "mine"): a story told by PLAYING, mostly in first person, like a real survival day. Something happens to the player and the game shows it with real mechanics. Story moments (use 1 to 3, whichever fit the story):
${MOMENTS.map((m) => `  - ${m}: ${MOMENT_LABEL[m]}`).join("\n")}
  The house may already stand at the start (the story starts after the build) or be built during the story; the mine is dug as it goes. Fight, hurt and hide need the house; zombies only at sunset or night. Give the story a real engine: a rescue, a race against the night, a mystery (something at the window), a first night, a challenge, a mistake that goes wrong and is fixed, or comedy (a plan that fails).`;
  return `${story}
- gameplay (recipe.kind "gameplay", recipe.site required): the game being played, mostly in first person (the hand, the crosshair, the hotbar), by survival rules: real reach, real break times, the right tool for each ore. Only these sites exist, and a gameplay idea shows every part of its site, once each, in this order:
  - house: ${SITE_PARTS.house.join(" → ")}. A zombie may look in through the window at night.
  - mine: ${SITE_PARTS.mine.join(" → ")}. No mobs in the mine.
  Gameplay narration is the player talking ("Day two. I have stone from yesterday..."), and it says honestly what a cut skips ("a few trips to the furnace later").
${which}`;
}

/** Whether a story of this format is played (mc_play) rather than acted out by puppets (mc_world). */
export function playedStory(format: string) {
  return !FORMAT_TIMING[format as keyof typeof FORMAT_TIMING]?.landscape;
}

// a worked example for the small model, which follows an example far better than a list of rules
const MINE_EXAMPLE = {
  template: "mc_play", site: "mine",
  beats: [
    { text: "One stone pickaxe, that is all I get. Into the hill we go.", shots: [{ camera: "first_person", part: "entrance" }] },
    { text: "Down the stairs, one block at a time, until the light is gone.", shots: [{ camera: "first_person", part: "stairs" }] },
    { text: "Coal in the wall. Good, that means torches for the way back.", shots: [{ camera: "first_person", part: "coal" }] },
    { text: "I'm starving down here, so I eat the bread I brought.", shots: [{ camera: "first_person", moment: "eat" }] },
    { text: "And there it is. Iron, right in the wall in front of me.", shots: [{ camera: "first_person", part: "iron" }] },
  ],
};
function playedExample(site: (typeof SITES)[number]) {
  const ex = site === "mine" ? MINE_EXAMPLE : { template: EXAMPLE_PLAYED.template, site: EXAMPLE_PLAYED.site, built: EXAMPLE_PLAYED.built,
    beats: EXAMPLE_PLAYED.beats.map((b) => ({ text: b.text, shots: b.shots })) };
  return `A correct example (a different story: copy its form, not its words). Most shots have no moment:\n${JSON.stringify(ex)}`;
}

/** The shot-list writer's rules for this idea's kind. */
export function kindRules(kind: (typeof KINDS)[number], site?: (typeof SITES)[number], format = "short_60") {
  const s = site ?? "house";
  if (kind === "story" && !playedStory(format)) return `This is a story video: "template": "mc_world". Never use the first_person camera and never give a shot a "part" or a "moment".`;
  if (kind === "story") return [
    `This is a story told by playing: "template": "mc_play", "site": "${s}". The player lives it in first person, by survival rules.`,
    `Story moments: give a shot a "moment" and the game plays it: ${MOMENTS.map((m) => `"${m}" (${MOMENT_LABEL[m]})`).join("; ")}.`,
    s === "house"
      ? `Either the house already stands ("built": true; then only the "tree" part is left to do) or the player builds some of it: parts in this order, any you need, each once: ${SITE_PARTS.house.join(", ")}. "fight" and "hurt" need "subject": "zombie" at sunset or night, with the player outside; "hide" needs the door (built, or the "door" part before it); after "hide" the player is inside: a zombie only looks in at the window, unless a "fight" or "hurt" comes next, when he opens the door and steps out to face it.`
      : `In the mine the player digs as the story goes: parts in this order, any you need, each once: ${SITE_PARTS.mine.join(", ")}. Only "eat" works in the mine, and no mobs.`,
    "A shot does one thing: a part, a moment, or neither (looking round). Give a moment at least 2 seconds of narration (about 6 words); fight needs about 4 seconds (12 words), hide about 3.",
    "Narration is the player talking, in the present: what he sees, what he fears, what he does. Say only what the shots show: name a zombie only in a beat that shows it; \"I hit it\" only on a fight shot; \"I eat\" only on an eat shot.",
    "Use 1 to 4 moments in the whole video, each at most twice, on the beats where the story needs them; every other shot has no moment.",
    "Most shots use the first_person camera; one or two wide or orbit shots may show the player from outside. No rain. Never write the never-show things.",
    playedExample(s),
  ].join("\n");
  return [
    `This is a gameplay video: "template": "mc_play", "site": "${s}". The player does the site's parts in this order, each once, as the "part" of a shot: ${SITE_PARTS[s].join(", ")}.`,
    "Most shots use the first_person camera; one or two wide or orbit shots may show the player from outside. A shot with no part shows the player waiting and looking round.",
    "Give each part enough narration to be done in: at least 8 words for a building or digging part, more for tree, foundation, roof, stairs and deep.",
    `No rain. ${s === "mine" ? "Only steve in the mine." : "A zombie only at sunset or night."}`,
  ].join("\n");
}

/** Rules for a shot list that the schema can't express (the same ones the script stage enforces). */
// short words a title line may end on; any other word of one or two letters means the line was cut off
const SHORT_WORDS = new Set(["a", "i", "of", "to", "in", "on", "at", "up", "me", "my", "it", "is", "we", "no", "go", "so", "or", "by", "an", "be", "do", "he", "us", "ok", "vs", "tv", "xp", "hp"]);

/**
 * Writing that a small model gets wrong: narration in capitals (it reads like a label, and the voice shouts it)
 * and a title or thumbnail line cut off in the middle of a word to fit its length.
 */
export function textProblems(where: string, narration: string[], lines: Record<string, string[]>) {
  const p: string[] = [];
  narration.forEach((t, i) => {
    const letters = t.replace(/[^a-z]/gi, "");
    if (letters.length >= 6 && letters === letters.toUpperCase()) p.push(`${where}beats.${i}.text "${t}" is in capitals: write it as a normal spoken sentence (capitals only at the start and for names).`);
  });
  for (const [k, xs] of Object.entries(lines)) xs.forEach((t, i) => {
    const last = t.trim().split(/\s+/).at(-1)?.replace(/[^a-z0-9]/gi, "").toLowerCase() ?? "";
    if (last.length > 0 && last.length <= 2 && !/^\d+$/.test(last) && !SHORT_WORDS.has(last)) p.push(`${where}${k}.${i} "${t}" looks cut off: write a whole line that fits, with shorter words.`);
  });
  return p;
}

export function shotListProblems(idea: Idea, format: string, want?: { kind: (typeof KINDS)[number]; site?: (typeof SITES)[number] }) {
  const p: string[] = textProblems("", idea.beats.map((b) => b.text), { title: idea.title, thumb: idea.thumb, end_card: idea.end_card });
  if (want) {
    const isPlay = idea.template === "mc_play";
    if (want.kind === "gameplay" && !isPlay) p.push('The idea is gameplay: set "template": "mc_play".');
    const played = playedStory(format);
    if (want.kind === "story" && isPlay && !played) p.push('The idea is a long story: set "template": "mc_world".');
    if (want.kind === "story" && !isPlay && played) p.push('The idea is a story told by playing: set "template": "mc_play".');
    if (want.kind === "story" && isPlay) {
      if (want.site && idea.site !== want.site) p.push(`The idea is set in the ${want.site}: set "site": "${want.site}".`);
      const moments = idea.beats.flatMap((b) => b.shots.map((x) => x.moment).filter(Boolean));
      if (moments.length === 0) p.push(`A story told by playing needs at least one moment (${MOMENTS.join(", ")}): something has to happen to the player.`);
      if (moments.length > 4) p.push(`${moments.length} moments is too many: use 1 to 4, where the story needs them, and leave the other shots without a moment.`);
      const often = [...new Set(moments.filter((m) => moments.filter((x) => x === m).length > 2))];
      if (often.length) p.push(`"${often.join('", "')}" is used more than twice: use each moment at most twice.`);
      const parts = idea.beats.flatMap((b) => b.shots.map((x) => x.part).filter(Boolean));
      if (!idea.built && idea.site === "house" && parts.length === 0) p.push('The house is neither built nor being built: set "built": true, or build it with parts.');
    }
    if (want.kind === "gameplay" && isPlay) {
      const site = want.site ?? "house";
      if (idea.site !== site) p.push(`The idea is set in the ${site}: set "site": "${site}".`);
      const parts = idea.beats.flatMap((b) => b.shots.map((s) => s.part).filter(Boolean));
      const order: readonly string[] = SITE_PARTS[site];
      if (parts.join(",") !== order.join(",")) p.push(`Use every part of the ${site} once, in this order: ${order.join(", ")} (you used: ${parts.join(", ") || "none"}).`);
    }
  }
  const ft = FORMAT_TIMING[format as keyof typeof FORMAT_TIMING];
  if (ft) {
    const f = format as FormatName;
    const words = wordCount(idea), limit = maxWords(f, idea.beats.length, idea.voice_speed), least = minWords(f, idea.voice_speed);
    if (words > limit) p.push(`The narration has ${words} words; at most ${limit} fit. Cut ${words - limit} words.`);
    if (words < least) p.push(`The narration has ${words} words; a ${f} video needs at least ${least}. Add ${least - words} words.`);
    if (idea.beats.length > BEAT_LIMIT[f]) p.push(`${idea.beats.length} beats is too many: at most ${BEAT_LIMIT[f]}.`);
  }
  // honest footage in a played story: the narration says only what the game shows in that beat
  if (idea.template === "mc_play" && want?.kind === "story") idea.beats.forEach((b, i) => {
    const said = b.text.toLowerCase();
    const has = (m: string) => b.shots.some((x) => x.moment === m);
    if (/\bzombies?\b/.test(said) && !b.shots.some((x) => x.subject === "zombie")) {
      p.push(`beats.${i}: the narration names a zombie but no shot of this beat shows one; show it (subject "zombie", at sunset or night) or don't name it.`);
    }
    if (/\bcreepers?\b/.test(said) && !b.shots.some((x) => x.subject === "creeper")) {
      p.push(`beats.${i}: the narration names a creeper but no shot of this beat shows one; show it or don't name it.`);
    }
    const fight = said.match(/\b(fights?|fighting|hit it|hitting|swing|swings|kills?|killed|slays?|sword)\b/);
    if (fight && !has("fight")) p.push(`beats.${i}: "${fight[0]}" needs a fight moment in this beat ("moment": "fight"), or say what we really see.`);
    const eat = said.match(/\b(eat|eats|eating|ate|bread|munch)\b/);
    if (eat && !has("eat")) p.push(`beats.${i}: "${eat[0]}" needs an eat moment in this beat ("moment": "eat").`);
    const bang = said.match(/\b(explodes?|exploded|explosion|blows? up|breaks? (?:through|down|in))\b/);
    if (bang) p.push(`beats.${i}: "${bang[0]}" can't be shown yet; say what we really see.`);
    // and the other way: a moment the game plays is one the narration tells
    const tells: Record<string, RegExp> = {
      fight: /\b(fight|fighting|hit|hitting|swing|swings|sword|strike|kill|kills|drops?|falls?)\b/,
      hurt: /\b(hits?|hurts?|hurting|ouch|hearts?|health|attacks?|gets me|got me|bites?)\b/,
      eat: /\b(eat|eats|eating|bread|food|hungry|starving)\b/,
      hide: /\b(door|inside|in here|hide|hiding|shut|run in)\b/,
    };
    for (const m of new Set(b.shots.map((x) => x.moment).filter(Boolean))) {
      if (!tells[m!]!.test(said)) p.push(`beats.${i}: this beat plays "${m}" but its narration doesn't say so; tell what happens (for ${m}, a line like: ${({ fight: "\"I hit it with my sword\"", hurt: "\"it hits me\"", eat: "\"I eat my bread\"", hide: "\"I run inside and shut the door\"" } as Record<string, string>)[m!]}).`);
    }
    // the narration is spoken: no screen labels, and in a played story the player talks
    if (/\b(text|caption|title card|on screen)\s*:/i.test(b.text)) p.push(`beats.${i}: "${b.text.slice(0, 40)}" has a screen label in the narration; the voice reads every word, so say it as a sentence.`);
    if (want?.kind === "story" && /^(steve|he)\b/i.test(b.text.trim())) p.push(`beats.${i}: a played story is the player talking: "I", not "${b.text.trim().split(/\s+/)[0]}".`);
  });
  // a moment takes real game time: a beat too short for it can't be played (the scene stage would stop)
  const MOMENT_WORDS = { fight: 12, hurt: 8, hide: 9, eat: 6 } as const;
  if (idea.template === "mc_play") idea.beats.forEach((b, i) => {
    const per = b.text.trim().split(/\s+/).length / Math.max(1, b.shots.length);
    b.shots.forEach((x, k) => {
      if (x.moment && per < MOMENT_WORDS[x.moment]) p.push(`beats.${i}.shots.${k}: "${x.moment}" needs about ${MOMENT_WORDS[x.moment]} words of narration for its shot to play in; give it more words or a beat of its own.`);
    });
  });
  if (idea.template === "mc_play" && idea.built) {
    const redo = idea.beats.flatMap((b) => b.shots.map((x) => x.part)).filter((x) => x && (BUILT_PARTS as readonly string[]).includes(x));
    if (redo.length) p.push(`The house is already built: drop the parts ${[...new Set(redo)].join(", ")} (only "tree" is left).`);
  }
  // honest footage: what the narrator names must be on screen in that beat (story videos; gameplay has its own script)
  if (idea.template === "mc_world") idea.beats.forEach((b, i) => {
    const said = b.text.toLowerCase();
    for (const mob of ["zombie", "creeper"] as const) {
      if (new RegExp(`\\b${mob}s?\\b`).test(said) && !b.shots.some((s) => s.subject === mob)) {
        p.push(`beats.${i}: the narration names a ${mob} but no shot of this beat shows one; show it (subject "${mob}", at sunset or night) or don't name it.`);
      }
    }
    const cant = said.match(/\b(fights?|fighting|attacks?|attacked|kills?|killed|explodes?|exploded|breaks? (?:through|down|in))\b/);
    if (cant) p.push(`beats.${i}: "${cant[0]}" can't be shown (the shots can only ${ACTIONS.join(", ")}); say what we really see.`);
  });
  idea.beats.forEach((b, i) => b.shots.forEach((s, k) => {
    if (s.subject === "zombie" && s.time === "day" && s.weather !== "rain") {
      p.push(`beats.${i}.shots.${k}: zombies burn in daylight in Minecraft; use dawn, sunset, night or rain.`);
    }
  }));
  return p;
}

// ---------------------------------------------------------------- stage 1: ideation
export const ideation: StageFn = async (ctx) => {
  const { store, provider } = creative(ctx);
  const game = ctx.env.game(ctx.job.game_slug);
  if (!game) throw new BeeraError("bad_input", `The game "${ctx.job.game_slug}" has no valid profile.`);
  const format = ctx.job.format;
  const count = ctx.input.options?.count ?? 10;
  const out = path.join(ctx.dir, "drafts.json");
  if (existsSync(out)) {
    const kept = JSON.parse(readFileSync(out, "utf8"));
    ctx.log(`kept the ${kept.drafts.length} ideas written on an earlier try`);
    return { count: kept.drafts.length, prompt: kept.prompt, model: kept.model };
  }
  const { value, tries, prompt } = await writeIdeas(ctx, count, [], 0.05);
  writeFileSync(out, JSON.stringify({ prompt: prompt.ref, model: provider.model, tries, drafts: value.ideas }, null, 2));
  ctx.log(`${value.ideas.length} ideas written by ${provider.model} (${prompt.ref}, ${tries} tr${tries === 1 ? "y" : "ies"})`);
  return { count: value.ideas.length, prompt: prompt.ref, model: provider.model, tries };
};

/** Ask the model for `count` ideas; `extra` notes go to it with the reviewer's notes (the gate uses them to ask for new ones). */
async function writeIdeas(ctx: StageContext, count: number, extra: string[], at: number) {
  const { store, provider } = creative(ctx);
  const game = ctx.env.game(ctx.job.game_slug)!;
  const format = ctx.job.format;
  const prompt = loadPrompt(ctx.env.repo, "ideation");
  const recent = store.recentVideos(game.slug);
  const rejected = store.list({ game: game.slug, status: "rejected", limit: 20 }).map((r) => `${r.draft.title_lines.join(" ")}: ${r.reasons.join(" ")}`);
  const notes = [
    ...recent.filter((v) => v.review_notes).map((v) => `${v.title} (${v.review_status}): ${v.review_notes}`),
    ...(ctx.input.options?.notes ? [ctx.input.options.notes] : []),
    ...extra,
  ];
  const ft = FORMAT_TIMING[format as keyof typeof FORMAT_TIMING];
  const wordsPerBeat = ft && !ft.landscape ? Math.max(6, Math.round(maxWords(format as FormatName, 6) / 6)) : 25;
  const beatsRule = ft?.landscape
    ? "beats: 6 to 10 chapters of a 5 to 10 minute story, each a one or two sentence summary of what happens in it (the shot list turns each chapter into many lines), with what is on screen"
    : `beats: 5 to 7 lines of narration (about ${wordsPerBeat} words each), each with what is on screen`;
  const messages = fill(prompt, {
    game_name: game.name, genre: game.genre, bible: bibleText(game), playbook: readPlaybook(ctx.env.repo, game),
    format, count: String(count), beats_rule: beatsRule, kinds: kindsText(format),
    recent: lines(recent.map((v) => `${v.title} (${v.review_status === "none" ? v.status : v.review_status})`)),
    used_titles: lines(store.usedTitles(game.slug).slice(0, 60)),
    rejected: lines(rejected), notes: lines(notes, "none"),
    learnings: ctx.env.learnings?.(game.slug) ?? "None yet: no published video has numbers.", trends: ctx.input.options?.trends || "none",
  });
  ctx.progress(at, `asking ${provider.model} for ${count} idea${count === 1 ? "" : "s"}`);
  const schema = z.object({ ideas: z.array(IdeaDraft).min(1).max(count) });
  const { value, tries } = await askJson({
    provider, store, budget: ctx.env.settings().llm.monthly_budget_usd, messages, schema, prompt: prompt.ref,
    job: ctx.job.id, stage: "ideation", signal: ctx.signal, log: ctx.log, temperature: 0.9,
    check: (v) => {
      const p: string[] = [];
      if (v.ideas.length < Math.min(count, 3)) p.push(`Write ${count} ideas; you wrote ${v.ideas.length}.`);
      v.ideas.forEach((d, i) => {
        if (d.hook.hook_type !== d.recipe.hook_type) p.push(`ideas.${i}: hook.hook_type and recipe.hook_type must be the same.`);
        if (d.recipe.kind === "gameplay" && !d.recipe.site) p.push(`ideas.${i}: a gameplay idea needs recipe.site (house or mine).`);
        if (!d.recipe.kind) p.push(`ideas.${i}: set recipe.kind ("story" or "gameplay").`);
        if (d.recipe.kind !== "gameplay" && !ft?.landscape && !d.recipe.site) p.push(`ideas.${i}: a story is played at a site: set recipe.site (house or mine).`);
        if (d.recipe.kind === "gameplay" && ft?.landscape) p.push(`ideas.${i}: a long video can't be gameplay yet; write a story.`);
        p.push(...textProblems(`ideas.${i}.`, d.beats.map((b) => b.text), { title_lines: d.title_lines }));
      });
      return p;
    },
  });
  return { value, tries, prompt };
}

// ---------------------------------------------------------------- stage 2: uniqueness gate
export const uniqueness: StageFn = async (ctx) => {
  const { store, provider } = creative(ctx);
  const src = JSON.parse(readFileSync(path.join(ctx.dirOf("ideation"), "drafts.json"), "utf8")) as
    { prompt: string; model: string; drafts: z.infer<typeof IdeaDraft>[] };
  const drafts = src.drafts.map((d) => IdeaDraft.parse(d));
  const already = store.list({ batch: ctx.job.id, limit: 100 });
  if (already.length) {
    ctx.log(`these ideas were checked on an earlier try (${already.length})`);
    return { proposed: already.filter((r) => r.status === "proposed").length, duplicate: already.filter((r) => r.status === "duplicate").length };
  }
  const past = store.past(ctx.job.game_slug);
  const titles = store.usedTitles(ctx.job.game_slug);
  const report: { title: string; status: string; reasons: string[]; similarity: number | null; round: number }[] = [];
  let proposed = 0, checked = 0;
  const gate = async (batch: z.infer<typeof IdeaDraft>[], round: number, model: string) => {
  ctx.progress(0.1 + round * 0.3, `reading the meaning of ${batch.length} idea${batch.length === 1 ? "" : "s"} with ${provider.embedModel}`);
  const vecs = await provider.embed(batch.map(ideaText), ctx.signal);
  const copies: string[] = [];
  batch.forEach((d, i) => {
    const title = d.title_lines.join(" ");
    const g = gateReasons(d, vecs[i] ?? null, past);
    const reasons = [...g.reasons];
    const t = closestTitle(title, titles);
    if (t.score >= GATE.title_similarity) reasons.push(`The title is too close to "${t.title}" (${t.score.toFixed(2)}).`);
    const status: Status = reasons.length ? "duplicate" : "proposed";
    if (status === "proposed") proposed++;
    else copies.push(`${title}: ${reasons.join(" ")}`);
    store.add({ game_slug: ctx.job.game_slug, batch_job: ctx.job.id, format: ctx.job.format, status, draft: d, reasons,
      similarity: g.similarity, video_job: null, prompt: src.prompt, model }, vecs[i] ?? null);
    // later ideas in this batch are compared with this one too
    past.unshift({ id: `batch-${checked + i}`, title, text: ideaText(d), recipe: null, created_at: now(), vec: vecs[i] });
    titles.push(title);
    report.push({ title, status, reasons, similarity: g.similarity, round });
    ctx.log(`${status === "proposed" ? "NEW " : "SAME"}  ${title}${reasons.length ? `: ${reasons.join(" ")}` : ""}`);
  });
  checked += batch.length;
  return copies;
  };

  let copies = await gate(drafts, 0, src.model);
  // an idea too close to an earlier video or idea is not the end: ask for a different one in its place
  for (let round = 1; round <= REWRITE_ROUNDS && copies.length; round++) {
    ctx.log(`${copies.length} idea${copies.length === 1 ? " was" : "s were"} too close to earlier work; asking for ${copies.length} different one${copies.length === 1 ? "" : "s"} (round ${round} of ${REWRITE_ROUNDS})`);
    const note = [`Write ${copies.length} idea${copies.length === 1 ? "" : "s"} unlike every earlier video and idea. These were turned away for being too close:`, ...copies.map((c) => `- ${c}`)].join("\n");
    let fresh: z.infer<typeof IdeaDraft>[];
    try {
      fresh = (await writeIdeas(ctx, copies.length, [note], 0.1 + round * 0.3 - 0.15)).value.ideas.slice(0, copies.length);
    } catch (e) {
      if (ctx.signal.aborted) throw e;
      ctx.log(`could not write new ideas this time (${(e as Error).message}); keeping the ones I have`);
      break;
    }
    copies = await gate(fresh, round, provider.model);
  }
  writeFileSync(path.join(ctx.dir, "gate.json"), JSON.stringify({ limits: GATE, ideas: report }, null, 2));
  ctx.log(`${proposed} of ${checked} ideas are new enough; they wait for you on the Ideas screen`);
  return { proposed, duplicate: checked - proposed };
};

/** How many times the gate asks the writer for new ideas in place of ones too close to earlier work. */
export const REWRITE_ROUNDS = 2;

export const IDEAS_STAGES: Record<string, StageFn> = { ideation, uniqueness };

// ---------------------------------------------------------------- stage 3: shot list from an approved idea
/**
 * Slips a model makes that don't change what is said or shown, fixed here instead of asking again:
 * - a story shot list (mc_world) has no house parts (they belong to gameplay), so they are dropped;
 * - a second shot in a beat must name the narration word it cuts on; when it names none, or a word that isn't
 *   in the line, the cut goes at an even share of the line's words.
 */
export function tidyShotList(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw;
  const idea = raw as { template?: unknown; beats?: { text?: unknown; shots?: Record<string, unknown>[] }[] };
  if (!Array.isArray(idea.beats)) return raw;
  const play = idea.template === "mc_play";
  return { ...idea, beats: idea.beats.map((b) => {
    if (!b || !Array.isArray(b.shots)) return b;
    const words = typeof b.text === "string" ? b.text.split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}'-]/gu, "")).filter(Boolean) : [];
    const n = b.shots.length;
    return { ...b, shots: b.shots.map((sh, k) => {
      if (!sh || typeof sh !== "object") return sh;
      const out: Record<string, unknown> = { ...sh };
      if (!play) { delete out.part; delete out.moment; }
      const at = typeof out.at === "string" ? out.at.trim() : "";
      const inLine = at && typeof b.text === "string" && b.text.toLowerCase().includes(at.toLowerCase());
      if (k > 0 && !inLine && words.length > 1) out.at = words[Math.min(words.length - 1, Math.max(1, Math.round((words.length * k) / n)))];
      return out;
    }) };
  }) };
}

/**
 * What the idea's kind already decides, filled in for the model: a small model writes first-person shots for a
 * played story but leaves out "template" (it then reads as mc_world and every try fails the same way).
 * The template follows the kind; the site follows the idea; a house story that builds nothing starts built.
 */
export function fillKind(raw: unknown, want: { kind: (typeof KINDS)[number]; site?: (typeof SITES)[number] }, format: string): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const idea = { ...(raw as Record<string, unknown>) };
  const play = want.kind === "gameplay" || playedStory(format);
  idea.template = play ? "mc_play" : "mc_world";
  if (!play) return idea;
  if (want.site) idea.site = want.site;
  const beats = Array.isArray(idea.beats) ? (idea.beats as { shots?: { part?: unknown }[] }[]) : [];
  const builds = beats.some((b) => Array.isArray(b?.shots) && b.shots.some((x) => typeof x?.part === "string" && x.part !== "tree"));
  if (want.kind === "story" && (idea.site ?? "house") === "house" && idea.built === undefined && !builds) idea.built = true;
  // a fight or a hurt is with a zombie, and zombies are out only at sunset or night
  idea.beats = beats.map((b) => !b || !Array.isArray(b.shots) ? b : { ...b, shots: b.shots.map((x) => {
    const sh = x as Record<string, unknown>;
    if (sh?.moment !== "fight" && sh?.moment !== "hurt") return sh;
    return { ...sh, subject: "zombie", time: sh.time === "night" ? "night" : "sunset" };
  }) });
  return idea;
}

/** Words in lines of at most `max` letters (at most `lines` of them), or null when a word is too long. */
export function wrapLines(text: string, max = 18, lines = 3): string[] | null {
  const out: string[] = [];
  for (const w of text.trim().split(/\s+/).filter(Boolean)) {
    if (w.length > max) return null;
    const last = out.at(-1);
    if (last !== undefined && last.length + 1 + w.length <= max) out[out.length - 1] = `${last} ${w}`;
    else out.push(w);
  }
  return out.length && out.length <= lines ? out : null;
}

/**
 * A small model cuts a long title down to the line length ("THE FIVE MINUTE HO") instead of splitting it.
 * When its title is a cut-off copy of the approved idea's title, the idea's own title goes in, split into lines.
 */
export function keepTitle(raw: unknown, ideaTitle: string[]): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const idea = raw as Record<string, unknown>;
  const flat = (xs: unknown) => (Array.isArray(xs) ? xs.join(" ") : typeof xs === "string" ? xs : "").toUpperCase().replace(/\s+/g, " ").trim();
  const said = flat(idea.title), want = flat(ideaTitle);
  if (!said || !want || said === want || !want.startsWith(said)) return raw;
  const lines = wrapLines(want);
  return lines ? { ...idea, title: lines } : raw;
}

/** Where an idea that does not say is set: the mine when it is about digging, else the house. */
export function guessSite(d: IdeaDraft): (typeof SITES)[number] {
  const text = [d.premise, d.hook.visual, ...d.beats.map((b) => `${b.text} ${b.on_screen}`)].join(" ").toLowerCase();
  return /\b(mine|mines|mining|digs?|digging|dug|diamonds?|ore|cave|tunnel|pickaxe|staircase)\b/.test(text) ? "mine" : "house";
}

/** The script stage's input for a video job made from an approved idea; written once, then kept. */
export async function shotListFromIdea(ctx: StageContext): Promise<unknown> {
  const file = path.join(ctx.dir, "idea_from_model.json");
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8")).idea;
  const { store, provider } = creative(ctx);
  const id = ctx.input.options?.from_idea ?? "";
  const rec = store.get(id);
  if (!rec) throw new BeeraError("bad_input", `The idea ${id} does not exist.`, { retryable: false });
  if (rec.status !== "approved" && rec.status !== "used") {
    throw new BeeraError("bad_input", `The idea "${rec.draft.title_lines.join(" ")}" is ${rec.status}, not approved.`, { retryable: false });
  }
  const game = ctx.env.game(ctx.job.game_slug);
  if (!game) throw new BeeraError("bad_input", `The game "${ctx.job.game_slug}" has no valid profile.`);
  const format = ctx.job.format;
  const prompt = loadPrompt(ctx.env.repo, "script");
  const f = format as FormatName;
  const limit = FORMAT_TIMING[f]?.landscape ? maxWords(f, 60) : maxWords(f, Math.max(rec.draft.beats.length, 2));
  const lengthRule = FORMAT_TIMING[f]?.landscape
    ? `between ${minWords(f)} and ${limit} words of narration in all, in 30 to ${BEAT_LIMIT[f]} beats of 1 to 3 sentences (most beats 15 to 35 words). Group the beats into chapters, one for each beat of the approved idea: the first beat of each chapter gets a label, the chapter's name in capitals.`
    : `at most ${limit} words of narration in all.`;
  const notes = store.recentVideos(game.slug).filter((v) => v.review_notes).map((v) => `${v.title}: ${v.review_notes}`);
  const want = { kind: rec.draft.recipe.kind ?? "story", site: rec.draft.recipe.site ?? guessSite(rec.draft) } as const;
  const messages = fill(prompt, {
    game_name: game.name, bible: bibleText(game), idea: rec.draft, format, length_rule: lengthRule,
    kind_rules: kindRules(want.kind, want.site, format),
    cameras: (want.kind === "gameplay" || playedStory(format) ? CAMERAS : WORLD_CAMERAS).join(", "), subjects: SUBJECTS.join(", "), actions: ACTIONS.join(", "), times: TIMES.join(", "),
    weather: WEATHER.join(", "), moods: MOODS.join(", "), looks: LOOKS.join(", "), sfx: SFX.join(", "),
    notes: lines(notes, "none"), errors: "",
  });
  ctx.progress(0.1, `${provider.model} is writing the shot list`);
  const { value, tries } = await askJson({
    provider, store, budget: ctx.env.settings().llm.monthly_budget_usd, messages, schema: Idea, prompt: prompt.ref,
    job: ctx.job.id, stage: "script", signal: ctx.signal, log: ctx.log, temperature: 0.4,
    check: (v) => shotListProblems(v, format, want),
    tidy: (raw) => tidyShotList(keepTitle(fillKind(raw, want, format), rec.draft.title_lines)),
  });
  writeFileSync(file, JSON.stringify({ idea_id: rec.id, prompt: prompt.ref, model: provider.model, tries, idea: value }, null, 2));
  store.decide(rec.id, "used", null, ctx.job.id);
  ctx.log(`shot list written from idea ${rec.id} by ${provider.model} (${prompt.ref}, ${tries} tr${tries === 1 ? "y" : "ies"})`);
  return value;
}

// ---------------------------------------------------------------- stage 11: titles and tags
const hashtag = (h: string) => (h.startsWith("#") ? h : `#${h}`);

/** Problems with metadata against the channel's rules: length, honesty markers, used titles, hashtags, CTA. */
export function metadataProblems(m: VideoMetadata, o: { used: string[]; hashtags: string[]; cta: string }) {
  const p: string[] = [];
  if (m.youtube.title.length > 70) p.push(`youtube.title has ${m.youtube.title.length} characters; keep it under 70.`);
  for (const [where, t] of [["youtube.title", m.youtube.title], ["facebook.title", m.facebook.title]] as const) {
    const c = closestTitle(t, o.used);
    if (c.score >= GATE.title_similarity) p.push(`${where} "${t}" is too close to the used title "${c.title}"; write a different one.`);
  }
  const have = new Set(m.instagram.hashtags.map((h) => hashtag(h).toLowerCase()));
  const missing = o.hashtags.map(hashtag).filter((h) => !have.has(h.toLowerCase()));
  if (missing.length) p.push(`instagram.hashtags must include ${missing.join(" ")}.`);
  if (o.cta && !m.youtube.description.includes(o.cta.trim())) p.push(`youtube.description must end with: ${o.cta.trim()}`);
  return p;
}

/** The model writes the words around the finished video (videos made from an approved idea). */
export async function metadataFromModel(ctx: StageContext, o: { narration: string; title_card: string; game: GameProfile; used: string[] }) {
  const { store, provider } = creative(ctx);
  const prompt = loadPrompt(ctx.env.repo, "metadata");
  const hashtags = o.game.hashtags_base ?? [];
  const cta = o.game.cta ?? "";
  const messages = fill(prompt, {
    game_name: o.game.name, narration: o.narration, title_card: o.title_card, format: ctx.job.format,
    language: o.game.languages?.[0] === "en" ? "English" : (o.game.languages?.[0] ?? "English"),
    cta: cta || "(none)", hashtags_base: hashtags.map(hashtag).join(" ") || "(none)",
    used_titles: lines(o.used.slice(0, 60)), made_for_kids: o.game.audience?.made_for_kids ? "made for kids" : "not made for kids",
  });
  ctx.progress(0.3, `${provider.model} is writing the titles`);
  const { value, tries } = await askJson({
    provider, store, budget: ctx.env.settings().llm.monthly_budget_usd, messages, schema: VideoMetadata, prompt: prompt.ref,
    job: ctx.job.id, stage: "metadata", signal: ctx.signal, log: ctx.log, temperature: 0.7,
    check: (v) => metadataProblems(v, { used: o.used, hashtags, cta }),
  });
  return { metadata: value, prompt: prompt.ref, model: provider.model, tries };
}