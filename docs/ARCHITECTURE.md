# Architecture (Phase 0 draft)

This follows BUILD_SPEC.md. Where this document departs from the spec, it says so and gives the reason. Nothing here is built yet.

## 1. Where it runs

The spec's API listens on 127.0.0.1 only, so **`beera-core` and `beera-ui` run on the same machine.**

| | Work PC | Gaming PC |
|---|---|---|
| GPU | Intel UHD 630 (EEVEE via OpenGL only) | RX 6800 XT 16 GB (Cycles via **HIP**; OptiX/CUDA are NVIDIA-only) |
| Use | Development, tests, 720p previews | **Proposed home of beera-core**: final renders, scheduled publishing, analytics pulls |
| OS | Windows 11 Pro | Unknown (question Q5) |

**Proposal:** develop on the work PC, and run the production daemon on the gaming PC as a Windows service (or a login-started tray app). The repo is shared through Git. Renders, `work/` and `data/` never leave the gaming PC. Every path goes through `config/paths.json` (auto-detected, as `lib.mjs` does today).

**Windows-first.** The spec guessed Linux, macOS or WSL from `fin.sh`. This PC is Windows. Adapters spawn processes without a shell. A bash tool like `fin.sh` runs through Git Bash (`C:\Program Files\Git\bin\bash.exe`), found by auto-detection.

## 2. Components

```
beera-ui (Electron + React)  ──HTTP/WS, 127.0.0.1, random token──>  beera-core (Node + TS daemon)
                                                                     │
         ┌────────────────────────┬──────────────────┬───────────────┼───────────────────┬───────────────┐
     orchestrator            durable queue        scheduler      tool adapters        publishing     analytics
   (job → stages)       (SQLite: lease, heartbeat,  (croner)    Blender, Remotion,   YouTube, IG, FB  pulls, scoring,
                         pools: GPU=1, CPU=N, net)              ffmpeg, Python CLIs,  (official APIs)  bandit, learnings
                                                                Claude API, git
         │
     data/beera.db (better-sqlite3 + Drizzle)        work/<game>/<job-id>/<stage>/ + manifest.json
```

- **Python sidecar** (`/python`): short-lived CLIs that read a JSON file and print JSON. This is the same pattern as `tts.py`, `align.py` and `sound.py` today, made uniform (`--job job.json`, JSON on stdout, logs on stderr). It keeps the torch 2.8 pin.
- **Blender stages:** `blender -b [template.blend] --python-exit-code 1 -P blender/stages/<stage>.py -- --job job.json`. Today's scenes are built from code with no `.blend` template, and both styles are supported: a game profile names either a template or a scene module.
- **Remotion** (`/remotion`): one composition per format (`short_30`, `short_60`, `long`). Data comes in as `inputProps`, exactly like `edit.mjs` today.

## 3. How today's working pieces become adapters

| Spec stage | Becomes an adapter around | Change needed |
|---|---|---|
| 3. Script and shot list | `script.json` + `logic.py` | Claude writes the shot list as JSON. A generic `logic` engine turns it into timings (today it is hand-written Python per episode) |
| 4. Scene build | `scene.py` + `mc.py` (and `dress` once found) | Read `shot_list.json`; write `scene_manifest.json` with assets and licences |
| 5. Render | `blender/render.py` + `render_queue.mjs` (and the user's `render_queue` once found) | Report per-frame progress to the queue; feed the render-time estimator; add preview and final presets |
| 6. Look | `vivid_look` (not found) | Unknown until audited. Today: view transform *Standard / Medium High Contrast* |
| 7. Voice | `tts.py` + `align.py` | Regenerate only the lines that fail (today the whole build fails under 90%); add a WER threshold per line |
| 8. Edit | `edit.mjs` + `src/Short.jsx` (and `bshort` once found) | Formats 30 s and long; safe-zone layout; music ducking under the voice |
| 9. QC | `finish.mjs` (and `fin.sh` once found) | Add the checks listed in EXISTING_TOOLS §2.2; structured `qc_report.json` per check |
| 10. Thumbnail | `render.py --hero` + `Thumb.jsx` (and `thumb-pro` once found) | 2–3 variants, pHash check |
| 12. Package | new | Per-platform folder, `.srt` from word timings (already in timeline.json) |

## 4. One change to the stage order (proposal)

The spec runs **Voice (7) after Render (5)**. Today's pipeline does the reverse, on purpose: it speaks first, times every word, and then times the animation and camera cuts to the words. That is why lips, actions, labels and sound cues land on the right word.

**Proposed order:** 1 Ideas → 2 Uniqueness → 3 Script + shot list → **7 Voice and word timing** → 4 Scene build → 5 Render → 6 Look → 8 Edit → 9 QC → 10–14.

Cost: a voice fix after render means re-rendering the affected shots. That is acceptable, because voice fails are rare (99–100% word match so far) and they are caught before any render starts.

## 5. Job folder

```
work/<game>/<job-id>/
  manifest.json          inputs, outputs, tool versions, seeds, licences, prompt versions
  01-idea/ 02-unique/ 03-script/ 07-voice/ 04-scene/ 05-render/frames/ 06-look/ 08-edit/ 09-qc/ 10-thumb/ 11-meta/ 12-package/
```

Each stage writes only inside its own subfolder, and it can be re-run from the files of the stages before it. `render.py` already skips frames that exist, so a killed render resumes from the frame it stopped at.

## 6. Folder layout

The spec's monorepo layout, unchanged. Today's projects move in like this:
- `mc-shorts/blender/mc.py` → `/blender/lib/mc.py`
- each episode's `logic.py` and `scene.py` → `/games/minecraft/scenes/`
- `scripts/*.py` → `/python`
- `src/*.jsx` → `/remotion`

`climb-short` and `mc-shorts` stay where they are as the reference "manual flow" for Phase 2's "at least as good as" test.

## 7. Claude

- Settings hold the model ids. Defaults: `claude-sonnet-5-5` for ideas, scripts and analysis; `claude-haiku-5-5` for tags and quick checks; `claude-opus-5-5` for the weekly review. `claude-fable-5-2` is available as the most capable option if the budget allows.
- Every call goes through one client that logs tokens and cost and checks the monthly cap. The game bible is cached as a prompt prefix.
- Code improvement runs `claude -p` in a git worktree on `auto/improve-<date>-<slug>`. It never merges.
