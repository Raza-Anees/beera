# Changelog

## Getting better every day (2026-12-21)

Details in docs/GETTING-BETTER.md. The gaming PC setup is in docs/GAMING-PC.md.
- **The learning loop knows gameplay.** The bandit and the findings now test `kind` (story or gameplay), `site` (house or mine) and `view` (first person, mixed, third person). They are read from what each video really was, so typed videos count too.
- **The ideas writer suggests gameplay.**
  - `ideation@3` explains both kinds and the sites. It mixes them, follows the learnings when they pick one, and keeps long videos to stories.
  - `script@3` gets rules for the idea’s kind, and its answer must use the right template, the right site, and every part in order.
  - The recipe gets `kind` and `site`; a missing kind means a story.
- **Daily note** (`reports/daily-<date>.md`, from 09:00): yesterday in numbers, what viewers did, what you said, and up to 3 things worth fixing.
- **Give this to Claude:** every fix, in the daily note and the weekly review, comes as a ready-to-paste instruction with the rules.
  - The Proposals screen lists daily notes and weekly reviews, and has a *Yesterday’s note* button.
  - Settings can turn the daily note off.
- `reports/` is git-ignored. `python/requirements.txt` lists the Python packages.

## Gameplay videos (2026-12-21)

The new `mc_play` template shows Minecraft being played (details in docs/GAMEPLAY.md).
- **First person:** the hand and the held item, the crosshair, the hotbar, hearts, food and the XP bar, all with the game's sprites. Third-person shots show Steve doing the same work.
- **The game's rules:** survival reach, break times by block and tool, the right tool for each ore, drops into the hotbar, blocks placed only against blocks, and a player who never walks through walls. 10 destroy stages for the cracks.
- **Two sites, each with parts in the game's order:**
  - house: tree, table, foundation, walls, windows, roof, torches, door
  - mine: entrance, stairs, coal, torch, iron, deep, lava, diamonds
- **The idea format** gets `template: "mc_play"`, `site`, a `part` per shot and the `first_person` camera. It checks the order of the parts and that zombies only come out in the dark.
- **Errors:** a part that doesn't fit its shot stops the scene with `bad_input` and says which beat needs more words.
- **Sounds:** synthesized `dig` and `break` effects.
- **Two new shorts:** `scripts/ideas/one-day-house.json` and `scripts/ideas/down-to-diamonds.json`.
- **New video screen:** a Story / Gameplay switch. Gameplay adds a site choice and, per shot, what the player does (in the game’s order). Weather and time-lapse are hidden, and the format rejects rain because the scene doesn’t draw it yet. An untouched example swaps for the other kind’s example. The screenshot capture can click a button first (`BEERA_CAPTURE_CLICK`).
- **Tests:** frame-by-frame rule checks in `blender/templates/test_mc_play_logic.py` (run by vitest), plus schema tests.

## Phase 8: scale (2026-12-21)

What works (details in docs/PHASE8.md):
- **Long format.** 5-10 min, 1920×1080, up to 120 beats, at least about 1,050 words.
  - The script and voice stages stop a story that is too short instead of padding it with silence.
  - Wide captions, title and end card, a `Long` Remotion composition, and the QC size check.
  - No #shorts, and YouTube chapters from the beat labels.
  - Prompts `ideation@2` and `script@2`.
  - An original 48-beat example: `scripts/ideas/the-hilltop-light.json`.
- **Daily plan** (off by default).
  - For every game, from its `schedule`: per format the largest rule counts, and weekly rules are spread over the week. It makes the oldest approved ideas into **night** jobs.
  - When fewer than 3 days of ideas are ahead, it starts a batch of 10 ideas.
  - Each day is recorded in `plan_days`, and running it again makes nothing twice.
- **Night window** (01:00-09:00). The GPU takes planned jobs only then; your own jobs run at once. **Render now** lets a planned one go early.
- **Disk clean-up** (off by default).
  - It cleans only old, decided video jobs.
  - It keeps final/ and every .json (the timeline included), and deletes renders, frames and sound files.
  - Preview first, then a second click. Hard-linked files are not counted as freed.
