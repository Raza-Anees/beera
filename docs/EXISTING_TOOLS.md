# Existing tools (Phase 0 audit)

Audited on the **work PC** (Windows 11 Pro, Intel i5-9500, 32 GB RAM, Intel UHD 630, no WSL), 2026-12-18.

## 1. The six named tools: not found on this PC

The user folders (Desktop, Documents, Downloads, OneDrive) and `PATH` were searched for `bshort`, `vivid_look`, `dress`, `render_queue`, `fin.sh` and `thumb-pro`, including other spellings and file extensions. The only hits were the two `render_queue.mjs` files written during this session (section 2), which are **not** the user's `render_queue`. WSL is not installed, so `fin.sh` cannot run here as a bash script except through Git Bash.

They probably live on the gaming PC or in a repo that isn't on this machine. For each one, Phase 0 still needs:

| Tool | What the spec says it does | Needed to finish the audit |
|---|---|---|
| `bshort` | Part of the edit stage ("Remotion, with `bshort` where it fits") | Source, how it's called, input/output files |
| `vivid_look` | Colour grade presets (stage 6) | Is it a Blender script, an ffmpeg LUT or a Remotion filter? List of presets |
| `dress` | Places assets into scene templates (stage 4) | Which templates it expects, asset library layout |
| `render_queue` | Render presets and frame checks (stage 5) | Args, presets, how it reports progress and failure |
| `fin.sh` | Final checks (stage 9) | Which checks it runs, its exit codes, what it outputs. It's bash: which shell runs it on Windows? |
| `thumb-pro` | Thumbnails (stage 10) | Python or Node, inputs (frames? text?), output sizes |

**Until these are found, none of them can get an adapter.** Section 2 lists the pieces that do exist and already do most of the same jobs.

**Phase 2 update:** each stage now wraps the mc-shorts step that does the same job. The table in
[PHASE2.md](PHASE2.md) ("Stages") shows which of your tools each stage will call once it is found. `look` is a
plain ffmpeg stand-in for `vivid_look`, and is marked as one in every job's manifest.

## 2. What exists on this PC (built in this session, working)

