# BUILD PROMPT — Beera (central game-video automation app)

> How to use: save this file in the repo root as `docs/BUILD_SPEC.md`. Open Claude Code in VS Code and say:
> "Read docs/BUILD_SPEC.md fully. Do Phase 0 only, then stop and wait for my review."
> Run one phase per session.

---

## 1. Your role and the mission

You are the lead engineer on this project. You will build **Beera**, a desktop control centre that runs my whole game-video pipeline from one place:

- For **each game** I own, it plans, renders, edits, checks and publishes original videos in three formats: **30-second short**, **60-second short** and **long-form** (3–10 min).
- Each game has its **own YouTube channel, Facebook Page and Instagram account**, and its own schedule. One game never posts to another game's accounts.
- Every video must be **different from the ones before it** and should be **built to keep viewers watching longer than the last batch did**. The app learns from real retention data and uses it in the next round of ideas.
- Claude, through the API and through Claude Code in headless mode, does the creative and improvement work: ideas, scripts, shot lists, titles, retention analysis, and proposed upgrades to the automation itself.

Your goal is a reliable production system, not a demo. Build it in phases (section 12). Stop after each phase so I can review.

---

## 2. What already exists. Wrap it, don't rebuild it.

My current stack, all working and run from VS Code:

| Stage | Tool |
|---|---|
| 3D scenes | Blender 5.3, Cycles on GPU |
| Free assets | BlenderKit, Poly Haven (HDRIs, textures, models), Mixamo (characters and animations) |
| Narration | `am_liam` TTS voice |
| Transcript check and word timing | faster-whisper |
| Edit, captions, labels | Remotion (Node.js) |
| Encode and checks | ffmpeg (freeze check, loudness check) |
| Thumbnails | Python and Node scripts |
| Upload and scheduling | done by hand through Chrome in YouTube Studio and Meta Business Suite |
| Version control | Git |
| My own tools | `bshort`, `vivid_look`, `dress`, `render_queue`, `fin.sh`, `thumb-pro` |

Rules:
1. In Phase 0, find each tool in the repo. For each one, write down what it does, how it is called (CLI args, env vars, input files), what it outputs, how long it takes and how it fails. Put this in `docs/EXISTING_TOOLS.md`.
2. Wrap each tool in an **adapter** with typed input and output (section 7). Do not rewrite, rename or delete any of my tools without asking first.
3. If a tool has a bug or limit that blocks the design, write it up as a proposal. Don't fix it silently.

---

## 3. Hard rules (never break these)

- **Ask me before you:** delete files, rewrite my existing tools, change Git history, publish anything publicly, or add anything that costs money (paid APIs, paid assets).
- **Secrets:** never commit tokens or keys. Store OAuth tokens and API keys through the OS keychain (Electron `safeStorage` or `keytar`). The repo only gets `.env.example`.
- **Git:** commit code, configs, prompts and game profiles. Never commit renders, caches or downloaded assets. Add them to `.gitignore`, and use Git LFS only for `.blend` templates if I agree.
- **No public post without checks:** every video must pass the QC gates (section 7, stage 9). For the first weeks, every video also needs my approval in the app. Auto-publish is a per-game toggle that is **off by default**.
- **Honest game footage:** never show features, rewards, levels or gameplay that the game does not have. The game bible (section 5) is the source of truth. Cinematic scenes are fine, but they must match the real game.
- **Licences:** every asset, music track and SFX used gets recorded with its source and licence. A video can't be packaged if any asset in it has an unknown licence.
- **Platform rules:** publish only through the official APIs, read rate limits at runtime instead of hard-coding them, and set disclosure flags correctly (section 9).
- **Claude never merges its own code changes.** Improvement work goes to a branch and I review it (section 11).

---

## 4. Tech stack for the app

**Architecture:** split the app into two parts so renders and scheduled posts keep running when the window is closed.

