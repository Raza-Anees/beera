// Game profiles live in games/<slug>/game.yaml (tracked in Git). The database keeps a copy for
// quick lookups; the file is the source of truth.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { eq } from "drizzle-orm";
import { GameProfile, SLUG, newGame } from "@beera/shared";
import type { Db } from "./db.ts";
import { games } from "./schema.ts";
import { BeeraError } from "./errors.ts";
import { now } from "./config.ts";

export type GameEntry = { slug: string; file: string; profile: GameProfile | null; problems: string[] };

const HEADER =
  "# Beera game profile. Edit here or in the app; both are checked against the same rules.\n" +
  "# Never put tokens or passwords in this file: accounts.*.token_ref only names a keychain entry.\n";

export const issues = (e: { issues: { path: PropertyKey[]; message: string }[] }) =>
  e.issues.map((i) => `${i.path.map(String).join(".") || "(file)"}: ${i.message}`);

export class Games {
  dir: string;
  db: Db;

  constructor(dir: string, db: Db) {
    this.dir = dir;
    this.db = db;
  }

  file(slug: string) {
    return path.join(this.dir, slug, "game.yaml");
  }

  read(slug: string): GameEntry {
    const file = this.file(slug);
    if (!existsSync(file)) throw new BeeraError("bad_input", `No game "${slug}".`, { hint: "Create the game first." });
    let raw: unknown;
    try {
      raw = YAML.parse(readFileSync(file, "utf8"));
    } catch (e) {
      return { slug, file, profile: null, problems: [`not valid YAML: ${(e as Error).message}`] };
    }
    const r = GameProfile.safeParse(raw);
    if (!r.success) return { slug, file, profile: null, problems: issues(r.error) };
    if (r.data.slug !== slug) return { slug, file, profile: null, problems: [`slug: "${r.data.slug}" does not match its folder "${slug}"`] };
    this.sync(r.data, file);
    return { slug, file, profile: r.data, problems: [] };
  }

  list(): GameEntry[] {
    if (!existsSync(this.dir)) return [];
    return readdirSync(this.dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(this.file(d.name)))
      .map((d) => this.read(d.name))
      .sort((a, b) => a.slug.localeCompare(b.slug));
  }

  yaml(slug: string) {
    return readFileSync(this.file(slug), "utf8");
  }

  create(name: string, slug: string): GameProfile {
    if (!SLUG.test(slug)) throw new BeeraError("bad_input", `"${slug}" is not a usable short name.`, { hint: "Use lower-case letters, digits and dashes." });
    if (existsSync(this.file(slug))) throw new BeeraError("bad_input", `A game called "${slug}" already exists.`, { hint: "Pick another short name." });
    const profile = newGame(name, slug);
    this.write(profile);
    return profile;
  }

  /** Save from an object or from YAML text. Nothing is written unless it passes every rule. */
  save(slug: string, input: { profile?: unknown; yaml?: string }): GameProfile {
    if (!existsSync(this.file(slug))) throw new BeeraError("bad_input", `No game "${slug}".`);
    let raw = input.profile;
    if (typeof input.yaml === "string") {
      try {
        raw = YAML.parse(input.yaml);
      } catch (e) {
        throw new BeeraError("bad_input", `Not valid YAML: ${(e as Error).message}`, { hint: "Fix the YAML and save again." });
      }
    }
    const r = GameProfile.safeParse(raw);
    if (!r.success) throw new BeeraError("bad_input", issues(r.error).join("\n"), { hint: "Fix the fields listed and save again." });
    if (r.data.slug !== slug) throw new BeeraError("bad_input", "The short name (slug) of a game can't be changed.", { hint: "Create a new game instead." });
    this.write(r.data);
    return r.data;
  }

  private write(profile: GameProfile) {
    const file = this.file(profile.slug);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, HEADER + YAML.stringify(profile, { lineWidth: 0 }));
    this.sync(profile, file);
  }

  private sync(p: GameProfile, file: string) {
    const row = { slug: p.slug, name: p.name, genre: p.genre, ownership: p.ownership, profile_json: JSON.stringify(p), file, updated_at: now() };
    const have = this.db.select({ j: games.profile_json }).from(games).where(eq(games.slug, p.slug)).get();
    if (!have) this.db.insert(games).values(row).run();
    else if (have.j !== row.profile_json) this.db.update(games).set(row).where(eq(games.slug, p.slug)).run();
  }
}
