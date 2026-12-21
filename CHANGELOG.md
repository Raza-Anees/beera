# Changelog

## Phase 2 — a real short from a typed idea (2026-12-18)

Works:
- **The idea format** (`packages/shared/src/idea.ts`): beats with narration, a label, 1–3 shots (camera, who, doing, time of day, time-lapse, weather, the word a cut lands on) and sound cues. The core and the window both check an idea with these rules. Mistakes are reported in plain words, for example "banana" is not in this beat's narration.
- **Window: Jobs → Make a video from an idea.** A form for every part of the idea, with a live check and word count ("82 words · about 95 fit in 30 s"), and JSON editing. When the job is done, its card shows the cover (click to play the video), the thumbnail, the 11 final checks and **Open the final folder**.
- **Nine real stages** in place of the practice ones for `kind: "video"`. Folders are `01-script` … `09-package`, and each stage runs its tool as a separate process:
  - **script**: refuses a zombie in daylight (honest footage), a script too long for the format, and the Minecraft template on another game
  - **voice**: Kokoro `am_liam`, with every word checked and timed by faster-whisper. A misheard line is said again, slower, once. Numbers count the same written as words or as digits. Fails under 90%.
  - **sound**: numpy music and effects, footsteps where someone walks
  - **scene**: the `mc_world` template, built from the shot list and a seed, with one preview still per shot
  - **render**: resumes from the frames already done; damaged frames are found and redone; checks for black; logs seconds per frame
  - **look**: an ffmpeg stand-in for `vivid_look`
  - **edit**: Remotion, with captions on every word, labels, title and end card, all inside the safe zones
  - **thumbnail**: Blender hero stills with the words on top
  - **package**: two-pass loudness to −14 LUFS, the 11 checks, `.srt`, `metadata.json`, `licences.json`, `report.json`
- **Cancel stops the tool.** The tool and everything it started are stopped (`taskkill /T`).
- **Each stage's time limit is set per stage**, for example 6 hours for the render.
- **`manifest.json` now lists** tool versions, seeds, every licence and every file.
- Textures are copied from your own Minecraft install into `assets/mc/` (git-ignored) when a scene first needs them. A video with any asset of unknown licence is not packaged.
- Three quality profiles: `smoke` (checks the pipeline in about 7 minutes), `test` (EEVEE 720×1280) and `final` (Cycles GPU 1080×1920).
- `scripts/video-job.mjs` runs one video job from a terminal.
- **The core can serve a job's own files to the window** (`GET /api/jobs/:id/file`). It needs the token, can't reach outside the job folder, and supports seeking in the video.
- **47 tests**: idea rules, shot cuts and length, the captions file, safe zones, the tool runner and Cancel, damaged frames, creating a video job, and the template's motion logic (in Python).

Found by the new tests and fixed:
- The sun stepped back a little at a cut between two shots with the same time of day.
- A worker could pick up stages before the core had started.

Measured: see "Measured" in [docs/PHASE2.md](docs/PHASE2.md).

Not done in this phase:
- The `final` (Cycles) profile was not run. It is for the gaming PC.
- No one has listened to the audio.
- None of your six tools are on this PC, so each stage wraps the mc-shorts step instead (docs/PHASE2.md).
- `mc_world` is one generic meadow world. Stories that need building, props or counters on screen still need their own template.
- Remotion needs a paid company licence above a certain team size. Check that it covers you.

## Phase 1 — app shell and job engine (2026-12-18)

Works:
- `beera-core` daemon (Node 26, TypeScript run directly). Local API on 127.0.0.1 only, with a random token per start. WebSocket for live updates. Refuses other host names. Only one core runs per Beera folder: a lock left by a crash is taken over.
- Durable job queue on SQLite (better-sqlite3 + Drizzle):
  - stages claimed with a lease and kept alive with heartbeats
  - retries with backoff (5 s, 20 s, 60 s), and no retry for failures that would repeat
  - an interruption doesn't count as a failed try
  - cancel, and run again from any stage whose earlier stages are done
- Pools: GPU 1, CPU 2, network 2 (settable).
- 12 practice stages in the proposed order (voice before scene build). Each saves a checkpoint per step and resumes from it.
- `manifest.json` per job.
- Game profiles in `games/<slug>/game.yaml`, with one set of zod rules shared by the core and the window:
  - new games start with auto-publish off and made-for-kids "not decided"
  - an `ownership` field: "I made it" or "I own a copy"
- Tool finder for Node, Blender, ffmpeg, ffprobe, the Python venv, Remotion, Git and Git Bash. Each can be overridden in Settings.
- Electron window (electron-vite, React, Tailwind, TanStack Query, Zustand) with a tray:
  - Jobs: live stage strip, logs, cancel, retry
  - Games: form and YAML editor
  - Settings: tools, pools, core start and stop
  - closing the window keeps the core running
- An error type for each kind of failure, each with a "what to do" line.
- Every user action is written to `audit_log`.
- 23 tests (vitest), including the real kill-and-resume test.

Not done in this phase:
- ESLint and Prettier are not set up yet.
- There is no Windows service. The window starts the core as its own background process.
- The tray menu was not checked by eye; the screens were checked from screenshots.
- npm 12 skips Electron's own download step, so `scripts/ensure-electron.mjs` runs it after `npm install`.

## Phase 0 — audit and plan (2026-12-18)

Documents only, no code.

- `docs/BUILD_SPEC.md`: the build spec, as given
- `docs/EXISTING_TOOLS.md`: the six named tools were not found on the work PC; the working pipeline in `climb-short` and `mc-shorts` is documented instead
- `docs/ARCHITECTURE.md`: components, job folder, layout, a proposed change to the stage order (voice before scene build)
- `docs/RENDER_TIME.md`: measured times on the work PC; the test still to run on the gaming PC
- `docs/RISKS.md`: content policy, platform APIs, throughput, licences, cost
- `docs/QUESTIONS.md`: what is needed before Phase 1
