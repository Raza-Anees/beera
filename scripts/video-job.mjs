// Run one video job from the command line, without the window (for testing and for the gaming PC).
//
//   node scripts/video-job.mjs [--idea idea.json] [--profile smoke|test|final] [--home <Beera folder>]
//                              [--break silence,freeze,loudness,black]   (spoil the first edit, to test the checks)
//   node scripts/video-job.mjs --resume <job id> [--home <Beera folder>]     (carry on with a stopped job)
//   node scripts/video-job.mjs --resume <job id> --from edit [--home ...]  (run a stopped or failed job again from a stage)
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
const resume = arg("resume");
const job = resume ? core.queue.job(resume) : core.createJob({ game: arg("game", "minecraft"), kind: "video", format: arg("format", "short_30"),
  title: idea.title.join(" "), options: { profile, break: (arg("break", "") || "").split(",").filter(Boolean) }, idea });
if (!job) { console.log(`no job ${resume}`); process.exit(1); }
// --from <stage>: run a stopped or failed job again from that stage (the ones before it stay done)
const from = arg("from");
if (resume && from) {
  const st = job.stages.find((s) => s.name === from);
  if (!st || !core.queue.retryFrom(job.id, st.idx)) { console.log(`can't run ${job.id} again from "${from}"`); process.exit(1); }
}
console.log(`job ${job.id} in ${job.folder} (${resume ? "resumed" : `profile ${profile}`})`);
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
    else if (j && (Date.now() - t0) % 60000 < 1000) console.log(`.. ${j.stages.map((s) => `${s.name}:${s.status}`).join(" ")}`);
  }, 1000);
});
off();
console.log(`job ${end.status} in ${((Date.now() - t0) / 60000).toFixed(1)} min; re-runs ${JSON.stringify(end.rework)}; review ${end.review.status}; folder ${path.relative(process.cwd(), end.folder)}`);
await core.shutdown("done");
process.exit(end.status === "done" ? 0 : 1);
