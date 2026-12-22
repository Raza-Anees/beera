// A video idea typed in by hand (Phase 2; Claude writes these from Phase 4) and the shot list made from it.
import { z } from "zod";

export const CAMERAS = ["wide", "orbit", "push_in", "pull_out", "track", "low", "close", "over_shoulder", "top", "first_person"] as const;
// mc_world has no player view; first_person is mc_play's (the hand, the crosshair, the hotbar)
export const WORLD_CAMERAS = CAMERAS.filter((c) => c !== "first_person");
export const SUBJECTS = ["steve", "zombie", "creeper", "none"] as const;
export const ACTIONS = ["idle", "walk", "run", "hop", "wave", "look"] as const;
export const TIMES = ["dawn", "day", "sunset", "night"] as const;
export const WEATHER = ["clear", "rain"] as const;
export const MOODS = ["warm", "tense"] as const;

/**
 * The narrator voices (Kokoro, Apache-2.0; a: American, b: British). "auto" lets the voice stage pick one that
 * suits the mood and that the last two videos of the game did not use, so the channel doesn't sound the same.
 */
export const VOICES = [
  { id: "am_michael", name: "Michael", who: "American man, warm", moods: ["warm"] },
  { id: "am_puck", name: "Puck", who: "American man, lively", moods: ["warm"] },
  { id: "af_heart", name: "Heart", who: "American woman, warm", moods: ["warm"] },
  { id: "af_bella", name: "Bella", who: "American woman, bright", moods: ["warm"] },
  { id: "bm_fable", name: "Fable", who: "British man, storyteller", moods: ["warm", "tense"] },
  { id: "bf_emma", name: "Emma", who: "British woman, clear", moods: ["warm"] },
  { id: "am_fenrir", name: "Fenrir", who: "American man, deep", moods: ["tense"] },
  { id: "am_onyx", name: "Onyx", who: "American man, low and calm", moods: ["tense"] },
  { id: "bm_george", name: "George", who: "British man, serious", moods: ["tense"] },
  { id: "af_nicole", name: "Nicole", who: "American woman, soft and close", moods: ["tense"] },
  { id: "am_liam", name: "Liam", who: "American man, the first voice", moods: [] },
] as const;
export const LOOKS = ["none", "vivid", "warm", "cool", "night"] as const;
export const SFX = ["place", "thud", "step", "hop", "leaf", "plop", "bubble", "grow", "glass", "flame", "tick", "tock",
  "count", "blink", "whoosh", "rain", "sizzle", "riser", "splash", "groan", "sting", "safe", "sunrise", "chime"] as const;
// mc_play story moments (blender/templates/mc_play_logic.py): played as the game plays them
export const MOMENTS = ["fight", "hurt", "eat", "hide"] as const;
export const MOMENT_LABEL: Record<(typeof MOMENTS)[number], string> = {
  fight: "Fight a zombie with an iron sword (3 hits, it falls and goes up in smoke)",
  hurt: "A zombie hits the player (3 health, red flash, knocked back)",
  eat: "Eat bread (the food bar fills; only when hungry)",
  hide: "Run into the house and shut the door",
};
// a house that stands from the start (built: true) has every part but the tree
export const BUILT_PARTS = ["table", "foundation", "walls", "windows", "roof", "torches", "door"] as const;
export const TEMPLATES = ["mc_world", "mc_play"] as const;
// mc_play: what the player does, in the order the game allows (blender/templates/mc_play_logic.py)
export const SITES = ["house", "mine"] as const;
export const SITE_PARTS = {
  house: ["tree", "table", "foundation", "walls", "windows", "roof", "torches", "door"],
  mine: ["entrance", "stairs", "coal", "torch", "iron", "deep", "lava", "diamonds"],
} as const;
export const PARTS = [...SITE_PARTS.house, ...SITE_PARTS.mine] as const;
export const PART_LABEL: Record<(typeof PARTS)[number], string> = {
  tree: "Chop a tree", table: "Put down a crafting table", foundation: "Lay the foundation", walls: "Build the walls",
  windows: "Put in the windows", roof: "Build the roof (from inside)", torches: "Place torches", door: "Put in the door",
  entrance: "Dig into the hill", stairs: "Dig a staircase down", coal: "Mine coal", torch: "Light the stairs",
  iron: "Mine iron", deep: "Cut: deep down, with an iron pickaxe", lava: "Find lava, wall it off", diamonds: "Mine diamonds",
};

