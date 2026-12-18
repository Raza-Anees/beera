// Run one video job from the command line, without the window (for testing and for the gaming PC).
//
//   node scripts/video-job.mjs [--idea idea.json] [--profile smoke|test|final] [--home <Beera folder>]
//
// With no --idea it makes the built-in example ("The Last Torch"). Prints each stage as it finishes
// and exits 0 when the final video is packaged.
import { readFileSync } from "node:fs";
import path from "node:path";
import { Core } from "../apps/beera-core/src/core.ts";
import { EXAMPLE_IDEA } from "../packages/shared/src/idea.ts";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const home = arg("home", process.env.BEERA_HOME);
const profile = arg("profile", "test");
const ideaFile = arg("idea");
const idea = ideaFile ? JSON.parse(readFileSync(ideaFile, "utf8").replace(/^﻿/, "")) : EXAMPLE_IDEA;

const core = new Core(home);
core.onExit = () => {};
await core.start(0);
const t0 = Date.now();
const job = core.createJob({ game: arg("game", "minecraft"), kind: "video", format: arg("format", "short_30"),
  title: idea.title.join(" "), options: { profile }, idea });
console.log(`job ${job.id} in ${job.folder} (profile ${profile})`);
const quiet = process.argv.includes("--quiet");
const off = core.events.on((e) => {
  if (e.type === "log" && e.job_id === job.id && !quiet) console.log(`  [${e.idx + 1}] ${e.line}`);
  if (e.type === "stage" && e.stage.job_id === job.id && ["done", "failed"].includes(e.stage.status)) {
    console.log(`== ${e.stage.name}: ${e.stage.status} after ${((Date.now() - t0) / 1000).toFixed(0)}s${e.stage.error ? ` (${e.stage.error.kind}: ${e.stage.error.message})` : ""}`);
  }
});
const end = await new Promise((resolve) => {
  const timer = setInterval(() => {
    const j = core.queue.job(job.id);
    if (j && ["done", "failed", "cancelled"].includes(j.status)) { clearInterval(timer); resolve(j); }
  }, 1000);
});
off();
console.log(`job ${end.status} in ${((Date.now() - t0) / 60000).toFixed(1)} min; folder ${path.relative(process.cwd(), end.folder)}`);
await core.shutdown("done");
process.exit(end.status === "done" ? 0 : 1);
