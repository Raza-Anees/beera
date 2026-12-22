# Phase 2: a real short from a typed idea

Spec, section 12: *"Wrap the existing pipeline for one game, `short_30`… using an idea I type in by hand.
Done when: one click produces a final MP4 at least as good as my current manual flow, with a full
`manifest.json`."*

The game is Minecraft (Java Edition, your own copy). The "current manual flow" is `mc-shorts`, the
pipeline built earlier on this PC. Your six named tools (`bshort`, `vivid_look`, `dress`, `render_queue`,
`fin.sh`, `thumb-pro`) are still not on this PC (docs/EXISTING_TOOLS.md), so each stage wraps the
mc-shorts step that does the same job. Each stage is marked below, so it can call your real tool once
that is found.

## How to make a video

In the window: **Jobs → Make a video from an idea**. It opens with an example idea filled in.
Change the beats, pick a quality, and press **Make the video**.

From a terminal (same pipeline, no window):

```powershell
node scripts/video-job.mjs --profile test                 # the built-in example idea
node scripts/video-job.mjs --idea my-idea.json --profile final
```

| Quality | What it renders | Time on this PC (30 s video) |
|---|---|---|
| `smoke` | EEVEE 216×384, 10 frames a second; the edit at 270×480 | about 7 min in all. Only for checking the pipeline; not for posting |
| `test` | EEVEE 720×1280, 6 samples (the mc-shorts test profile) | see "Measured" below |
| `final` | Cycles on the GPU, 1080×1920, 96 samples | for the gaming PC (not measured yet) |

## The idea format

`packages/shared/src/idea.ts`. The core and the window both check an idea with these rules.

- **title**, **subtitle**, **end_card**, **thumb**: short lines of big text.
- **beats** (2 to 16), each with:
  - **text**: the narration.
  - **label**: optional words on screen.
  - **shots**: 1 to 3. Each shot sets a camera, a subject, an action, a time of day, a time-lapse on or off, and the weather. A second shot cuts in on a word you name.
  - **sfx**: sound cues, each on a word.
- **mood** (music), **look** (colour), **voice** and **speed**, **seed** (the world), **description**, **tags**.

| Choice | Values |
|---|---|
| Camera | wide, orbit (circle around), push in, pull out, track alongside, low angle, close-up, over the shoulder, from above |
| Who | Steve, zombie (Gary), creeper, nobody (landscape) |
| Doing | idle, walk, run, hop, wave, look around |
| Time | dawn, day, sunset, night; plus time-lapse ("time passes to reach this time") |

The script stage refuses these, with a plain reason:
- A script too long for the format. It says how many words to cut.
- A zombie in full daylight. Zombies burn in the sun in the game, so showing that would break the "honest footage" rule.
- The Minecraft template used for another game.

## Stages