1. **`beera-core`**: a Node.js + TypeScript daemon. It holds the orchestrator, job queue, scheduler, tool adapters, publishing and analytics. It exposes a local HTTP + WebSocket API on 127.0.0.1 only, with a random token.
2. **`beera-ui`**: Electron + React + TypeScript (built with electron-vite). The UI connects to `beera-core`. The tray icon shows status. Closing the window does not stop the core.

**Libraries (swap them if you have a strong reason, and tell me why):**
- UI: React, Tailwind, shadcn/ui, TanStack Query, Zustand, a video player with frame stepping, Recharts for analytics.
- Database: SQLite with `better-sqlite3` and Drizzle ORM. One file, `data/beera.db`, backed up daily.
- Queue: a durable job queue built on SQLite tables (status, attempts, lease, heartbeat), so there is no Redis to install. It has resource pools: **GPU pool = 1** (Blender renders), CPU pool = N (whisper, ffmpeg, Remotion), network pool (uploads).
- Scheduler: `croner`, for publish times, analytics pulls and weekly reviews.
- Validation: `zod` schemas for every stage's input and output and every Claude response.
- Python sidecar: one venv (`/python`) for faster-whisper, embeddings and the thumbnail scripts. Each script is a CLI that reads a JSON file and prints JSON to stdout, with no long-running Python server unless it's needed.
- Blender: `blender -b <template>.blend --python-exit-code 1 -P stages/<stage>.py -- --job <job.json>`.
- Remotion: render with `@remotion/renderer` (`renderMedia`) from `beera-core`, with one composition per format.
- ffmpeg/ffprobe: called directly, and their output parsed into structured QC results.
- Claude: Anthropic TypeScript SDK. Model choice is a setting. Defaults: `claude-sonnet-5-5` for ideas, scripts and analysis; `claude-haiku-5-5` for tags, hashtags and quick checks; `claude-opus-5-5` for the weekly strategy review. Use prompt caching for each game bible. Log tokens and cost per call, and stop at a monthly budget cap set in Settings.
- Claude Code headless (`claude -p` or the Agent SDK) is used only for code-improvement tasks in a separate git worktree (section 11).

**OS:** check in Phase 0 which OS I use (`fin.sh` suggests bash, so Linux, macOS or WSL). All paths go through config, never hard-coded.

---

## 5. Core concepts and data model

### Game profile (`games/<slug>/game.yaml`, tracked in Git)
- `name`, `slug`, `genre` (casual | puzzle | simulation | racing | action | …), store links (Play Store, App Store), `audience` (age range, **made for kids yes/no**), languages.
- `brand`: logo, colours, fonts, caption style, end card.
- `bible`: core loop, mechanics, characters, vehicles, levels and items, unique selling points, tone, **what must never be shown or claimed**, sample real gameplay clips.
- `asset_packs`: paths to `.blend` scene templates, characters, environments and props for this game.
- `accounts`: the YouTube channel ID, Facebook Page ID and Instagram account ID for this game, each with a token reference (the token itself lives in the keychain).
- `schedule`: per platform and format, the number of posts per day or week, posting windows (time zone), and a daily cap.
- `formats_enabled`, `auto_publish` (default false), `hashtags_base`, `cta`.

### Formats (configurable)
- `short_30`: 9:16, 1080×1920, 25–35 s.
- `short_60`: 9:16, 1080×1920, 50–60 s.
- `long`: 16:9, 1920×1080 (or 4K if render time allows), 3–10 min, with chapters.

### Video "recipe" (the DNA of each video)
A structured record of the creative choices, stored for every video so the app can learn from it:
`hook_type`, `opening_shot`, `camera_language`, `pacing` (cuts per minute), `narration_style`, `music_mood`, `grade_preset` (vivid_look), `caption_style`, `length`, `structure` (loop, countdown, challenge, story, before/after…), `cta_type`, `thumbnail_style`, `title_pattern`, `scene_template_ids`, `random_seeds`.

### Database tables (minimum)
`games, accounts, ideas, scripts, shot_lists, recipes, jobs, job_stages, artifacts, assets, asset_licenses, videos, publications, metrics_snapshots, retention_curves, experiments, learnings, improvement_proposals, claude_calls, audit_log`.

