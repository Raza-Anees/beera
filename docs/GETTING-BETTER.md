# How Beera gets better every day

Beera's model does not learn: its weights never change. She gets better by **remembering what worked** and
feeding it into the next ideas, and by **code improvements** you approve. This page shows how the parts fit together.

```
post → numbers → learnings.md ─┐
your approve / reject ─────────┼→ next ideas get better          (automatic)
QC failures, errors, times ────┤
daily note + weekly review ────┘→ instructions you give Claude → the pipeline gets better (you decide)
```

## 1. The numbers (Phase 6)

- **Getting the numbers in:** after a video is posted, import its YouTube Studio exports on the **Analytics** screen, at 24 h and again at 7 days. Once Phase 5 connects your accounts, they come in on their own.
- **What Beera works out:**
  - where viewers left, next to the shot and line on screen at that moment
  - a score against the channel's last 30 videos
  - findings, written to `games/<slug>/learnings.md`
- **The bandit:** it picks the next recipe from the scores. 7 times in 10 it takes the best so far; 3 in 10 it tries something less tested.

### What the bandit tests

| Dimension | Choices | Where it comes from |
|---|---|---|
| **kind** | story, gameplay | the video's template (`mc_world` / `mc_play`) |
| **site** | house, mine | gameplay only |
| **view** | first_person (60%+ of the time), mixed, third_person | the shot list |
| hook_type, structure, pacing, music_mood, thumbnail_style | see `packages/shared/src/ideas.ts` | the idea's recipe |
| length | short_30, short_60 | the format |

Kind, site and view are read from what the video **really was**, so videos you typed yourself count too.

A finding looks like: *gameplay videos beat the channel average: +0.8σ, n=6*. A choice needs at least 2 scored videos before it becomes a finding.

## 2. The ideas writer knows both kinds

- `prompts/ideation.md` (v3) explains story and gameplay, and lists the two sites with their parts in order.
  - It mixes the kinds. When `learnings.md` suggests a kind or a site, it follows that for most ideas; otherwise about a third are gameplay.
  - Long videos are story only, because a gameplay site is over in about a minute.
- Each idea's recipe says `kind`, plus `site` for gameplay. The uniqueness gate counts a change of kind as a real difference.
- `prompts/script.md` (v3) gets rules for the idea's kind. The answer is sent back to the model until it uses:
  - the right template
  - the right site
  - every part of the site once, in order

## 3. Daily note and weekly review

Both are on the **Proposals** screen, and both can be turned off in **Settings → Improving Beera**.

- **Daily note** (`reports/daily-<date>.md`, every morning from 09:00, on yesterday):
  - jobs and videos, quality-check re-runs, the slowest stage, errors
  - what viewers did and what you said
  - up to 3 things **worth fixing**
- **Weekly review** (`reports/weekly-<date>.md`, Mondays from 09:00):
  - the whole week in numbers, and next week's direction
  - ranked **improvement proposals**, each with its evidence, impact and effort

Every fix, daily or weekly, ends with **Give this to Claude**: an instruction you can paste as it is. It names
the change, why, the evidence, which files to start with, and the rules: tests must pass, ask before
deleting or rewriting your tools, before changing Git history, publishing or spending money, and never merge
or push without asking.

You can also press **Approve** on a weekly proposal, which gives it its own branch. Beera never merges anything.

`reports/` is git-ignored, so the notes stay on your PC.

## Your part, each day

1. Watch and approve or reject what was made. Your notes go into the next ideas.
2. Post the approved videos, then import their numbers at 24 h and 7 days.
3. Read the daily note (2 minutes). If something is worth fixing, paste its instruction to Claude.
4. On Mondays, read the weekly review and approve the proposals you want.