export const CAMERA_LABEL: Record<(typeof CAMERAS)[number], string> = {
  wide: "Wide, high", orbit: "Circle around", push_in: "Push in", pull_out: "Pull out", track: "Track alongside",
  low: "Low angle", close: "Close-up", over_shoulder: "Over the shoulder", top: "From above",
  first_person: "First person",
};

const line = (max: number) => z.string().trim().min(1).max(max);

export const Shot = z.object({
  camera: z.enum(CAMERAS).default("orbit"),
  subject: z.enum(SUBJECTS).default("steve"),
  action: z.enum(ACTIONS).default("idle"),
  time: z.enum(TIMES).default("day"),
  lapse: z.boolean().default(false),          // a whole day goes past during this shot
  weather: z.enum(WEATHER).default("clear"),
  at: z.string().trim().max(30).optional(),   // a second shot in a beat starts on this word
  part: z.enum(PARTS).optional(),             // mc_play: what the player does in this shot
  moment: z.enum(MOMENTS).optional(),         // mc_play: a story moment instead of a part
});
export type Shot = z.infer<typeof Shot>;

export const Cue = z.object({ type: z.enum(SFX), word: z.string().trim().max(30).optional() });

export const Beat = z.object({
  text: z.string().trim().min(2, "a beat needs some narration").max(240),
  label: z.string().trim().max(24).optional(),
  shots: z.array(Shot).min(1).max(3).default([Shot.parse({})]),
  sfx: z.array(Cue).max(6).default([]),
});
export type Beat = z.infer<typeof Beat>;

export const Idea = z.object({
  template: z.enum(TEMPLATES).default("mc_world"),
  site: z.enum(SITES).default("house"),       // mc_play only: where the playing happens
  built: z.boolean().default(false),          // mc_play house: it stands from the first frame (a story, not a build)
  title: z.array(line(18)).min(1).max(3),
  subtitle: z.string().trim().max(44).default(""),
  voice: z.string().trim().min(2).default("auto"),     // "auto" or a VOICES id
  voice_speed: z.number().min(0.7).max(1.3).default(1.0),
  mood: z.enum(MOODS).default("warm"),
  look: z.enum(LOOKS).default("vivid"),
  beats: z.array(Beat).min(2, "at least 2 beats").max(120),       // per format: BEAT_LIMIT
  end_card: z.array(line(18)).min(1).max(3),
  thumb: z.array(line(18)).min(1).max(3),
  thumb_beat: z.number().int().min(0).default(0),
  description: z.string().max(4000).default(""),
  tags: z.array(z.string().trim().min(1).max(40)).max(30).default([]),
  seed: z.number().int().min(0).max(1_000_000).default(1),
}).superRefine((idea, ctx) => {
  if (idea.thumb_beat >= idea.beats.length) ctx.addIssue({ code: "custom", path: ["thumb_beat"], message: "no beat with that number" });
  const order: readonly string[] = SITE_PARTS[idea.site];
  let last = -1;
  idea.beats.forEach((b, i) => b.shots.forEach((s, k) => {
    const at = ["beats", i, "shots", k];
    if (idea.template === "mc_world") {
      if (s.camera === "first_person") ctx.addIssue({ code: "custom", path: [...at, "camera"], message: "first person needs the mc_play template" });
      if (s.part) ctx.addIssue({ code: "custom", path: [...at, "part"], message: "parts need the mc_play template" });
      if (s.moment) ctx.addIssue({ code: "custom", path: [...at, "moment"], message: "moments need the mc_play template" });
      return;
    }
    if (s.part && s.moment) ctx.addIssue({ code: "custom", path: [...at, "moment"], message: "a shot does one thing: a part or a moment" });
    if (idea.built && s.part && (BUILT_PARTS as readonly string[]).includes(s.part)) {
      ctx.addIssue({ code: "custom", path: [...at, "part"], message: `the house is already built: no "${s.part}" (only "tree" is left)` });
    }
    if (s.moment && idea.site === "mine" && s.moment !== "eat") {
      ctx.addIssue({ code: "custom", path: [...at, "moment"], message: `"${s.moment}" needs the house; in the mine only "eat"` });
    }
    if ((s.moment === "fight" || s.moment === "hurt") && s.subject !== "zombie") {
      ctx.addIssue({ code: "custom", path: [...at, "subject"], message: `"${s.moment}" needs subject "zombie"` });
    }
    if (s.moment === "hide" && !idea.built && !idea.beats.slice(0, i + 1).some((bb, ii) => bb.shots.some((ss, kk) => ss.part === "door" && (ii < i || kk < k)))) {
      ctx.addIssue({ code: "custom", path: [...at, "moment"], message: 'hide needs the door: set "built": true or build the door first' });
    }
    if ((s.moment === "fight" || s.moment === "hurt") && idea.beats.slice(0, i + 1).some((bb, ii) => bb.shots.some((ss, kk) => ss.moment === "hide" && (ii < i || kk < k)))) {
      ctx.addIssue({ code: "custom", path: [...at, "moment"], message: "after hiding the player is inside, where zombies can't get in" });
    }
    if (s.weather === "rain") ctx.addIssue({ code: "custom", path: [...at, "weather"], message: "gameplay videos have no rain yet" });
    if (s.part) {
      const n = order.indexOf(s.part);
      if (n < 0) ctx.addIssue({ code: "custom", path: [...at, "part"], message: `"${s.part}" is not part of the ${idea.site} site (${order.join(", ")})` });
      else if (n <= last) ctx.addIssue({ code: "custom", path: [...at, "part"], message: `"${s.part}" comes too late: the order is ${order.join(", ")}, each once` });
      else last = n;
    }
    if (s.subject === "zombie" || s.subject === "creeper") {
      if (idea.site === "mine") ctx.addIssue({ code: "custom", path: [...at, "subject"], message: "the mine has no room for mobs yet" });
      else if (s.time === "day" || s.time === "dawn") ctx.addIssue({ code: "custom", path: [...at, "time"], message: `a ${s.subject} comes out at sunset or night (zombies burn in daylight)` });
    }
  }));
  idea.beats.forEach((b, i) => {
    b.shots.forEach((s, k) => {
      if (k > 0 && !s.at) ctx.addIssue({ code: "custom", path: ["beats", i, "shots", k, "at"], message: "a second shot needs the word it starts on" });
      if (s.at && !b.text.toLowerCase().includes(s.at.toLowerCase())) {
        ctx.addIssue({ code: "custom", path: ["beats", i, "shots", k, "at"], message: `"${s.at}" is not in this beat's narration` });
      }
    });
    b.sfx.forEach((c, k) => {
      if (c.word && !b.text.toLowerCase().includes(c.word.toLowerCase())) {
        ctx.addIssue({ code: "custom", path: ["beats", i, "sfx", k, "word"], message: `"${c.word}" is not in this beat's narration` });
      }
    });
  });
});
export type Idea = z.infer<typeof Idea>;
export type IdeaInput = z.input<typeof Idea>;

