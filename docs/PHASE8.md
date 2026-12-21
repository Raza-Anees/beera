# Phase 8: scale

BUILD_SPEC.md section 12 asks for all games, all three formats, overnight GPU scheduling, batch ideation, a disk clean-up policy and a daily database backup. This file says what was built and how to use it.

## 1. The long format (5 to 10 minutes, wide)

`long` is now a real format next to `short_30` and `short_60`.

| | short_30 | short_60 | long |
|---|---|---|---|
| length | 25-35 s | 45-60 s | 300-600 s |
| frame | 1080×1920 | 1080×1920 | **1920×1080** |
| beats | up to 16 | up to 16 | up to 120 |
| words | no floor | no floor | **at least ~1,050** |
| Remotion composition | `Short` | `Short` | `Long` |

- **The script stage** sends back a long script that is too short ("needs at least 1052. Add N words") or a short with too many beats. Ideas and shot lists made by the model get the same checks (`shotListProblems`).
- **The voice stage** checks the real narration: if it lasts under 299 s, the job stops with "add about K words". A long video is never padded with silence to reach 5 minutes.
- **Scene, render and thumbnail** use the wide frame (`shapeOf(ctx)` in `stages/video/common.ts`). The Blender camera fits the sensor to the frame, so the shots need no change.
- **Captions, title and end card** use a wide layout (`wideLayout` in `remotion/src/layout.js`): captions 70% wide at the bottom, with safe margins of 5% (7% at the bottom). The safe-zone check runs on it in the tests.
- **QC** checks the wide size.
- **Metadata.** No `#shorts` for long videos. The YouTube description gets **chapters** from the beat labels: "0:00 The hill", "1:14 The plan" and so on. They are made only when there are 3 or more and they are at least 10 s apart, which is YouTube's rule.
- **Prompts.** `ideation@2` and `script@2` explain the long format to the model: 6 to 10 chapters, with a label on the first beat of each chapter.
- **New video and Ideas screens** list "Long, 5-10 min (wide)". Start is disabled until the story has enough words.
- **An example:** `scripts/ideas/the-hilltop-light.json`, an original 48-beat, 1,088-word Minecraft story with 7 chapters. Everything in it is something Minecraft has: torches, cobblestone, creepers, and a zombie that hides from the sun in the shade.

## 2. The daily plan

Settings → `plan` (shown on the new **Plan** screen):

| setting | default | meaning |
|---|---|---|
| `auto` | **off** | Make each game's videos every day on her own. Off: nothing is made unless you start it. |
| `profile` | test | quality of planned videos (`final` on the gaming PC) |
| `plan_at` | 00:30 | when the day's plan runs |
| `night` | on, 01:00-09:00 | GPU stages of planned jobs run only in this window |
| `backlog_days` | 3 | days of ideas to keep ahead |

What the plan does each day (and when you press **Plan today now**):

1. For every game with a valid profile, it reads the `schedule` in `game.yaml`.
   - The same video goes to every platform, so per format the largest rule counts, not the sum.
   - A rule "per week" is spread over the week, Monday first; 3 a week becomes Monday, Wednesday, Friday.
   - `daily_cap` is respected.
   - Minecraft today: 1 long and 2 shorts a day.
2. It takes the **oldest approved ideas** of that format and makes them into video jobs marked **night**.
3. If fewer ideas are ahead than `backlog_days` worth of videos (approved plus waiting for your review), it starts **one batch of 10 ideas** for that format. It doesn't do this when a batch is already running or the model is not ready; then it says why on the Plan screen.
4. Each game, format and day is recorded in the `plan_days` table. Running it again only fills what is missing, so nothing is made twice.

Nothing is posted. Finished videos still wait on the Approve screen.

When `auto` is on, approving an idea on the Ideas screen no longer starts a video at once; the idea waits for its day. When `auto` is off, approving starts a video straight away, as before.

## 3. The night window

- Jobs the plan makes have `night = 1` (migration 6).
- The GPU pool skips them outside the window (`queue.claim(pool, owner, dayOnly)`). Their CPU and network stages (script, voice, sound) still run in the day, so the GPU has work ready at 01:00.
- Jobs you start yourself always run at once.
- **Render now**, on the Plan screen (`POST /api/jobs/:id/now`), lets a planned job use the GPU straight away.
- A window may cross midnight (22:00-06:00 works).

## 4. Disk clean-up (off by default)