- **Daily database backup** (on): `data/backups/beera-YYYY-MM-DD.db`, the newest 14 kept.
- **Plan screen.** Plan, night window, today per game and format, ideas ready, waiting night jobs, disk, clean-up and backups.
- **Database migration 6** (`jobs.night`, `plan_days`).
- **Fixed, found by the real long run:** the "low" camera angle stood still in long shots; it now drifts. The camera could end up inside a character it wasn't filming; it now keeps 2.2 m clear. And the render reused frames of an older scene after the scene was built again; it now checks what the frames were made from.
- **105 tests.**

Not done yet:
- Batch ideation and idea-to-shot-list wait for Ollama on the gaming PC.
- Minecraft is still the only game profile.
- A final-quality long render is a gaming-PC job.

## Phase 7: improvement proposals (2026-12-18)

What works (details in docs/PHASE7.md):
- **Weekly review.** Every Monday from 09:00, or on demand, Beera writes `reports/weekly-<monday>.md`. She reads the week's jobs, quality-check failures and re-runs, stage times, errors, model calls, your rejections and the viewer numbers.
- **Proposals.** Each report ends with a ranked list, each proposal with its evidence, impact and effort. A proposal needs a pattern (for example a check failing 2 or more times), not one bad day.
- **Proposals screen.** Approve a proposal and it gets a git worktree on `auto/improve-<date>-<slug>`, with the brief in it. You make the change there, or a coding agent does, if you set one. **Check** runs the worktree's own tests and a smoke video, and shows the diff. Merging is yours; Beera never merges, pushes or deploys.
- **Settings card "Improving Beera"**: the weekly review on or off, and the coding agent (empty by default, so nothing costs money).
- **Database migration 5** (`proposals`), the `prompts/weekly.md` prompt, and audit entries for every decision.
- **94 tests.**

Not done yet:
- No real week has been reviewed yet.
- The coding agent was not run.
- The model-written direction waits for Ollama on the gaming PC.

## Phase 6: analytics and the learning loop (2026-12-18)

What works (details in docs/PHASE6.md):
- **Analytics screen.** Import a video's YouTube Studio exports (Totals and Audience retention), paste or choose the files. You see the retention curve with every shot drawn under it, and each drop numbered and named. Example: "drop of 13% at 0:14 during shot 4, low on zombie (walk, night): 'By block forty…' [UH OH]".
- **Scores against the channel**: z-scores against the last 30 videos with numbers, for average % viewed, watch time and shares per view.
- **What each recipe choice earns.** A Thompson-sampling bandit suggests the next recipe: about 70% the best so far, 30% something less tried. Untried choices are marked as such.
- **`games/<slug>/learnings.md`** holds Beera's findings with their evidence and the suggestions. Your notes under *Your notes* are kept exactly. The next ideas batch reads the whole file.
- **Database migration 4** (`metrics`). New routes: `POST /api/jobs/:id/metrics`, `GET /api/jobs/:id/analytics`, `GET /api/analytics`.
- **88 tests.**

Not done yet:
- No real viewer numbers yet (nothing is posted).
- No API pulls (Phase 5).
- Findings are worded by rules, not by the model.

## Phase 4: Beera writes the ideas (2026-12-18)

What works (details in docs/PHASE4.md):
- **Ideas screen.** *Write 10 ideas* starts an `ideas` job. A free local model (Ollama) writes the ideas, and the uniqueness gate turns away the ones too close to earlier work. The checks are meaning, recipe, hook type and title.
- **Approving an idea makes a video job.** The model writes the shot list, and the usual rules check it. Broken answers are sent back with their problems, up to 3 tries. Nothing is posted.
- **Rejecting an idea needs a reason.** The next batch is told about it, along with your review notes.
- **Every model call is logged** with its prompt version, tokens, time and cost. Settings > Models shows this month's calls and money ($0 with Ollama), and lets you choose the models.
- **Claude is not set up.** Choosing it fails with a plain message instead of spending money.
- **Database migration 3** adds the `ideas` and `llm_calls` tables. New routes: `GET /api/llm`, `GET /api/ideas`, `POST /api/ideas/:id/decide`.
- **A Titles and tags stage**, so a video job now has 11 stages.
  - For a video from an approved idea, the model writes the YouTube, Instagram and Facebook words. An answer is sent back when its title is too long or copies a used one, or it leaves out the game's hashtags or call to action.
  - A typed idea needs no model.
