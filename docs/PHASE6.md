# Phase 6: analytics and the learning loop

Beera reads how each published video did and finds where viewers left. She names the shot, the line and
the label that were on screen at each drop. She scores every video against the channel's own recent
videos, and suggests the next recipe with a bandit. What she learns goes in `games/<slug>/learnings.md`,
and the next ideas batch reads that file.

## Where the numbers come from

Phase 5 (publishing) is waiting for your accounts, so Beera can't fetch numbers from the platforms yet.
Until then you **import YouTube Studio exports** on the Analytics screen, as BUILD_SPEC section 10 allows:

1. In YouTube Studio, open the video, then *Analytics*, *Advanced mode*, *Export*.
2. Choose the **Totals** file and the **Audience retention** file, or paste them.
3. Pick the platform and the time after posting. *7 days* is the final score and *24 hours* is the early signal.

The parsers accept several layouts:
- a header row and a *Total* row, or `name,value` lines
- positions in percent, as a 0–1 ratio, or as times (`0:14`)
- retention in percent or as a 0–1 ratio

Instagram and Facebook numbers can go in the same way. Once Phase 5 connects the accounts, the platform APIs fill the same `metrics` table at 1 h, 24 h, 72 h, 7 d and 28 d.

## What Beera works out

- **Drops next to their shot.**
  - The curve is sampled every 0.5 s.
  - A drop is a 1-second window that loses at least 3 points of audience, and at least 2.5× the video's usual loss per second.
  - Drops that touch are joined into one.
  - Each drop is matched to the timeline Beera made for that video (`02-voice/timeline.json`): the shot, camera, subject, action, time of day, the spoken line and the on-screen label.
  - Drops in the first 3 seconds count as **the hook**; drops in the last 1.5 s count as **the ending**.

  Example: *drop of 16% at 0:11 during shot 5, over shoulder on steve (run, night): "Steve ran. Gary followed…"*
- **The score.** Each metric becomes a z-score against the channel's last 30 videos with numbers: average % viewed, average watch time, and shares per view. The video's score is their mean. A score needs at least 3 other videos with numbers.
- **What each choice earns.** The average score of the videos that used each recipe choice: hook type, pacing, structure, music mood, length and thumbnail style.
- **The bandit.** Thompson sampling on each dimension: a choice's score is drawn from N(mean, 1/√(n+1)).
  - About 3 in 10 choices pick a less-tried option instead.
  - A choice with no scores is marked *not tried yet*, never *best*.
  - Only lengths the pipeline can make are suggested (short_30, short_60).
- **Findings.** A finding needs a choice used by at least 2 scored videos, with a mean of ±0.3σ or more. Findings also cover the camera moves where viewers keep leaving, and how often the hook loses viewers. Each line carries its evidence, for example *countdown hooks beat the channel average: +1.2σ, n=5*.

## learnings.md

`games/<slug>/learnings.md` is rewritten after each import. It has three parts:
- **Beera's findings**
- **Suggested for the next batch**
- **Your notes**: everything under this heading stays exactly as you wrote it

The ideas writer gets the whole file as `learnings` in `prompts/ideation.md`. Before the batch is written, the file is brought up to date. If no video has numbers yet, the writer is told so and no file is made.

## API and database

- `POST /api/jobs/:id/metrics` with `{platform, age, totals_csv, retention_csv}` (written to the audit log)
- `GET /api/jobs/:id/analytics`
- `GET /api/analytics?game=`
- Migration 4 adds `metrics`: per video, platform and age, the totals and the retention curve.

## Checked

- **88 tests** (10 new in `test/analytics.test.ts`). They cover:
  - the export parsers
  - a 15% drop at 0:09 named as the track shot and its line
  - a hook drop
  - no false drops on a smooth curve
  - z-scores, the bandit choosing and exploring
  - findings, and the learnings file keeping your notes
  - end to end: 4 imported videos, a score, findings, and the idea writer's prompt carrying the learnings and the suggestions
- **On the 3 real test videos** in the scratch home, with **sample** retention files I made, each drop landed on the shot really on screen. One example: a drop at 11.2 s fell in shot 5, an over-the-shoulder run that starts at 11.32 s.

## Not done yet

- **No real numbers yet.** None of Beera's videos has been posted, so nothing has been scored on real viewers. The first real check comes after Phase 5 posts videos, or when you import Studio exports of posted videos.
- **Pulling numbers from the platform APIs**: Phase 5, after the accounts are connected.
- **Writing the learnings with the model**: the findings are counted by rules for now. Turning them into wording with Ollama can come later; the file and the prompt are already in place.
- **Experiments**: each video's parent recipe and what changed. The Approve screen already shows how a video differs from the last 5, but it isn't stored per video yet.