Two finished projects in `Desktop\Work\automation\`. Both are plain folders (not Git repos yet), share one Python venv, and have produced finished, checked uploads.

| Project | Output | Notes |
|---|---|---|
| `climb-short` | `out/the-climb.mp4`: an original robot story, 60 s | Single video, procedural Blender scene |
| `mc-shorts` | `out/dirt-block/dirt-block.mp4`, `out/zombie-sunrise/zombie-sunrise.mp4`: 60 s each | Multi-episode, uses textures from the user's Minecraft install |

`mc-shorts` is the newer and more general one. All the interfaces below refer to it.

### 2.1 Pipeline steps

Run all of them with `node scripts/run.mjs [--episode <slug>|all] [--profile test|cpu|final] [--from <step>] [--only <step>]`.

| Step | Tool | Called as | Input | Output | Time (work PC, one 60 s episode) | How it fails |
|---|---|---|---|---|---|---|
| `assets` | Python | `python scripts/extract_assets.py [jar]` | Newest jar in `%APPDATA%\.minecraft\versions` | `assets/mc/**.png` (57 textures, git-ignored) | ~1 s | Exit 1 if no jar; lists textures missing in that version |
| `tts` | Kokoro 0.9.4, voice `am_liam` | `python scripts/tts.py <slug>` | `episodes/<slug>/script.json` (beats, voice, speed, length) | `public/<slug>/narration.wav` (24 kHz), `work/<slug>/sentences.json` | ~1–2 min (CPU) | Exits if the script can't fit the length even at 1.3× speed |
| `align` | faster-whisper `small.en`, CPU int8 | `python scripts/align.py <slug> [--logic]` | narration.wav, sentences.json, `episodes/<slug>/logic.py` | `public/<slug>/timeline.json`: word timings, match ratio, problems, events, HUD data | ~1–2 min | **Fails the build if under 90% of script words are heard correctly** |
| `sound` | numpy synth | `python scripts/sound.py <slug>` | timeline.json events, mood | `public/<slug>/music.wav`, `sfx.wav` (48 kHz) | ~5 s | Python traceback |
| `render` | Blender 5.3.1 | `blender -b --factory-startup [--gpu-backend opengl] -P blender/render.py -- --episode <slug> --profile <p> --start N --end N` (driven by `scripts/render_queue.mjs`) | timeline.json, `episodes/<slug>/scene.py`, `blender/mc.py` | `work/<slug>/frames/f_####.jpg` → `public/<slug>/scene.mp4` (ffmpeg crf 14) | **61–64 min** (2.0–2.1 s/frame) | Retries a frame range once. Skips frames already on disk, so it resumes after a crash. Error with the last 12 log lines |
| `hero` | Blender | `render.py ... --hero wide\|tall --res WxH --out F` | as render | `thumb_bg.jpg` 1280×720, `cover_bg.jpg` 1080×1920 | ~2 min each | Error if the file isn't written |
| `edit` | Remotion 4.0.550, React 19 | `node scripts/edit.mjs --episode <slug> [--stills-only\|--video-only\|--at s,s\|--preview]` | scene.mp4, audio, timeline (as `inputProps`) | `work/<slug>/edit.mp4` (h264 crf 17), `out/<slug>/thumbnail.jpg`, `cover.jpg` | 2.3–3.2 min | Stack trace. Error if an input file is missing |
| `finish` | ffmpeg 9.1 | `node scripts/finish.mjs --episode <slug>` | edit.mp4, timeline.check | `out/<slug>/<slug>.mp4`, `report.json` | ~15 s | **Exit 1 if any of 9 checks fail** (below) |

### 2.2 The checks `finish` runs today

1. Narration matches the script (≥ 90% of words)
2. Length within 0.15 s of target
3. Frame size 1080×1920
4. Frame rate
5. Codecs: h264 + aac
6. Loudness: two-pass `loudnorm` to −14 LUFS ±1
7. True peak ≤ −1.0 dBTP (target −1.5)
8. `freezedetect` (−60 dB, 0.5 s)
9. `blackdetect` (0.3 s, pix_th 0.06)

**Spec stage 9 also needs:**
- `silencedetect`
- a faster-whisper pass on the *final mix* (today only the narration track is checked)
- a licence check
- bitrate and SDR checks
- the "on purpose" freeze exceptions from the shot list

### 2.3 Content files

- **`script.json`**: `slug, title[], subtitle, endCard[], thumb[], voice, voiceSpeed, fps, durationSeconds, leadInSeconds, mood, lens`, plus `beats[] {text, label?}`. This is close to the spec's script and the first part of a recipe.
- **`logic.py`**: plain Python, no Blender. Given the word timings, it decides where every character and the camera are at time *t*. It also exports the sound cues and on-screen data. This is the spec's `shot_list.json` in code form. **The key design point: the animation is timed from the spoken words**, so narration is made *before* the scene is built.
- **`scene.py`**: builds the Blender scene and applies `logic.py` frame by frame.
- **`blender/mc.py`**: a reusable Minecraft toolkit:
  - pixel-sharp game-texture materials
  - one voxel world mesh, with hidden faces removed
  - box-UV mobs: player, zombie, creeper
  - torch, plants
  - a sky driven by the sun's position, with the square sun and moon

### 2.4 Environment facts that adapters must handle

- **Blender** `C:\Program Files\Blender Foundation\Blender 5.3\blender.exe`. On this PC EEVEE only starts with `--gpu-backend opengl` (Vulkan reports "No Vulkan device found"). Running several Blender processes gives **no speed-up**, because the graphics chip is the limit. This matches the spec's GPU pool of 1.
- **ffmpeg** is installed by winget under `%LOCALAPPDATA%\Microsoft\WinGet\Packages\Gyan.FFmpeg_…\…\bin\ffmpeg.exe`. The `WinGet\Links` shim is not visible to every process, so `findFfmpeg()` walks the Packages folder.
- **Python 3.12.10 venv** (`climb-short\.venv`). torch is **pinned to 2.8.0 CPU**, because kokoro 0.9.4 breaks on newer torch (`torch.jit.script` removed). faster-whisper must be given a 16 kHz numpy array, not a file path (a PyAV incompatibility).
- **Node** v26.15.0, npm 12.2.3, Git 2.56.1.
- **Remotion** is called programmatically (`bundle` → `selectComposition` → `renderMedia`/`renderStill`). The episode data is passed as `inputProps`, not bundled.

### 2.5 Known limits that block parts of the design

These are proposals, not fixes:

1. **Only 9:16 at 60 s** is built. 30 s and long-form 16:9 compositions don't exist yet.
2. **Captions sit in the platform UI zone.** They are at y 1318–1548 of 1920, inside the bottom 25%, and the right-side labels reach into the right 15%. They must move before any publishing.
3. **No `manifest.json`** per job (tool versions, seeds, licences). The folder per episode exists, but not per job.
4. **No asset library or licence records.** The scenes are built from code plus game textures; BlenderKit, Poly Haven and Mixamo are not used yet.
5. **The `test` profile renders at 720×1280** and is upscaled in the edit. `final` (Cycles GPU, 1080×1920) has never been run.
6. **The stage order differs from the spec.** Voice comes *before* scene build here (see ARCHITECTURE.md §4).
