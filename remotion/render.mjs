// Edit and thumbnail stages, Remotion part. Run by the core as a child process:
//
//   node remotion/render.mjs --job <stage-folder>/job.json
//
// job.json:
//   mode        "video" | "stills" | "frames"   (frames: single pictures at `at` seconds, for checking)
//   public_dir  folder the composition reads its files from (staticFile)
//   timeline    path to timeline.json
//   files       {video, narration, music, sfx, thumb_bg, cover_bg, thumb_bg_before?, cover_bg_before?, preview} names inside public_dir
//   safe        safe-zone fractions (layout.js)
//   out         output file (video) or folder (stills / frames)
//   design, accent, subject_at   stills only: the thumbnail design, its colour, and the subject's place in each picture
//   concurrency how many frames at once
//   composition "Short" (1080x1920, the default) or "Long" (1920x1080)
// Talks back with @@PROGRESS / @@RESULT / @@ERROR lines like the Python steps.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bundle } from "@remotion/bundler";
import { renderMedia, renderStill, selectComposition } from "@remotion/renderer";
import { layout, textBoxes } from "./src/layout.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const emit = (tag, payload) => console.log(`@@${tag} ${payload}`);
const progress = (f, note = "") => emit("PROGRESS", `${Math.max(0, Math.min(1, f)).toFixed(3)} ${note}`.trimEnd());

async function main() {
  const at = process.argv.indexOf("--job");
  if (at < 0) throw new Error("missing --job <job.json>");
  const job = JSON.parse(fs.readFileSync(process.argv[at + 1], "utf8").replace(/^﻿/, ""));
  const timeline = JSON.parse(fs.readFileSync(job.timeline, "utf8"));
  const t0 = Date.now();
  progress(0.02, "bundling the edit project");
  const serveUrl = await bundle({ entryPoint: path.join(here, "src", "index.jsx"), publicDir: job.public_dir });
  console.log(`[edit] bundled in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  const props = { timeline, files: job.files, safe: job.safe };

  if (job.mode === "video") {
    const composition = await selectComposition({ serveUrl, id: job.composition ?? "Short", inputProps: props });
    const L = layout(composition.width, composition.height, job.safe);
    let shown = -1;
    const t1 = Date.now();
    await renderMedia({
      composition, serveUrl, inputProps: props, codec: "h264", crf: 17, pixelFormat: "yuv420p",
      outputLocation: job.out, concurrency: job.concurrency ?? 2, scale: job.scale ?? 1,
      onProgress: ({ progress: p }) => {
        const pct = Math.floor(p * 100);
        if (pct !== shown) {
          shown = pct;
          const took = (Date.now() - t1) / 1000;
          progress(0.05 + 0.95 * p, `${pct}% (${took.toFixed(0)}s)`);
        }
      },
    });
    const result = { video: path.basename(job.out), seconds: Math.round((Date.now() - t0) / 1000),
      width: composition.width, height: composition.height, fps: composition.fps, frames: composition.durationInFrames,
      layout: L, boxes: textBoxes(L) };
    fs.writeFileSync(path.join(path.dirname(job.out), "layout.json"), JSON.stringify(result, null, 2));
    emit("RESULT", JSON.stringify(result));
    return;
  }

  if (job.mode === "frames") {
    const composition = await selectComposition({ serveUrl, id: job.composition ?? "Short", inputProps: { ...props, preview: !!job.files.preview } });
    const out = [];
    for (const sec of job.at) {
      const file = path.join(job.out, `edit_${sec.toFixed(1).padStart(5, "0")}.jpg`);
      await renderStill({ composition, serveUrl, inputProps: { ...props, preview: !!job.files.preview },
        frame: Math.round(sec * timeline.fps), output: file, imageFormat: "jpeg", jpegQuality: 88 });
      out.push(path.basename(file));
    }
    emit("RESULT", JSON.stringify({ frames: out }));
    return;
  }

  // stills: the thumbnail and the cover
  const made = [];
  for (const [id, bg, name, tall] of [["Thumb", "thumb_bg", "thumbnail.jpg", false], ["Cover", "cover_bg", "cover.jpg", true]]) {
    if (!job.files[bg] || !fs.existsSync(path.join(job.public_dir, job.files[bg]))) throw new Error(`${bg} picture is missing`);
    // the design and colour the thumbnail stage picked, and where the subject is in each picture (for the ring)
    // the split design's before half, when the hero stage made one (the same camera, earlier in the video)
    const before = job.files[`${bg}_before`] && fs.existsSync(path.join(job.public_dir, job.files[`${bg}_before`])) ? job.files[`${bg}_before`] : null;
    const design = job.design === "split" && !before ? "classic" : job.design ?? "classic";
    const p = { ...props, tall, design, accent: job.accent ?? "yellow", at: job.subject_at?.[tall ? "tall" : "wide"] ?? null, before };
    const composition = await selectComposition({ serveUrl, id, inputProps: p });
    await renderStill({ composition, serveUrl, inputProps: p, output: path.join(job.out, name), imageFormat: "jpeg", jpegQuality: 92 });
    made.push({ file: name, width: composition.width, height: composition.height });
    progress(made.length / 2, name);
  }
  emit("RESULT", JSON.stringify({ stills: made }));
}

main().then(() => process.exit(0), (e) => {
  console.error(String(e?.stack || e));
  emit("ERROR", `tool_failed ${String(e?.message || e).split("\n")[0]}`);
  process.exit(1);
});
