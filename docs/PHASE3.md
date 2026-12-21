# Phase 3: quality checks, automatic re-runs, approval queue

Spec (BUILD_SPEC.md §12): stage 9, plus the approval screen with the safe-zone overlay and notes.
Done when a deliberately broken video (silence, freeze, wrong loudness) is caught and the stage at
fault is run again.

## What runs now

A video job has **10 stages**:

> script → voice → sound → scene → render → look → **edit** → **qc** → thumbnail → package

- **Edit** now masters the loudness itself: a two-pass `loudnorm` to −14 LUFS and −1.5 dBTP, with AAC at 48 kHz. That makes loudness the edit's job, so a loudness fault is blamed on the edit and fixed there.
- **QC** (`apps/beera-core/src/stages/video/qc.ts`) runs the 13 checks below on the edited video and writes `08-qc/qc_report.json` and `08-qc/qc_summary.txt`.
- **Package** no longer checks anything. It refuses to package unless QC passed, then copies the video, captions, thumbnail, metadata, licences and `report.json` into `final/`.

### The checks

| Check | Rule | Re-run if it fails |
|---|---|---|
| Narration heard in the final mix | faster-whisper on the finished sound (music included) hears ≥ 85% of the script's words | **edit** (music too loud), or **voice** if the narration alone was already under 90% |
| Length | matches the timeline ±0.15 s and stays inside the format (short_30: 25–35 s) | edit |
| Frame size | 1080×1920 (smoke profile: 270×480) | edit |
| Frame rate | 30 fps | edit |
| Codecs and colour | H.264 yuv420p + AAC, SDR only (no PQ or HLG) | edit |
| Bitrate | video ≤ 25 Mbps, audio ≥ 96 kbps | edit |
| Loudness | −14 LUFS ±1 | edit |
| True peak | ≤ −1 dBTP | edit |
| No frozen picture | `freezedetect`, nothing longer than 0.5 s | the **earliest** stage whose own file already shows the freeze at that moment: render, then look, otherwise edit |
| No black gap | `blackdetect`, 0.3 s | the same way: render, look, otherwise edit |
| No unplanned silence | `silencedetect` −50 dB, nothing longer than 0.7 s, except the planned fade in the last second | **sound** if `music.wav` is silent at the same moment, otherwise edit |
| Text inside the safe zone | every caption, label and title box is clear of the bottom 25% and the right 15% | edit |
| Every asset has a licence | no unknown source or licence | **nobody**: the job stops and asks you |

### Sending a job back

- When checks fail, QC names the earliest stage at fault.
  - The core resets that stage and every stage after it; the stages before it stay done (`Queue.sendBack`).
  - The note on that stage says why, for example "re-run 1: the checks found loudness".
- The stage reads `job.rework` to see that it is a re-run.
  - **Render** deletes the frames around each frozen or black moment, so only those frames are rendered again.
  - **Edit** never puts the test faults in twice.
- At most **2 re-runs per job** (`MAX_REWORK`). If the checks still fail after that, the job fails with "The checks still fail after 2 re-runs…" and waits for you.
- When you start a re-run yourself (Run again from this stage), the count starts again at 0.

### Testing the checks on purpose

- In the window: tick **Test the checks (spoil the first edit)** under the New video form.
- From a terminal: `node scripts/video-job.mjs --profile smoke --break silence,freeze,loudness`
- The first edit then gets 1.5 s of silence, a 1.5 s frozen picture and −12 dB of loudness (`black` is also available). Each is logged as `TEST: spoiled on purpose …`.

## Approval queue

- A finished video job gets `review: pending` and appears on the new **Approve** screen. The menu shows how many are waiting.
- The screen shows:
  - **The player**, with the platforms' button zones drawn on the video (bottom 25%, right 15%, top 6%, from Settings → safe zone). You can hide or show them.
  - **The quality checks**, and "What I fixed on my own" (each re-run, with what it fixed).
  - **How it differs from the last 5** videos of the same game.
    - The recipe has 14 fields: format, template, mood, look, voice, beats, shots, opening shot, cameras, who's on screen, time of day, weather, narration length and labels.
    - The table shows how many fields changed against each earlier video. Fewer than 3 changes is marked "too similar", the rule the Phase 4 uniqueness check will enforce.
  - **Your notes**, with Approve and Reject.
    - Reject needs a reason.
    - Approve is disabled while any check fails.
    - Approving posts nothing. Phase 5 publishes, and it asks first.
- Your decision and notes are saved on the job (`review_status`, `review_notes`, `reviewed_at`), in `final/review.json`, and in the audit log. Phase 4 reads the notes before writing the next ideas.
- API:
  - `GET /api/reviews?status=pending|approved|rejected`
  - `POST /api/jobs/:id/review {decision: "approve"|"reject", notes}`
  - `GET /api/jobs/:id/compare`

## Database

Migration 2 adds `jobs.review_status`, `review_notes`, `reviewed_at` and `rework_json`. A test still checks that the SQL and the Drizzle tables agree, column for column.

## Tests

The new file `apps/beera-core/test/qc.test.ts` has 11 tests:

- The rules from numbers:
  - a good video passes
  - each fault blames the right stage
  - the planned end fade is allowed
  - HDR, the wrong size, a high bitrate and an unknown licence are refused
- An ffmpeg-made 6-second clip with silence, a freeze, black and quiet sound. The detectors find each fault at the right second.
- The queue:
  - send back to edit
  - giving up after 2 rounds
  - refusing a later stage
  - the approval flow

## Checked on a real job

Smoke profile, job 20261218-165853-8994, run with `--break silence,freeze,loudness`:

| Round | Checks that failed | Sent back to | Measured |
|---|---|---|---|
| first edit (spoiled) | codec, loudness, freeze, silence | edit | full range `yuvj420p`; -26.3 LUFS; 1.53 s freeze at 13.50 s; 1.51 s silence at 9.00 s |
| re-run 1 | codec | edit | full range `yuvj420p` (planted faults gone) |
| re-run 2 | none | — | `yuv420p` TV range; -14.3 LUFS; -1.4 dBTP; 100% of words heard; no freeze, black or silence |

Then thumbnail and package ran, and the video went to the Approve screen as *waiting*.

The colour fault was real, not planted: Blender's JPEG frames are full range, and every video before
Phase 3 carried that into the final file. Edit now masters the picture to TV-range BT.709.