Settings → `cleanup {enabled: false, after_days: 14}`. It is off because it deletes files; you turn it on.

- **It cleans only** video jobs finished more than N days ago that are done and decided (approved or rejected), or cancelled.
- **It never touches** a video waiting for your yes, a failed job (you may want to see why), or a recent job.
- **It keeps** `final/` (video, captions, thumbnail, metadata), `manifest.json`, and every `.json`, `.srt`, `.md`, `.txt`, `.log`, `.jsonl`, `.csv` and `.yaml`. That includes `02-voice/timeline.json`, which the analytics need to place drops on shots.
- **It deletes** renders, frames, scene files, sound files and intermediate videos, then the folders that are left empty.
- **The Plan screen shows the preview first**: "would delete N files in M jobs and free X". **Clean now** needs a second click that repeats the numbers.
- **Space freed is counted honestly.** `final/video.mp4` is a hard link to the edit, so deleting the edit frees nothing, and it isn't counted.

## 5. Daily database backup (on)

Settings → `backup {enabled: true, keep: 14}`.

- Once a day, a copy goes to `data/backups/beera-YYYY-MM-DD.db`. It uses SQLite's online backup, so it's safe while jobs run.
- The copy is written to a `.part` file first, then renamed.
- Only the newest 14 `beera-<date>.db` files are kept. Other files in the folder are never touched.
- **Back up now** is on the Plan screen (`POST /api/backups`).
- To restore: stop Beera, then copy a backup over `data/beera.db`.

## 6. How it runs

Every 10 minutes the core checks the weekly review and these daily tasks. It records which day each task last ran in `data/daily.json`:
- backup, if on
- clean-up, if on
- the plan, if on and past `plan_at`

Every run is in the audit log (`backup`, `cleanup`, `plan.daily`, `plan.run`, `job.run_now`).

New routes:
- `GET /api/plan`
- `POST /api/plan/run`
- `POST /api/jobs/:id/now`
- `GET /api/disk/clean` (preview)
- `POST /api/disk/clean`
- `POST /api/backups`

## 7. Tests

`apps/beera-core/test/scale.test.ts` (11 tests) covers:
- the long format's rules, chapters and the wide safe zone
- the night window, including across midnight
- the GPU claim skipping night jobs
- the schedule maths (per format, weekly spread)
- the plan on the real Minecraft profile:
  - oldest ideas first
  - nothing made twice
  - an honest "model not ready" note
  - a batch of ideas when the model is ready
- clean-up (what stays, what goes, hard links, empty folders)
- backup (the newest kept, other files untouched, the copy opens)
- frames on disk reused only when they would show the same pictures

105 tests in all.

## 8. Found in the real run

The long example (`scripts/ideas/the-hilltop-light.json`, smoke quality) brought out two problems that shorts never hit:

- **A camera that never moves.** The "low" camera angle was the only one with a fixed position. In a 6-7 s night shot the character finishes its move and the picture stands still for 0.6-0.8 s, which fails "No frozen picture" (limit 0.5 s). Now it drifts slowly and steadily to the end of the shot (`blender/templates/mc_world_logic.py`).
- **A camera inside a character.** The stills from that run showed the camera, following Gary, ending 0.9 m from Steve: a dark blur filled half the frame. In long shots one character stops while the other walks on, so this happens more there. Now every camera below 2.6 m keeps 2.2 m from any character it is not filming. It is pushed out smoothly, so there is no jump, and the template test checks it for six camera angles.
- **Old frames reused after the scene changed.** The render stage skips frames already on disk, so a stopped render can carry on. After the scene was built again, it kept the frames of the old scene. Now it writes `frames/made-from.txt`, a fingerprint of the timeline, the frame size and Blender's scripts, and starts fresh when that changes. This was there before Phase 8.

## 9. Not done yet

- **All games.** Minecraft is the only game with a profile. The plan covers every game in `games/` as soon as its profile is valid.
- **Batch ideation** needs the language model (Ollama on the gaming PC). Until then the plan says "the language model is not ready" and only uses approved ideas.
- **Planned jobs from ideas.** The script stage still needs the model to turn an idea into a shot list. Typed stories (`scripts/ideas/*.json`) don't need it.
- **Final quality.** A long video at `final` (Cycles, 1080p) is a gaming-PC job; see docs/RENDER_TIME.md.
- **The plan is off by default.** Turn it on on the gaming PC once Ollama is there.