Every job has its own folder: `work/<game>/<job-id>/` with one subfolder per stage and a `manifest.json` that lists every input, output, tool version, seed and licence. Any stage can be re-run from its inputs.

---

## 6. Video sources

1. **Blender scenes** (main source): rendered from scene templates plus my assets, dressed by `dress`.
2. **Real gameplay capture** (optional per game): import screen recordings or engine recordings of the actual game, and mix them with Blender cinematics. This keeps videos true to the real game.
3. **Re-use rules:** a clip from an old video can be re-used only as a short insert (≤ 15% of runtime) and never as the hook.

---

## 7. Pipeline stages

Each stage is a module with: a zod input schema, a zod output schema, `run()`, `validate()`, a timeout, a retry policy, and logs written to the job folder. Stages can be retried one at a time from the UI.

1. **Ideation (Claude).** Inputs: game bible, the last 30 videos for this channel with their recipes and metrics, current learnings (section 10), the list of rejected and used ideas, and optional trend notes I add by hand. Output: 10 ideas as JSON, each with a hook (first 2 seconds, visual + text), premise, beats, target format, recipe, and *"why this should beat the last batch"* backed by specific numbers.
2. **Uniqueness gate.** Reject an idea when:
   - its text embedding (a local sentence-transformer in the Python sidecar) is above the similarity threshold (start at 0.85, configurable) against any past idea, script or title for that game, or
   - its recipe matches any of the last 20 videos on the same channel in fewer than 3 dimensions changed, or
   - it repeats the same `hook_type` as either of the last 2 videos on that channel.

   Thumbnails also get a perceptual-hash check against past thumbnails.
3. **Script and shot list (Claude).** Narration line by line with target timings, a shot list that maps to scene templates, camera moves, on-screen labels and SFX cues, plus explicit retention beats (see section 8). Output is a machine-readable `shot_list.json` that later stages follow exactly.
4. **Scene build (Blender + `dress`).** Load the template, place assets from the library, retarget Mixamo animations, and randomise within limits: HDRI (Poly Haven), time of day, lens, weather, colour accents. Write `scene_manifest.json` with the assets used and their licences.
5. **Render (`render_queue`).** Two presets: **preview** (low samples, denoised, half resolution, for approval) and **final**. Check frame count, missing frames and black frames. Include a **render-time estimator** (frames × seconds per frame from past jobs) so the scheduler can plan GPU hours, for example running finals overnight.
6. **Look (`vivid_look`).** Apply the grade preset from the recipe.
7. **Voice (`am_liam` TTS + faster-whisper).** Generate narration line by line. Transcribe it with faster-whisper, compare it with the script (word error rate threshold), and regenerate any line that fails. Save word-level timestamps for captions.
8. **Edit (Remotion, with `bshort` where it fits).** Compositions per format: word-highlight captions, labels, SFX, a music bed that ducks under the voice, end card and CTA. Keep text out of the platform UI zones (shorts and reels: the bottom ~25% and right ~15% of the frame, configurable, with an overlay toggle in the preview).
9. **QC gates (ffmpeg + `fin.sh`).** All must pass:
   - `freezedetect` (no freeze longer than 0.5 s unless the shot list marks it on purpose), `blackdetect`, `silencedetect` (no unplanned silence longer than 0.7 s)
   - loudness: integrated −14 LUFS ±1, true peak ≤ −1 dBTP (`ebur128`/`loudnorm`)
   - duration within format bounds, correct resolution, frame rate, codec (H.264 + AAC, SDR only, bitrate within platform limits)
   - faster-whisper pass on the final mix compared with the script
   - every asset licence known

   Output: `qc_report.json` and a readable summary. On failure, retry the stage that caused it (up to 2 times), then flag it for me.
