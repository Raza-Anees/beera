# Phase 4: Beera writes the ideas

Beera now writes video ideas herself, with a free language model on your own PC (Ollama). She turns
away ideas that are too close to earlier ones. You approve the ones you like, and the model writes the
shot list. From there it is the same pipeline as before: voice, render, checks, then the Approve screen.

Nothing costs money. Claude stays off (docs/DECISIONS.md, question 9).

## The flow

1. **Ideas screen, *Write 10 ideas*.** This starts an `ideas` job with 2 stages:
   - **Write ideas** (`ideation`). The model gets:
     - the game's rules (the bible in `game.yaml`)
     - the genre playbook (`playbooks/sandbox.yaml`)
     - the last 10 videos and every title used so far
     - the ideas you rejected and why
     - your review notes and today's trend notes

     It answers with JSON that must match the `IdeaDraft` schema.
   - **Uniqueness check** (`uniqueness`). Each idea is turned away (*Too similar*) when any of these hold:
     - its meaning is more than 0.85 similar to an earlier idea, measured with the `nomic-embed-text` embeddings
     - its recipe changes fewer than 3 things against one of the last 20 videos
     - it uses the same hook type as either of the last 2 videos
     - its title is too close to a used title (0.8)

     Ideas in the same batch are compared with each other too.
2. **You decide on each idea.**
   - *Make this video* approves it, and Beera makes a video job (test quality). Nothing is posted.
   - *Reject* needs a reason. The next batch is told about it.
   - A *Too similar* idea can still be made with *Make it anyway*. The card shows the gate's reasons.
3. **Script stage.** The model turns the approved idea into the `Idea` shot list. It may only use the cameras, actions, times, moods and sound effects the pipeline can render.

   The same rules as for a typed idea apply:
   - the word count fits the format
   - zombies don't stand in daylight
   - every cue word is in its beat

   A broken answer is sent back to the model with its problems, up to 3 tries. The shot list is saved in `01-script/idea_from_model.json`, so a retry reuses it.

## Every model call is logged

The table `llm_calls` records, for each call:
- the prompt id and version (`ideation@1`, `script@1`)
- the model, tokens, time and cost
- whether the answer passed, and its problems if not

Settings > Models shows the calls and money for this month. With Ollama the money is always $0.00. A paid provider would be stopped at the monthly budget, and none is set up.

## Prompts and playbooks

- `prompts/ideation.md`, `prompts/script.md` and `prompts/metadata.md` each have a version number. A prompt with a missing variable is refused, so a half-filled prompt never goes out.
- `playbooks/sandbox.yaml` lists what tends to work for sandbox games: hooks, structures, pacing, and what to avoid.

## Settings > Models

| Setting | Default | Note |
|---|---|---|
| Writes ideas and scripts | `qwen2.5:7b` | fits in 8 GB; on the 6800 XT `qwen2.5:14b` writes better |
| Compares meaning | `nomic-embed-text` | small, CPU is enough |
| Ollama address | `http://127.0.0.1:11434` | |

The Ideas screen says when Ollama is missing or a model isn't downloaded, and shows the exact `ollama pull` commands.

## API

- `GET /api/llm`: whether the model is ready, what is missing, and the money spent this month.
- `GET /api/ideas?game=&status=&batch=`
- `POST /api/ideas/:id/decide` with `{decision: "approve", profile}` or `{decision: "reject", reason}`. Both are written to the audit log.
- A job of kind `ideas` (`POST /api/jobs`) takes `options.count`, `options.notes` and `options.trends`. A video job with `options.from_idea` takes no typed idea.

## Database

Migration 3 adds two tables:
- `ideas`: the draft, its status (proposed, duplicate, approved, rejected, used), the gate's reasons, similarity, embedding, video job, prompt and model.
- `llm_calls`

## Tests

73 tests in all. The new ones are in `test/creative.test.ts` and `test/uniqueness.test.ts`. A fake model stands in for Ollama, so they run without it. They cover:
- a broken answer sent back, and giving up after 3 tries
- Claude refused
- a 3-idea batch where the near copy is turned away
- approving an idea into a video job
- the shot list fixed after a zombie-in-daylight answer, and reused on retry
- the status when Ollama is down

## Not done yet

- **Not run with a real model.** Ollama is not installed on this PC, and downloading it needs your OK. Until then the ideas flow is checked only with the fake model.
- **Titles and tags** (`metadata`, prompt written) are not a stage yet. Today the title comes from the idea's title card.
- **Thumbnail variants and the picture-similarity check.** The hash is written and tested in `uniqueness.ts`, but not used by a stage yet.
- Learning from the numbers (views, retention) comes in Phase 6. Until then `learnings` tells the writer there are none.
