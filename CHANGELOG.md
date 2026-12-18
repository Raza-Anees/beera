# Changelog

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