10. **Thumbnail (`thumb-pro`).** Make 3 variants per long video and 1–2 per short. Claude writes the text. Run the perceptual-hash uniqueness check.
11. **Metadata (Claude).** Per platform: title, description, tags and hashtags, chapters for long videos, pinned-comment suggestion. Check titles against title history so none are near-duplicates.
12. **Package.** A final folder per platform with the video, thumbnail, `metadata.json`, `.srt` captions and the licence manifest.
13. **Approval.** A UI screen with the player, QC report, recipe, how this video differs from the last 5, and the metadata editor. Approve or reject with notes. **My notes are saved and fed into the next ideation and script prompts.**
14. **Publish.** See section 9.
15. **Analytics ingest and learning.** See section 10.

---

## 8. Retention and uniqueness rules (the content engine)

**Shorts (30 s and 60 s)**
- The hook lands in the first 1–2 seconds with both a visual and text, and there is no logo intro.
- A promise or question in the first 3 seconds that the video pays off at the end.
- A pattern interrupt every 2–4 seconds: a cut, a camera move, a speed ramp, a label or an SFX.
- The end loops cleanly back to the first frame where the structure allows it.

**Long-form**
- A cold open from the best moment, then chapters.
- A re-hook every 60–90 seconds ("but then…", a new challenge, a reveal).
- A clear structure (story, challenge, ranking, build, journey) taken from the recipe, never a loose montage.

**Genre playbooks** (starting points that the learning loop will tune):
- Racing: low chase cam, near misses, speed ramps, photo finish, "watch the last corner".
- Puzzle: a satisfying solve, "can you solve it before the timer?" overlays, fail-then-solve.
- Simulation: before and after, build or upgrade time-lapse, the moment the transformation lands.
- Action: impact frames, slow motion on hits, boss reveal, combo counter.
- Casual: bright, fast satisfying moments, ASMR-style SFX, collect-everything payoff.

Store each playbook as editable data (`playbooks/<genre>.yaml`), not code.

**Staying clear of "mass-produced" content.** YouTube does not monetise template-made, repetitive videos, and its spam policy covers automated mass production. So every video must have its own idea, its own narration (never the same script with new assets swapped in), and real value: a story, a challenge, commentary or a tip. The uniqueness gate enforces this. A daily cap per channel stops over-posting.

---

## 9. Publishing adapters

Build each one behind a common interface: `validate(package)`, `upload()`, `schedule()`, `status()`, `fetchMetrics()`. Read the official docs before coding each one, because these APIs change. If any fact below is out of date, follow the docs and tell me what changed.

**YouTube (Data API v3 + YouTube Analytics API)**
- OAuth per channel. Each game's channel gets its own token.
- Resumable upload. Schedule with `privacyStatus: private` + `status.publishAt`.
- Always set `selfDeclaredMadeForKids` from the game profile, `status.containsSyntheticMedia` where realistic altered or synthetic content applies, and category Gaming. Set the thumbnail, upload captions and add to a playlist per game.
- **Important:** uploads from an unverified API project stay private until the project passes YouTube's API compliance audit. In Phase 5, check my project's status, show it in Settings, and draft the audit form answers for me to submit. Track the upload quota and show remaining quota in the UI.

**Instagram (Content Publishing API)**
- Reels flow: create a container, resumable upload, poll `status_code` until it is FINISHED, then `media_publish`.
- Before each post, check `content_publishing_limit` and respect the limit it returns.
- The API has no built-in scheduling, so `beera-core` publishes at the scheduled time itself (this is why the core runs as a daemon).

**Facebook Page (Video API)**
- Reels go through `/{page_id}/video_reels` (start, upload, finish). Reels have length limits (currently 3–90 s) and a daily limit per Page, so read both from the docs and enforce them.
- Long videos go through the Page videos endpoint. Use the API's scheduling fields if it supports them, otherwise the core publishes at the scheduled time.

**Meta setup:** list the permissions needed, how tokens are created and refreshed (long-lived Page tokens), and whether App Review is needed for my own accounts. Put this in `docs/META_SETUP.md` as steps for me to follow.

