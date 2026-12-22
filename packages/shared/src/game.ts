// Game profile: games/<slug>/game.yaml (tracked in Git). BUILD_SPEC.md section 5.
import { z } from "zod";

export const SLUG = /^[a-z0-9][a-z0-9-]{1,40}$/;
export const FORMATS = ["short_30", "short_60", "long"] as const;
export const PLATFORMS = ["youtube", "facebook", "instagram"] as const;
export const GENRES = ["casual", "puzzle", "simulation", "racing", "action", "sandbox", "adventure", "strategy", "other"] as const;

export const Format = z.enum(FORMATS);
export const Platform = z.enum(PLATFORMS);

const list = z.array(z.string().min(1)).default([]);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "time as HH:MM");

export const ScheduleRule = z.object({
  platform: Platform,
  format: Format,
  per: z.enum(["day", "week"]).default("week"),
  count: z.number().int().min(0).max(50),
  windows: z.array(z.object({ start: hhmm, end: hhmm })).default([{ start: "17:00", end: "20:00" }]),
  timezone: z.string().min(1).default("UTC"),
  daily_cap: z.number().int().min(0).max(20).default(1),
});

const account = (idName: string) =>
  z.object({
    [idName]: z.string().default(""),
    // the token itself lives in the OS keychain; this is only its name there
    token_ref: z.string().default(""),
  });

export const GameProfile = z.object({
  name: z.string().min(1, "the game needs a name"),
  slug: z.string().regex(SLUG, "lower-case letters, digits and dashes, 2-41 characters"),
  genre: z.enum(GENRES).default("other"),
  // Not in the spec: whether you made the game, or own a copy of someone else's.
  // It changes the licence rules (docs/RISKS.md section 1).
  ownership: z.enum(["developer", "licensed-copy"]).default("developer"),
  store_links: z.object({
    play_store: z.string().default(""),
    app_store: z.string().default(""),
    other: z.string().default(""),
  }).default({ play_store: "", app_store: "", other: "" }),
  audience: z.object({
    age_min: z.number().int().min(0).max(99).default(13),
    age_max: z.number().int().min(0).max(99).default(99),
    // never guessed: null means "not decided yet" and blocks publishing later
    made_for_kids: z.boolean().nullable().default(null),
  }).default({ age_min: 13, age_max: 99, made_for_kids: null }),
  languages: z.array(z.string().min(2)).default(["en"]),
  brand: z.object({
    logo: z.string().default(""),
    colours: list,
    fonts: list,
    caption_style: z.string().default("bold-outline-yellow-active"),
    end_card: z.string().default(""),
  }).default({ logo: "", colours: [], fonts: [], caption_style: "bold-outline-yellow-active", end_card: "" }),
  bible: z.object({
    core_loop: z.string().default(""),
    mechanics: list,
    characters: list,
    vehicles: list,
    levels_items: list,
    usps: list,
    tone: z.string().default(""),
    never_show: list,
    sample_clips: list,
    places: list,           // where a video can be set (what the templates can draw)
    story_engines: list,    // kinds of story that keep ideas from all being the same
  }).default({ core_loop: "", mechanics: [], characters: [], vehicles: [], levels_items: [], usps: [], tone: "", never_show: [], sample_clips: [], places: [], story_engines: [] }),
  asset_packs: z.object({
    templates: list, characters: list, environments: list, props: list,
  }).default({ templates: [], characters: [], environments: [], props: [] }),
  accounts: z.object({
    youtube: account("channel_id").default({ channel_id: "", token_ref: "" }),
    facebook: account("page_id").default({ page_id: "", token_ref: "" }),
    instagram: account("account_id").default({ account_id: "", token_ref: "" }),
  }).default({
    youtube: { channel_id: "", token_ref: "" },
    facebook: { page_id: "", token_ref: "" },
    instagram: { account_id: "", token_ref: "" },
  }),
  schedule: z.array(ScheduleRule).default([]),
  formats_enabled: z.array(Format).min(1, "enable at least one format").default(["short_60"]),
  // the spec: off by default, per game
  auto_publish: z.boolean().default(false),
  hashtags_base: list,
  cta: z.string().default(""),
});

export type GameProfile = z.infer<typeof GameProfile>;
export type GameProfileInput = z.input<typeof GameProfile>;
export type ScheduleRule = z.infer<typeof ScheduleRule>;

export const newGame = (name: string, slug: string): GameProfile => GameProfile.parse({ name, slug });

export const slugify = (name: string) =>
  name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 41);