Folders are `work/<game>/<job-id>/NN-stage/`. Each has `job.json` (the tool's input), `log.txt`, and what the stage made.

| # | Stage | Pool | Does | Wraps today (mc-shorts) | Your tool, once found |
|---|---|---|---|---|---|
| 1 | script | cpu | Checks the idea; writes `idea.json` and `shot_list.json` | `episodes/*/script.json` by hand | (Claude writes ideas in Phase 4) |
| 2 | voice | cpu | A Kokoro narrator (see Narrator voices below) says each beat; faster-whisper checks every word and times it. Misheard lines are said again, slower, once. Fails under 90% heard. Writes `narration.wav`, `voice.json`, `timeline.json` | `scripts/tts.py` + `align.py` → `python/voice.py` | n/a |
| 3 | sound | cpu | Music bed and effects made with numpy (no game audio), footsteps where someone walks | `scripts/sound.py` → `python/sound.py` | n/a |
| 4 | scene | gpu | Builds the world from the shot list and the seed, saves `scene.blend`, renders one small preview per shot | episode `scene.py` → `blender/templates/mc_world.py` | `dress` |
| 5 | render | gpu | Every frame; resumes after a stop (finished frames are kept, half-written ones are found and redone); joins the frames into `scene.mp4`, checks for black, records seconds per frame in `data/render-times.jsonl` | `blender/render.py` + `render_queue.mjs` → `blender/stages/render.py` | `render_queue` |
| 6 | look | cpu | Colour grade (ffmpeg preset). **Stand-in** | none in mc-shorts | `vivid_look` |
| 7 | edit | cpu | Remotion: captions timed to each word, beat labels, title and end card, sound mix. Text is kept out of the safe zones | `src/Short.jsx` → `remotion/src/Short.jsx` | `bshort` |
| 8 | thumbnail | gpu | Blender hero stills (wide and tall), then the words on top | `src/Thumb.jsx` → `remotion/src/Poster.jsx` | `thumb-pro` |
| 9 | package | cpu | Two-pass loudness to −14 LUFS, the 11 checks, captions `.srt`, `metadata.json`, `licences.json`, `report.json` in `final/` | `scripts/finish.mjs` | `fin.sh` |

Idea (stage 1) and uniqueness come from Claude in Phase 4. QC gates with automatic re-routing come in Phase 3. Today the package stage runs every check and fails the job if one fails.

### Checks on the final file (`final/report.json`)

The nine mc-shorts checks:
- narration ≥ 90% heard
- length ±0.15 s
- frame size
- frame rate
- h264 + aac
- loudness −14 ±1 LUFS
- true peak ≤ −1 dBTP
- no frozen picture
- no black gap

And two new ones:
- **Text inside the safe zone.** The edit writes the box of every piece of text to `layout.json`. The package stage checks each box against the zone: bottom 25%, right 15%, top 6%, left 4% (set in Settings → `safe_zone`).
- **Every asset has a licence.** A video is not packaged if any asset's licence is unknown.

### manifest.json

Every stage adds what it used:
- **tools:** Blender, ffmpeg, Python, Remotion, Kokoro and faster-whisper versions, plus the whisper model.
- **seeds:** the world seed.
- **licences:**
  - each Minecraft texture: your own install, "Minecraft Usage Guidelines: video use of the owner's own copy"
  - the Kokoro voice: Apache-2.0
  - the music and effects: own work
  - the font: drawn into the pictures, not shared
- **files:** everything each stage made.
- **stages:** each stage's result.

## What changed from the plan, and why

- **No `<template>.blend`.** The spec runs `blender -b <template>.blend -P stages/<stage>.py`. Here the template is code: `mc_world.py` builds the world from the seed. So the render stage builds it again exactly as the scene stage did, and `scene.blend` is saved only so you can open it. Blender is run as `blender -b --factory-startup --gpu-backend opengl --python-exit-code 1 -P blender/stages/<stage>.py -- --job <job.json>`. The backend is a setting; this PC's Intel graphics needs OpenGL.
- **The edit runs Remotion in its own process** (`remotion/render.mjs`, which calls `renderMedia`). It doesn't run inside the core, so a crash in the edit cannot take the queue down, and Cancel stops it.
- **Beera has its own Remotion project** (`/remotion`, pinned to 4.0.550 like mc-shorts). It is the mc-shorts edit with the story-only counters removed and every piece of text moved into the safe zone. In mc-shorts the captions sat inside the bottom 25%.
- **The textures** are copied from your installed Minecraft into `assets/mc/` (git-ignored) the first time a scene needs them.

## Not as good as the manual flow, yet

The template is generic. The two mc-shorts episodes had story-specific scenes:
- blocks placed on screen
- a cave and a sunrise chase with a burning zombie
- day counters on screen

`mc_world` gives every idea the same meadow, path, river and hills, three characters and nine camera moves. It has no building, no props, and no on-screen counters. A story that needs those still needs its own template (or `dress`, once found).

Also not done in this phase:
- The `final` (Cycles) profile was not run. This PC has no supported GPU for it.
- No one has listened to the audio. The checks measure loudness and peaks, not how it sounds.
- Remotion's licence is free for individuals and small teams; larger companies need a paid licence. Check that it covers you before this scales.

## Measured

Both runs used the work PC (i5-9500, Intel UHD 630) and the built-in example idea, "THE LAST TORCH": 6 beats, 82 words.

| Stage | `smoke` | `test` |
|---|---|---|
| script | 0 s | 0 s |
| voice | 43 s | 39 s (one line said again; 81/82 words, then the number fix) |
| sound | 7 s | 7 s |
| scene | 35 s | 51 s |
| render | about 3.5 min (250 frames) | 42 min (900 frames, 2.78 s a frame) |
| look | <1 min | 12 s |
| edit | about 1 min | 76 s |
| thumbnail | 41 s | 56 s |
| package | a few s | 6 s |
| **all** | **6.6 min** | **46.1 min** |

The `test` run (`work/minecraft/20261218-152839-5dcd/final/`) passed all 11 checks:

| Check | Result |
|---|---|
| Size | 1080×1920, 30 fps, h264 + aac |
| Length | 30.10 s |
| Loudness | −14.3 LUFS, true peak −1.5 dBTP |
| Narration | 98.8% of words confirmed |
| Picture | no freeze, no black |
| Text | inside the safe zone |
| Licences | 29 assets, all recorded |

The file is 43.7 MB.

The voice check had heard "forty" as "40". Numbers now count the same either way.

## Narrator voices

Every video used to have the same narrator, `am_liam`. Now an idea's `voice` is `auto` by default, and the voice stage picks a narrator that suits the idea's mood and that the last two finished videos of the game didn't use, so the channel doesn't sound the same video after video. The choice is repeatable for a job, logged, and saved as `02-voice/voice_choice.json`. To choose one yourself, pick it in the Voice box of the New video form, or set `voice` in the idea.

| Voice | Sounds like | Used for |
| --- | --- | --- |
| `am_michael` | American man, warm | warm |
| `am_puck` | American man, lively | warm |
| `af_heart` | American woman, warm | warm |
| `af_bella` | American woman, bright | warm |
| `bf_emma` | British woman, clear | warm |
| `bm_fable` | British man, storyteller | warm and tense |
| `am_fenrir` | American man, deep | tense |
| `am_onyx` | American man, low and calm | tense |
| `bm_george` | British man, serious | tense |
| `af_nicole` | American woman, soft and close | tense |
| `am_liam` | American man, the first voice | only when chosen |

All are Kokoro-82M voices (Apache-2.0, recorded in each video's licences). British voices (`b…`) use Kokoro's British pronunciation. Each voice file (about 0.5 MB) is downloaded once, the first time it is used. The list is `VOICES` in `packages/shared/src/idea.ts`.

