# Beera

Control centre for the game-video pipeline. The full plan is in [docs/BUILD_SPEC.md](docs/BUILD_SPEC.md).

**Status: Phase 8.** Beera makes long videos too: 5 to 10 minutes, wide (1920×1080), with YouTube chapters.
The new **Plan** screen shows the daily plan. When you turn it on, Beera turns approved ideas into each game's videos
for the day, and renders them at night (01:00-09:00) unless you press Render now. When ideas run low she writes new ones.
She backs up the database every day, and cleans old renders when you turn that on ([docs/PHASE8.md](docs/PHASE8.md)).
She can also make **gameplay** videos: first person with the hand, hotbar and hearts, building a house or mining
down to diamonds by the game’s own rules ([docs/GAMEPLAY.md](docs/GAMEPLAY.md)).
Every morning she writes a note on yesterday, and every Monday a review. Each fix comes as an instruction you can paste to Claude
([docs/GETTING-BETTER.md](docs/GETTING-BETTER.md)). Setting up the gaming PC: [docs/GAMING-PC.md](docs/GAMING-PC.md).

**Phase 7.** Every Monday Beera reviews the week before and proposes changes to herself, each
with its numbers. An approved proposal gets its own branch, where the tests and a smoke video check it.
She never merges it; you do ([docs/PHASE7.md](docs/PHASE7.md)).

**Phase 6.** Import a published video's YouTube Studio numbers and Beera shows where viewers left,
next to the shot on screen. She scores it against the channel, and writes what she learns into
`games/<slug>/learnings.md`; the next ideas batch reads it ([docs/PHASE6.md](docs/PHASE6.md)). Phase 5 (publishing) waits for your accounts.

**Phase 4.** Beera writes ideas with a free local model (Ollama). She turns away the ones too
close to earlier videos. Approve an idea and the model writes its shot list ([docs/PHASE4.md](docs/PHASE4.md)).
Or type a video idea yourself. Either way Beera makes the finished short. The steps are:
- voice and word timing
- music
- the 3D scene and the render
- colour
- edit, with loudness mastering
- 13 quality checks
- thumbnail

When a check fails, the stage that caused it runs again, at most twice. Finished videos wait on the
**Approve** screen for your yes; nothing is ever posted. It is built for one game (Minecraft) so far.

How it works: [docs/PHASE2.md](docs/PHASE2.md) for the pipeline, [docs/PHASE3.md](docs/PHASE3.md) for the
checks and approval. Your answers and my suggestions are in [docs/DECISIONS.md](docs/DECISIONS.md).

## Start it

```powershell
npm install
npm run build        # builds the window app
npm start            # opens the window; it starts the core if it isn't running
```

Or run the core on its own (it keeps running without the window):

```powershell
npm run core
```

Closing the window hides it to the tray. The core keeps running and keeps jobs going. The tray menu can
start and stop the core. **Close window** closes only the window.

## Make a video

**Jobs → Make a video from an idea** in the window, or from a terminal:

```powershell
node scripts/video-job.mjs --profile test
```

The finished files go in `work/<game>/<job-id>/final/`: the video, captions (`.srt`), thumbnail, cover,
`metadata.json`, `licences.json` and `report.json`.

It needs Blender 5.3, ffmpeg, and the Python venv with Kokoro and faster-whisper (`climb-short\.venv` on
this PC, found by itself). It also needs Minecraft Java installed: its textures are copied into `assets/mc/`
(git-ignored) the first time.

## What's in Phase 1

| Part | Where |
|---|---|
| Core daemon: local API on 127.0.0.1 with a random token, live updates over WebSocket | `apps/beera-core/src/main.ts`, `server.ts` |
| Durable job queue on SQLite: leases, heartbeats, retries with backoff, resume after a crash, cancel, run again from a stage | `queue.ts` |
| Work pools: GPU = 1, CPU = 2, network = 2 (set in Settings) | `workers.ts` |
| Practice stages that save a checkpoint each step, like the real render keeps finished frames | `stages/practice.ts` |
| Game profiles in `games/<slug>/game.yaml`, checked against one set of rules | `games.ts`, `packages/shared/src/game.ts` |
| Tool finder: Node, Blender, ffmpeg, ffprobe, Python venv, Remotion, Git, Git Bash | `tools.ts` |
| Window: Jobs (live progress, logs, cancel, retry), Games (form and YAML editor), Settings | `apps/beera-ui` |

Each job has its own folder, `work/<game>/<job-id>/`, holding a `manifest.json` and one folder per stage
(with `log.txt`, `checkpoint.json` and `output.json`).

## Tests

```powershell
npm test
```

The tests check the idea rules, shot timing, the captions file, safe zones, the tool runner (including
that Cancel stops a tool), damaged-frame detection, and the template's motion logic (in Python, with the
venv). The whole video pipeline at smoke size takes about 7 minutes, so it is run on its own:
`node scripts/video-job.mjs --profile smoke`.

`apps/beera-core/test/e2e-resume.test.ts` is the Phase 1 "done when" check. It starts the real core,
kills it partway through a job's render stage, starts it again, and checks three things: the job finishes,
the render carries on from its checkpoint, and the earlier stages are not redone.

## Folders

- `data/`: the database (`beera.db`), `core.json` (port and token for the window), lock file and logs. Git-ignored.
- `work/`: job folders. Git-ignored.
- `games/`: game profiles. Tracked in Git. Never put tokens or passwords in them.
- `python/`: the voice and sound steps (read a job JSON, print JSON).
- `blender/`: the Minecraft toolkit (`lib/`), the `mc_world` template, and the Blender stage scripts.
- `remotion/`: the edit, thumbnail and cover.
- `assets/`: textures copied from your own Minecraft. Git-ignored, never shared.
- `BEERA_HOME=<folder>` points the core and the window at a different Beera folder (used by the tests).
