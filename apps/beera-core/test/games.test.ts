import { afterAll, describe, expect, it } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { GameProfile, slugify } from "@beera/shared";
import { openDb } from "../src/db.ts";
import { Games } from "../src/games.ts";
import { tempHome } from "./helpers.ts";

const home = tempHome();
const db = openDb(path.join(home.dir, "g.db"));
const games = new Games(path.join(home.dir, "games"), db);
afterAll(() => { db.$client.close(); home.cleanup(); });

describe("game profiles", () => {
  it("a new game is safe by default: auto-publish off, made-for-kids not decided", () => {
    const g = games.create("Block World", "block-world");
    expect(g.auto_publish).toBe(false);
    expect(g.audience.made_for_kids).toBeNull();
    expect(g.formats_enabled).toEqual(["short_60"]);
    expect(readFileSync(games.file("block-world"), "utf8")).toMatch(/Never put tokens/);
  });

  it("refuses a second game with the same short name", () => {
    expect(() => games.create("Again", "block-world")).toThrow(/already exists/);
  });

  it("saves edits and keeps the database copy in step", () => {
    const g = games.read("block-world").profile!;
    games.save("block-world", { profile: { ...g, genre: "sandbox", ownership: "licensed-copy" } });
    expect(games.read("block-world").profile!.genre).toBe("sandbox");
    const row = db.$client.prepare("SELECT ownership FROM games WHERE slug = ?").get("block-world") as { ownership: string };
    expect(row.ownership).toBe("licensed-copy");
  });

  it("rejects bad edits with the field named, and writes nothing", () => {
    const before = games.yaml("block-world");
    expect(() => games.save("block-world", { yaml: "name: X\nslug: block-world\ngenre: opera\n" })).toThrow(/genre/);
    expect(() => games.save("block-world", { yaml: "name: [unclosed" })).toThrow(/YAML/);
    expect(() => games.save("block-world", { yaml: "name: X\nslug: other\n" })).toThrow(/can't be changed/);
    expect(games.yaml("block-world")).toBe(before);
  });

  it("reports a broken file on disk instead of crashing", () => {
    games.create("Broken", "broken");
    writeFileSync(games.file("broken"), "name: Broken\nslug: broken\nformats_enabled: []\n");
    const e = games.list().find((x) => x.slug === "broken")!;
    expect(e.profile).toBeNull();
    expect(e.problems.join()).toMatch(/formats_enabled/);
  });

  it("turns a name into a short name", () => {
    expect(slugify("Gary vs The Sun!")).toBe("gary-vs-the-sun");
    expect(GameProfile.safeParse({ name: "x", slug: "Bad Slug" }).success).toBe(false);
  });
});