**Fallbacks:**
- A **Manual upload pack**: one click opens the package folder with metadata ready to copy.
- An optional **Chrome-assisted mode** that matches my current workflow: it opens YouTube Studio or Meta Business Suite with fields filled in, and **I press Publish myself**.

**Calendar:** per channel, drag-to-reschedule, caps, and a check that blocks a post if the account's API limit would be exceeded.

---

## 10. Analytics and the learning loop

**Pull metrics** at 1 h, 24 h, 72 h, 7 d and 28 d after publishing:
- YouTube Analytics: views, engaged views, average view duration, average percentage viewed, likes, shares, comments, subscribers gained, and the **retention curve** (`audienceWatchRatio` by `elapsedVideoTimeRatio`, plus relative retention). Add impressions and click-through rate if the API exposes them for my channels; if not, add a **CSV import** for YouTube Studio exports.
- Instagram: views, reach, saves, shares, average watch time, total watch time.
- Facebook: video and reel insights (views, average watch time, retention where available).

**Score each video against its own channel**, not across channels. Use a z-score against the channel's rolling 30-video baseline for: average percentage viewed, average watch time, swipe or view-through rate where available, and shares per view. Use the 24 h score as an early signal and the 7 d score as final.

**Beat-level attribution (key feature).** We generated the shot list, so we know exactly what was on screen at every second. Map each drop in the retention curve to the shot, line and label at that timestamp. Store results such as "drop of 18% at 0:04 during slow pan on menu screen". This tells Claude exactly which beats work and which don't.

**Recipe learning.** Run a multi-armed bandit (Thompson sampling) per channel over recipe dimensions (hook type, pacing, structure, music mood, length, thumbnail style). Default split: 70% exploit the best-scoring options, 30% explore new ones (configurable). Ideation receives the bandit's suggestions as constraints.

**Learnings file per game** (`games/<slug>/learnings.md`): Claude maintains it after each analytics cycle, and I can edit it. Each line is a short finding with evidence ("Countdown hooks beat question hooks: +0.6σ watch %, n=12"). Remove findings when newer data contradicts them.

**Experiments:** each new video records its parent recipe and what changed, so every video is a small A/B test against the channel baseline.

---

## 11. Claude-driven improvement of the automation

**Weekly review (scheduled, Opus):** reads metrics, learnings, QC failure logs, render times, retry counts, Claude cost and my rejection notes. Writes `reports/weekly-<date>.md` with:
- what worked and what didn't, per game, with numbers
- the next week's content direction per channel
- a ranked list of **improvement proposals**, each with expected impact and effort (new scene template, new hook type, a pacing rule, a pipeline fix, a faster render setting, a QC rule)

**Doing the code work:** when I approve a proposal in the UI, `beera-core` creates a git worktree on branch `auto/improve-<date>-<slug>` and runs Claude Code headless with the proposal, the relevant files and this spec. Then it:
1. runs the tests and a smoke render (2-second, low resolution)
2. shows me the diff, test results and preview in the Proposals screen
3. waits for me to merge. It never merges, pushes to main or deploys by itself.

**Prompt library:** keep every Claude prompt in `prompts/*.md` with variables, versioned in Git. Log which prompt version produced each idea and script, so we can see which prompt versions lead to better retention.

---

## 12. Phased delivery (stop after each phase)

**Phase 0: Audit and plan (docs only, no code changes)**
- `docs/EXISTING_TOOLS.md` (section 2), `docs/ARCHITECTURE.md` (components, data flow, folder layout, how each existing tool plugs in), `docs/RISKS.md` (GPU throughput, API limits, licences, policy risks).
- A render-time reality check: how long a 30 s, 60 s and 5 min video takes now on my GPU, and how many videos per day that allows across all games.
- A list of questions for me (section 14). **Stop.**