- **Before posting, on the Approve screen:** warnings when the title or the thumbnail is too much like an earlier video's (a 64-bit picture hash). They only warn; you decide.
- **78 tests.** A fake model stands in for Ollama.
- **Checked on a real smoke video** (job 20261218-173628-2166): all 11 stages ran. It repeats an earlier video, so both warnings fired: the title is 100% alike, and only 2 of 64 thumbnail bits differ.

Fixed:
- **The final-mix listener could crash.** On some audio, faster-whisper's word timing fails with an IndexError (a bug in that library). The checks then blamed the edit and re-ran it twice for nothing.
  - The listener now listens again without word timing; on the crashing audio it heard 82 of 82 words.
  - A listener crash now retries the checks instead of re-running the edit.

Not done yet:
- No run with a real model. Ollama goes on the gaming PC; the steps are in docs/PHASE4.md.
- No thumbnail variants to choose from.

## Phase 3: quality checks, automatic re-runs, approval queue (2026-12-18)

What works:
- **A quality-check stage after Edit**, so a video job now has 10 stages. It runs 13 checks:
  - the narration heard in the final mix
  - length, frame size, frame rate
  - H.264 + AAC SDR, bitrate
  - −14 LUFS ±1, true peak ≤ −1 dBTP
  - no freeze over 0.5 s, no black gap, no unplanned silence over 0.7 s
  - text inside the safe zone
  - every licence known

  Each failed check names the stage that made the fault. Details are in docs/PHASE3.md.
- **Automatic re-runs.** The stage at fault runs again, and so does every stage after it. The stages before it stay done.
  - At most 2 re-runs per job. After that the job stops and waits for you.
  - Render re-renders only the frames around a frozen or black moment.
  - A licence problem is never re-run; it asks you.
- **Edit now masters the loudness** (two-pass loudnorm). Package only packages, and only after the checks pass.
- **The Approve screen.** It has:
  - the player, with the platforms' button zones drawn on the video (hide or show them)
  - the checks, and what Beera fixed on her own
  - the recipe, and how it differs from the last 5 videos (fewer than 3 changes is marked "too similar")
  - your notes, with Approve and Reject (Reject needs a reason)

  The menu shows how many videos are waiting. Approving posts nothing.
- **Test the checks on purpose:**
  - tick *Test the checks (spoil the first edit)* in the window, or
  - run `scripts/video-job.mjs --break silence,freeze,loudness`
- New API routes: `GET /api/reviews`, `POST /api/jobs/:id/review`, `GET /api/jobs/:id/compare`.
- Database migration 2 adds review and re-run fields to `jobs`.
- **The window has the new pink and black Beera look:**
  - Beera's glowing avatar
  - gradient buttons, pill menus and rounded cards
  - Sora and Inter fonts (OFL, bundled with the app)
- **Your answers are recorded** in docs/DECISIONS.md:
  - In the Minecraft profile: not made for kids, English, 1 long and 2 shorts a day, and the long format turned on.
  - Ollama, not a paid API, for Phase 4.
- **59 tests**, 12 of them new: the check rules, a broken ffmpeg clip, send-back and approval in the queue.

Checked on a real job (smoke profile, job 20261218-165853-8994):
- The first edit was spoiled on purpose with silence at 9–10.5 s, a freeze at 13.5–15 s and −12 dB of loudness.
- The checks caught all three: 1.51 s of silence at 9.00 s, a 1.53 s freeze at 13.50 s, and −26.3 LUFS.
- They blamed the edit and sent the job back. In re-run 1 the three planted faults were gone.
- Re-run 2 fixed the colour range (see below). After that all 13 checks passed (−14.3 LUFS, 100% of words heard in the final mix), and the video went to the Approve screen.

Found by the new checks and fixed:
- **Every video so far had full-range colour** (`yuvj420p`). Blender's JPEG frames are full range, and that went all the way through to the final file. Phones can show such video too dark or washed out. The Phase 2 checks only read the codec names, so they missed it.

  Edit now masters the picture to TV-range BT.709 as well. The check names the colour range, and a test covers it. The earlier Phase 2 test video has this fault; any new video won't.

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