/** Seconds per format, and the time kept before the first word and after the last one. */
// duration is what the voice is laid out for; the video ends `tail` after the last word, kept within min..max
// long (Phase 8): 5 to 10 minutes, landscape 1920x1080, for YouTube. Its voice is laid out for up to 10
// minutes and the video ends `tail` after the last word; a script that cannot reach 5 minutes is sent back.
export const FORMAT_TIMING = {
  short_30: { duration: 30, min: 25, max: 35, lead: 1.3, tail: 2.6, landscape: false },
  short_60: { duration: 60, min: 45, max: 60, lead: 1.5, tail: 3.4, landscape: false },
  long: { duration: 600, min: 300, max: 600, lead: 2.0, tail: 6.0, landscape: true },
} as const;
export type FormatName = keyof typeof FORMAT_TIMING;

/** Most beats a script may have: a short is a handful of lines, a long video is chapters of them. */
export const BEAT_LIMIT: Record<FormatName, number> = { short_30: 16, short_60: 16, long: 120 };

/** The finished picture: tall for Shorts and Reels, wide for a long YouTube video. */
export function frameSize(format: FormatName): [number, number] {
  return FORMAT_TIMING[format].landscape ? [1920, 1080] : [1080, 1920];
}

// Kokoro am_liam at speed 1.0 says about 4 words a second once silence is trimmed (measured: 19 words in
// 4.7 s); 3.4 leaves room for long words. The voice stage still speeds up a little if a script runs long.
export const WORDS_PER_SECOND = 3.4;

export function wordCount(idea: Pick<Idea, "beats">) {
  return idea.beats.reduce((n, b) => n + b.text.split(/\s+/).filter(Boolean).length, 0);
}

