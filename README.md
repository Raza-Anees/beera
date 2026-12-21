# Beera

Control centre for the game-video pipeline. The full plan is in [docs/BUILD_SPEC.md](docs/BUILD_SPEC.md).

**Status: Phase 1** (app shell and job engine). Jobs run *practice* stages that pretend to work; the real
pipeline stages come in Phase 2.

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

`apps/beera-core/test/e2e-resume.test.ts` is the Phase 1 "done when" check. It starts the real core,
kills it partway through a job's render stage, starts it again, and checks three things: the job finishes,
the render carries on from its checkpoint, and the earlier stages are not redone.

## Folders

- `data/`: the database (`beera.db`), `core.json` (port and token for the window), lock file and logs. Git-ignored.
- `work/`: job folders. Git-ignored.
- `games/`: game profiles. Tracked in Git. Never put tokens or passwords in them.
- `BEERA_HOME=<folder>` points the core and the window at a different Beera folder (used by the tests).