**Phase 1: App shell and job engine**
- `beera-core` daemon + Electron UI + tray, SQLite, settings (tool paths auto-detected: Blender, ffmpeg, Python venv, Node, Remotion), game profile editor, the durable queue with dummy stages.
- Done when: I can create a game, start a dummy job, watch the stages progress live, kill the app mid-job, restart it, and the job resumes.

**Phase 2: Wrap the existing pipeline for one game, `short_30`**
- Adapters for every existing tool and the stages 4–8 and 12 from section 7, using an idea I type in by hand.
- Done when: one click produces a final MP4 at least as good as my current manual flow, with a full `manifest.json`.

**Phase 3: QC gates, auto-retry, approval queue**
- Stage 9 plus the approval screen with safe-zone overlay and notes.
- Done when: a deliberately broken video (silence, freeze, wrong loudness) is caught and the faulty stage is retried.

**Phase 4: Claude creative engine and uniqueness**
- Stages 1, 2, 3, 10 and 11, the prompt library, cost tracking and budget cap.
- Done when: 10 ideas for a game are generated, near-duplicates are rejected with reasons shown, and a full short is produced from an approved idea.

**Phase 5: Publishing**
- YouTube first, then Instagram, then Facebook, plus the calendar and the fallbacks. Test with private and unlisted posts only.
- Done when: a scheduled private YouTube upload, an Instagram reel and a Facebook reel each go to the right game's account, and limits are checked first.

**Phase 6: Analytics and learning loop**
- Metric pulls, scoring, beat-level attribution, bandit, learnings file, analytics screens (retention curve with shot markers, recipe performance).
- Done when: retention drops show up on the timeline next to the shot that caused them, and the next ideation run uses the learnings.

**Phase 7: Improvement proposals**
- Weekly review + worktree-based Claude Code runs + Proposals screen.

**Phase 8: Scale**
- All games, all three formats, overnight GPU scheduling, batch ideation, disk cleanup policy (keep finals and manifests, delete intermediates after N days), daily DB backup.

At the end of each phase: run all tests, update `CHANGELOG.md`, commit on a `phase-N` branch, and give me a short summary of what works, what doesn't, and what you need from me.

---

## 13. Engineering standards

- TypeScript strict mode. ESLint + Prettier. Python: ruff + type hints.
- zod schemas shared between core and UI (`packages/shared`).
- Tests: vitest for core logic, adapter tests with fixture files, and one end-to-end smoke test that renders a 2-second, low-resolution video through every stage.
- Errors: a clear error type for each failure kind (tool missing, tool failed, QC failed, API limit, auth expired, out of budget), shown in plain words in the UI with a "what to do" line.
- Retries with backoff for network steps, and none for deterministic failures.
- Every stage can be cancelled. Every external call is logged to `audit_log` (secrets redacted).
- Monorepo layout:

```
/apps/beera-core      Node daemon (orchestrator, queue, adapters, publishing, analytics)
/apps/beera-ui        Electron + React
/packages/shared       zod schemas, types
/python                sidecar scripts (whisper, embeddings, thumbnails)
/blender               scene templates and stage scripts
/remotion              compositions per format
/games/<slug>          game.yaml, bible.md, learnings.md, assets index
/playbooks             genre playbooks (yaml)
/prompts               Claude prompt templates
/docs                  specs, setup guides, reports
/work                  job folders (git-ignored)
/data                  SQLite + backups (git-ignored)
```

---

## 14. Questions to ask me in Phase 0 (skip any the repo already answers)

1. Which games go first, and which YouTube channel, Facebook Page and Instagram account belongs to each?
2. Is any game aimed at children? (This decides the made-for-kids flag and what we can show.)
3. How many videos per day or week per channel do I want, per format?
4. My GPU model and VRAM, and how many hours a day it can render.
5. My OS, and whether `beera-core` should run as a system service.
6. Do I have real gameplay recordings for each game?
7. Where does music come from now, and what licence does it have?
8. Is my Google Cloud project already verified for YouTube uploads? Do I have a Meta developer app?
9. My monthly budget for Claude API usage.
10. Which languages each channel posts in.

Begin with Phase 0.