/** Roughly how many words fit, so a too-long script is caught before anything runs. */
export function maxWords(format: keyof typeof FORMAT_TIMING, beats: number, speed = 1.0) {
  const f = FORMAT_TIMING[format];
  if (!f) return 0;
  const room = f.duration - f.lead - f.tail - 0.35 * (beats - 1);
  return Math.floor(room * WORDS_PER_SECOND * Math.min(1.3, speed * 1.15));
}

/** Fewest words that can fill the format's shortest length (only the long format has a floor). */
export function minWords(format: FormatName, speed = 1.0) {
  const f = FORMAT_TIMING[format];
  if (!f.landscape) return 0;
  // Kokoro speaks about 4 words a second; 3.6 with the pauses between beats
  return Math.ceil((f.min - f.lead - f.tail) * 3.6 * Math.min(1.3, speed));
}

export const EXAMPLE_IDEA: IdeaInput = {
  title: ["THE LAST", "TORCH"],
  subtitle: "a 30-second story",
  mood: "tense",
  look: "vivid",
  beats: [
    { text: "Steve had one torch left, and the sun was already going down behind the hills.", label: "ONE TORCH",
      shots: [{ camera: "push_in", subject: "steve", action: "idle", time: "sunset" }] },
    { text: "Home was a long walk away, so he started walking and counted every single block.",
      shots: [{ camera: "track", subject: "steve", action: "walk", time: "sunset" }] },
    { text: "By block forty, the sky was dark. Then he heard it. Gary was back.", label: "UH OH",
      shots: [{ camera: "wide", subject: "steve", action: "walk", time: "night" },
        { camera: "low", subject: "zombie", action: "walk", time: "night", at: "Gary" }],
      sfx: [{ type: "groan", word: "Gary" }] },
    { text: "Steve ran. Gary followed. Nobody was having a good time tonight.",
      shots: [{ camera: "over_shoulder", subject: "steve", action: "run", time: "night" }] },
    { text: "So Steve held his last torch, stood very still, and waited for the sunrise.", label: "THE PLAN",
      shots: [{ camera: "close", subject: "steve", action: "look", time: "night" }],
      sfx: [{ type: "flame", word: "torch" }] },
    { text: "When the sun came up, Gary ran for the shade. Steve waved goodbye.",
      shots: [{ camera: "orbit", subject: "steve", action: "wave", time: "dawn", lapse: true }],
      sfx: [{ type: "sunrise", word: "sun" }] },
  ],
  end_card: ["ALWAYS CARRY", "TWO TORCHES"],
  thumb: ["ONE TORCH.", "ONE NIGHT."],
  thumb_beat: 2,
  description: "Steve has one torch, a long walk home, and a zombie called Gary behind him.",
  tags: ["minecraft", "minecraft animation", "short story"],
  seed: 7,
};

/** A short story told by playing (mc_play): the house stands, a zombie comes, the player fights, eats and hides. */
export const EXAMPLE_PLAYED: IdeaInput = {
  template: "mc_play",
  site: "house",
  built: true,
  title: ["IT HIT ME", "FIRST"],
  subtitle: "night one, played",
  mood: "tense",
  look: "warm",
  beats: [
    { text: "The sun is going down and my house is finally done.", label: "SUNSET",
      shots: [{ camera: "first_person", time: "sunset" }] },
    { text: "Something walks out of the trees. A zombie, coming right at me.",
      shots: [{ camera: "first_person", subject: "zombie", time: "sunset", moment: "hurt" }], sfx: [{ type: "groan", word: "zombie" }] },
    { text: "Okay. Iron sword out. I swing three times and it goes down.", label: "FIGHT",
      shots: [{ camera: "first_person", subject: "zombie", time: "sunset", moment: "fight" }] },
    { text: "I'm starving, so I eat my bread before it gets dark.",
      shots: [{ camera: "first_person", time: "sunset", moment: "eat" }] },
    { text: "Night. I run for the door, get inside and shut it.", label: "HIDE",
      shots: [{ camera: "first_person", time: "night", moment: "hide" }] },
    { text: "Zombies can't open doors. Tonight they only get to look in.",
      shots: [{ camera: "first_person", subject: "zombie", time: "night" }] },
  ],
  end_card: ["SHUT THE", "DOOR"],
  thumb: ["IT HIT", "ME FIRST"],
  thumb_beat: 2,
  description: "Night one: a zombie gets the first hit, then the iron sword comes out.",
  tags: ["minecraft", "minecraft survival", "first night"],
  seed: 11,
};
