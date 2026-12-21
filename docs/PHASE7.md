# Phase 7: improvement proposals

Every week Beera looks back at how she worked and writes down what to change in herself. You approve a
change, and it gets its own git branch and worktree. There the tests and a smoke video check it, and
you merge it. **Beera never merges, pushes or deploys a proposal.**

## The weekly review

Every Monday from 09:00, while the core runs, Beera reviews the week before (Monday to Sunday). It is
checked once an hour and written once; you can turn it off in Settings, under *Improving Beera*. On the
Proposals screen, **Review last week now** writes it at any time.

The review reads:
- **Jobs**: done, failed and cancelled, for each kind
- **Videos**: approved, rejected, and your rejection notes
- **Quality checks**: which checks sent videos back, how many re-runs, and how many videos gave up after 2
- **Stages**: runs, average and longest time, retries and failures
- **Errors**: grouped by kind and stage, with an example
- **The language model**: calls, answers sent back for each prompt, and cost
- **Ideas**: written, turned away as too similar, approved and rejected, with your reasons
- **Viewers**: the analytics from Phase 6 (findings, drops for each camera move, hook drops)

It writes `reports/weekly-<monday>.md` in the Beera folder:
- the week in numbers, with a stage table
- what viewers did
- what you said
- next week's direction
- a **ranked list of proposals**

When the local model is ready (Ollama on the gaming PC), it writes the direction with the
`prompts/weekly.md` prompt. Until then the report points to the learnings files.

### Which proposals, and why

Each proposal has its evidence, an impact and an effort score from 1 to 5, and the files to look at.
They are ranked by impact divided by effort. A proposal needs a pattern; one bad day is not enough:

| Seen in the week | Proposal |
|---|---|
| a check sent videos back 2 or more times | fix the cause in the stage it sends back to (pipeline fix) |
| videos still failed after 2 re-runs | look at the check or the stage (QC rule) |
| the same error 2 or more times in a stage | fix it (pipeline fix) |
| the render takes more than half the time and over 2 minutes | make it faster (render speed) |
| a stage needed 3 or more retries | find why |
| 40% or more of a prompt's answers sent back (at least 4 calls) | make the prompt clearer |
| 40% or more of ideas too similar (at least 5) | give the writer more to vary: a template, subjects, hooks |
| viewers left during one camera move 2 or more times | a pacing rule for that shot |
| 2 or more hook drops | test a new hook type |
| you rejected a video with a note | act on your note |

Running the review again for the same week replaces the open proposals and keeps those you decided on.

## A proposal, step by step

1. **Approve: make its branch.** Beera adds a git worktree at `worktrees/<date>-<slug>`, on the branch
   `auto/improve-<date>-<slug>`, from the commit you are on. She puts the brief in `.beera-proposal.md`:
   why, the evidence, where to look, and the rules (follow the spec, add tests, don't touch your tools,
   don't merge or push).
2. **The change.**
   - *No coding agent is set (the default)*: open the worktree in Claude Code or your editor, follow the brief and commit on the branch.
   - *A coding agent is set* in Settings (for example `claude -p`): Beera runs it in the worktree with the brief. It stays off by default, because Claude Code can cost money on your plan.
3. **Check.**
   - The worktree must have no uncommitted changes.
   - Beera runs the tests of the **worktree's own code** (vitest in the worktree, with its own shared package) and, if ticked, a **smoke video**: the worktree's `scripts/video-job.mjs --profile smoke` in a scratch Beera folder (`data/check-home`, with your games and settings copied in).
   - She shows the diff, the test count and the smoke result.
   - It is *ready* only if the branch has commits and everything passed.
4. **You merge** (`git merge auto/improve-…`) when you are happy with the diff, then press **Close**. That removes the worktree and keeps the branch.

Every approve, reject, check and close is written to the audit log.

## API and database

- `GET /api/proposals`
- `GET /api/proposals/:id/diff`
- `GET /api/reports/weekly-<date>.md`
- `POST /api/proposals/review`
- `POST /api/proposals/:id/approve|reject|check|close`
- Migration 5 adds `proposals`. The `improve` settings: `weekly` (default on) and `coder` (default empty).

## Checked

- **6 new tests** (94 in all):
  - proposals from a busy week, ranked, each with its evidence
  - no proposals on a quiet week
  - the report's contents
  - the Monday week boundary
  - a review counting real jobs in a Beera folder (re-runs, render time, rejection notes, older jobs left out; decisions survive a second review)
  - the git flow in a scratch repo: worktree and brief, refused uncommitted changes, an empty branch failing, a committed change passing, the main branch never moving, and Close keeping the branch
- **End to end on this repo**, with the 3 test videos in the scratch Beera folder:
  - The review found 4 jobs and 4 re-runs, and proposed 3 changes, all from real faults: the "codec" and "mix" checks each sent 2 videos back (the codec one was the full-range colour fault fixed in Phase 3), and the render took 230 s of 419 s.
  - I approved the top one, so Beera made its worktree and branch, and I committed a one-line change there.
  - **Check**: 86 tests passed in the worktree (all but the long e2e tests), and a smoke video made by the worktree's own code was ready in 680 s. The diff showed 1 file. Main never moved.
  - Close removed the worktree. I then deleted that test branch myself.
  - The first try caught three faults, now fixed: the smoke video could not find the Python sidecar from a worktree; the report was named by the UTC date, a day early in Pakistan; and the proposals listed in the wrong order.

## Not done yet

- **No real week yet.** The review has only seen test jobs. The first real one comes after a week of real videos.
- **The coding agent** is wired but off, and it was not run here: Claude Code headless can cost money, so that is your call. With it off you do the change in Claude Code yourself, on the branch Beera made.
- **The direction from the model** waits for Ollama on the gaming PC. Until then the report uses rules.
- **The smoke video** uses the main checkout's `node_modules`, and so its `@beera/shared` link: a change to `packages/shared` is tested by the unit tests in the worktree, but not by the smoke video.
- **Prompt versions against retention** (spec section 11): each idea already records its prompt version. Comparing versions needs real viewer numbers.
