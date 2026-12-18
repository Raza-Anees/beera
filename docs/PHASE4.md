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

78 tests in all. The new ones are in `test/creative.test.ts`, `test/metadata.test.ts` and `test/uniqueness.test.ts`. A fake model stands in for Ollama, so they run without it. They cover:
- a broken answer sent back, and giving up after 3 tries
- Claude refused
- a 3-idea batch where the near copy is turned away
- approving an idea into a video job
- the shot list fixed after a zombie-in-daylight answer, and reused on retry
- the status when Ollama is down

## Titles and tags (stage 10 of 11)

A video job now has 11 stages: a **Titles and tags** stage (`metadata`) runs between Thumbnail and Package.

- **Video from an approved idea:** the model writes the words (`prompts/metadata.md`):
  - YouTube: title, description, up to 15 tags and a pinned comment
  - Instagram: caption and hashtags
  - Facebook: title and description
  - 3 thumbnail texts

  An answer is sent back when:
  - the title is 70 characters or more
  - the title is too close to a used title
  - the game's hashtags are missing
  - the description lacks the game's call to action
- **Typed idea:** the words come from the idea as before, now in the same shape, and no model is needed.
- **Two checks that only warn.** They are shown under *Before posting* on the Approve screen, and you decide:
  - **Title unlike earlier ones.** Compared with earlier finished videos and other ideas; 80% alike or more warns. A sequel title like "The Last Torch Returns" is 83% alike "The Last Torch".
  - **Thumbnail unlike earlier ones.** A 64-bit picture hash of the thumbnail is compared with earlier videos' thumbnails; fewer than 10 differing bits warns.

  Each video's hash is kept in `final/report.json`.
- `final/metadata.json` has the words for each platform, the model and prompt that wrote them, and the shared title and tags.

**Checked on a real smoke video** (job 20261218-173628-2166), all 11 stages. It repeats an earlier video, so both warnings fired:
- the title is 100% alike "THE LAST TORCH"
- only 2 of 64 thumbnail bits differ

## On the gaming PC

Ollama goes on the gaming PC (RX 6800 XT, 16 GB). It is free.

1. Install Ollama from ollama.com (Windows installer). It supports the 6800 XT.
2. Download the two models:

   ```powershell
   ollama pull qwen2.5:14b
   ```

   ```powershell
   ollama pull nomic-embed-text
   ```
3. In Beera, go to Settings > Models and set *Writes ideas and scripts* to `qwen2.5:14b`. The Ideas screen then says the model is ready.

If 14b is too slow while Blender renders, use `qwen2.5:7b`. One GPU job runs at a time (docs/DECISIONS.md), so the model and a render share the card in turns.

## Not done yet

- **Not run with a real model.** Ollama goes on the gaming PC (you decided 2026-12-18). Until then, ideas, shot lists and titles from the model are checked only with the fake model.
- **Thumbnail variants.** The thumbnail is checked against earlier ones, but Beera doesn't yet make 3 versions to choose from. When it looks too alike, you see a warning.
- Learning from the numbers (views, retention) comes in Phase 6. Until then `learnings` tells the writer there are none.
