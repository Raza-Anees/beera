// Phase 4: titles and tags, and the title and thumbnail compared with earlier videos.
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { EXAMPLE_IDEA, GameProfile, Idea, Settings, type Job, type NewJob, type Stage, type VideoMetadata } from "@beera/shared";
import { metadataProblems } from "../src/creative.ts";
import { metadata } from "../src/stages/video/index.ts";
import { detect } from "../src/tools.ts";
import type { StageContext } from "../src/runner.ts";
import { tempHome } from "./helpers.ts";

const game = GameProfile.parse({ name: "Minecraft", slug: "minecraft", formats_enabled: ["short_30"], hashtags_base: ["#minecraft"], cta: "Follow for part two." });

const good: VideoMetadata = {
  youtube: { title: "Gary Builds A Dirt House", description: "Gary learns about roofs.\n\nFollow for part two.", tags: ["minecraft"], pinned_comment: "" },
  instagram: { caption: "Gary learns about roofs.", hashtags: ["#minecraft", "#shorts"] },
  facebook: { title: "Gary Builds A Dirt House", description: "Gary learns about roofs." },
  thumbnail_text: ["DIRT HOUSE"],
};

describe("title and tag rules", () => {
  const o = { used: ["The Last Torch"], hashtags: ["#minecraft"], cta: "Follow for part two." };
  it("passes good words", () => expect(metadataProblems(good, o)).toEqual([]));
  it("counts a sequel title as too close", () => {
    const seq = structuredClone(good);
    seq.youtube.title = "The Last Torch Returns";
    expect(metadataProblems(seq, o).join(" ")).toMatch(/too close to the used title "The Last Torch"/);
  });
  it("refuses a long title, a copied title, a missing hashtag and a missing call to action", () => {
    const bad = structuredClone(good);
    bad.youtube.title = "The Last Torch";
    bad.facebook.title = "x".repeat(20) + " and a very long title that keeps going past seventy characters";
    bad.instagram.hashtags = ["#shorts"];
    bad.youtube.description = "Gary learns about roofs.";
    const p = metadataProblems(bad, o).join("\n");
    expect(p).toMatch(/youtube.title "The Last Torch" is too close/);
    expect(p).toMatch(/must include #minecraft/);
    expect(p).toMatch(/must end with: Follow for part two/);
    bad.youtube.title = "y".repeat(80);
    expect(metadataProblems(bad, o).join("\n")).toMatch(/80 characters/);
  });
});

describe("the titles and tags stage", () => {
  it("writes the words of a typed idea and warns when the thumbnail looks like an earlier one", async () => {
    const home = tempHome();
    const ffmpeg = (await detect("ffmpeg", { home: home.dir, settings: Settings.parse({}) })).path!;
    const job = path.join(home.dir, "job"), old = path.join(home.dir, "old");
    for (const d of ["01-script", "09-thumbnail", "10-metadata"]) mkdirSync(path.join(job, d), { recursive: true });
    mkdirSync(path.join(old, "final"), { recursive: true });
    writeFileSync(path.join(job, "01-script", "idea.json"), JSON.stringify(Idea.parse(EXAMPLE_IDEA)));
    const pic = (src: string, out: string) => execFileSync(ffmpeg, ["-y", "-loglevel", "error", "-f", "lavfi", "-i", src, "-frames:v", "1", out]);
    pic("testsrc2=size=640x360", path.join(job, "09-thumbnail", "thumbnail.jpg"));
    pic("testsrc2=size=1280x720", path.join(old, "final", "thumbnail.jpg"));   // the same picture, bigger
    const dirs: Record<string, string> = { script: "01-script", thumbnail: "09-thumbnail", metadata: "10-metadata" };
    const lines: string[] = [];
    const ctx = {
      job: { id: "j1", game_slug: "minecraft", kind: "video", format: "short_30", folder: job, title: "THE LAST TORCH", stages: [] } as unknown as Job,
      stage: { name: "metadata", idx: 9 } as Stage, input: { game: "minecraft", kind: "video", idea: EXAMPLE_IDEA } as NewJob,
      attempt: 1, dir: path.join(job, "10-metadata"), signal: new AbortController().signal, log: (l: string) => lines.push(l), progress: () => {},
      env: { home: home.dir, repo: home.dir, settings: () => Settings.parse({}), tool: async () => ffmpeg, versions: async () => ({}), game: () => game,
        creative: { past: () => [{ id: "idea-1", title: "Gary Builds A House" }], earlierVideos: () => [{ id: "old", title: "THE LAST TORCH", folder: old }] } as never },
      outputs: {}, dirOf: (n: string) => path.join(job, dirs[n]!),
    } as StageContext;
    try {
      const out = (await metadata(ctx)) as { source: string; warnings: string[]; thumb_hash: string };
      expect(out.source).toBe("typed idea");
      expect(out.thumb_hash).toMatch(/^[0-9a-f]{16}$/);
      const m = JSON.parse(readFileSync(path.join(job, "10-metadata", "metadata.json"), "utf8"));
      expect(m.youtube.title).toBe("The Last Torch");
      expect(m.instagram.hashtags).toEqual(["#minecraft", "#shorts"]);
      expect(m.youtube.description).toMatch(/Follow for part two\./);
      // an earlier video with the same title and the same picture: both warn
      expect(out.warnings).toEqual(["title", "thumbnail"]);
      expect(lines.join("\n")).toMatch(/WARN  Title unlike earlier ones +closest: "THE LAST TORCH" \(100% alike/);
      expect(lines.join("\n")).toMatch(/WARN  Thumbnail unlike earlier ones +closest: "THE LAST TORCH" \(\d of 64/);
    } finally {
      home.cleanup();
    }
  });
});