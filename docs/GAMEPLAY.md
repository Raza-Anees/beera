# Gameplay videos (`mc_play`)

`mc_world` tells a story *about* Minecraft: Steve walks, looks and waves while the narrator talks.
`mc_play` shows the game **being played**. The player chops a tree, lays a floor, mines down to diamonds,
and every step follows the game's own rules. In first person it looks like the game's screen; in third
person you see Steve doing the work.

## What you see

- **First person** (`camera: "first_person"`): the player's eyes, with view bob while walking. On screen:
  - the right arm, and the item in the hand; it swings at every hit and every placed block
  - the crosshair, the hotbar with the selected slot, 10 hearts, 10 food, the XP bar
  - all drawn with the game's own sprites, at the game's own GUI layout
  - on a 9:16 short the hotbar sits under the captions, above the platform's buttons
- **Third person** (any other camera): Steve does the same work. In building shots the camera shows the whole
  house; it never goes inside a block, and in low shots it keeps out of anyone it is not filming.
- **Blocks:**
  - A block appears when it is placed and goes when it is broken.
  - While it is being broken, the crack runs through the game's 10 destroy stages.
  - The broken block's item hops out, waits a moment, then flies to the player and lands in the hotbar.
- **Sound:** a dig hit every 0.25 s while breaking, a break when the block goes, a place, a pickup plop and
  footsteps. All of them are synthesized by `python/sound.py`; none comes from the game.

## The rules it keeps

`blender/templates/mc_play_logic.py` plans everything before anything is drawn. `test_mc_play_logic.py`
checks every rule on both sites, frame by frame:

| Rule | How |
|---|---|
| Reach | Every block placed or broken is within 4.5 blocks of the eyes (the game's survival reach). |
| Support | A block goes against a block that is already there, never into the air or into another block. A wall torch needs a wall. |
| No clipping | The player is never inside a block (checked every frame, at 4 corners and 3 heights). |
| Break times | They come from the game, by block and tool: an oak log by hand is 3 s, deepslate with an iron pickaxe is slower than stone. Breaks may be sped up to fit a shot, but never below 0.25 s, so the crack is always seen. |
| Right tool | Diamonds need an iron pickaxe; iron needs at least stone. A break with the wrong tool is recorded as a problem. |
| Drops | What each block gives: stone gives cobblestone, coal ore gives coal, iron ore raw iron, diamond ore a diamond. |
| Walking | 4.3 blocks/s, sprinting 5.6 over longer distances, routed round the house's walls, never through them. |
| Mobs | A zombie comes out only at sunset or night (the idea format rejects daylight zombies). |
| Never frozen | When a part finishes before its shot ends, the player looks round slowly instead of standing still (the QC frozen-picture check fails a still view of 0.5 s or more). |
| Light | Underground is lit at about the game’s default brightness, plus the torches and the lava; no light the game doesn’t have. |

If a part can't be done in its shot, the scene stage stops with `bad_input`, for example
`stairs needs 1.9 s more than its shot has: give that beat more words`. A video is never made by cheating
the rules.

## Sites and parts

An idea picks a `site`. Each shot can have a `part`; parts come in the site's order, each once (the idea
format checks this).

- **house** (survival, day two): `tree` (punch 4 logs), `table` (crafting table), `foundation` (5×5 cobblestone,
  a gap for the door), `walls` (log corners, planks between, 2 high), `windows` (3 glass), `roof` (25 planks,
  from inside, edge first), `torches` (2, by the door), `door` (oak, placed from inside).
  - A shot with no part shows the player waiting: through the window, or the house from outside.
- **mine:** `entrance` (dig into the hill), `stairs` (a staircase down, one step at a time), `coal`, `torch` (a
  wall torch on the stairs), `iron`, `deep` (a cut to deepslate level with an iron pickaxe; the hotbar changes),
  `lava` (one block too many, walled off with cobblestone within 1.5 s), `diamonds` (3, with the iron pickaxe).

Honesty: the narration says what the cuts skip. "Yesterday I mined stone and cooked some sand into glass"
covers the house's stone and glass, and "A few trips to the furnace later" covers the iron pickaxe.
Crafting happens off screen; the hotbar shows its result.

## The two example shorts

- `scripts/ideas/one-day-house.json`: *One day, one house*. 10 beats, 160 words, about 56 s.
- `scripts/ideas/down-to-diamonds.json`: *Down to diamonds*. 8 beats, 126 words.

Both use `short_60`. Run one with:

```
node scripts/video-job.mjs --idea scripts/ideas/one-day-house.json --format short_60 --profile test
```

## Textures

`python/extract_mc_assets.py` now also copies:
- the HUD sprites (hotbar, selection, crosshair, hearts, food, XP bar)
- the 10 destroy stages
- lava, ores, deepslate and cobbled deepslate, the door, ladder and trapdoor
- the tool and item pictures

They come from your own game jar into `assets/mc/`, which is git-ignored. Run it again after updating.

## Thumbnails

A thumbnail has one job: make someone stop scrolling. Beera builds it in three steps (`blender/stages/hero.py`, then `remotion/src/Poster.jsx`, then checks in the thumbnail stage).

**1. Pick the moment and try four camera angles.** The moment is the idea's `thumb_beat` (for the house, the zombie at the window at night). `Story.hero(kind, k)` in `mc_play_logic.py` gives four angles for it:

| Angle | House with a zombie | Why it works |
| --- | --- | --- |
| 0 | close, in front of the zombie | its face fills the frame |
| 1 | from inside the house, through the glass | the zombie looks in at you: the whole story in one picture |
| 2 | over the zombie's shoulder | its shape against the lit window |
| 3 | low and wide | the zombie looks big next to the house |

Deep in the mine the tunnel is one block wide, and the player's body hides the diamonds from behind, so the mine angles are: the player's own eyes (pickaxe, hand and diamonds), the same a little higher and wider, over the shoulder from the tunnel roof, and further back down the tunnel. Its light stays gentle and inside the tunnel, since the pale rock close by would blow out.

If a block is in the way, the next clear angle is used. A camera inside the player's body hides the player.

**2. Score every angle and keep the best.** Each angle is rendered small (480 px, 8 samples) and scored:
- the subject is in the picture and clear of where the words go (counts most)
- nothing hides it (glass counts as see-through)
- a face looks at the camera (people click on faces)
- the subject is big enough
- contrast, colour, and brightness near 42%

A picture darker than 30% gets a fill light up and to the left of the camera, like a photographer's key light, and up to 1.6 stops more exposure. At night the house's torches light the room, so a warm light inside the house and one spilling from the window make the window glow: honest, since the torches really are there. The best angle is then rendered full size, 1920×1080 for the thumbnail (it supersamples well) and 1080×1920 for the cover. The small tries are left next to it as `try_wide_0.jpg` and so on.

**3. Design, words and grade.** `Poster.jsx` has six designs, so the channel page doesn't look the same all the way down:

| Design | Looks like |
| --- | --- |
| `classic` | white words on the left, the last line in colour, a slight tilt, a dark side behind them |
| `sticker` | each line on its own tilted card, top left |
| `giant` | one huge last word that stops before the subject, the rest small above it |
| `ring` | a ring around the subject (the zombie, the diamonds) and an arrow from the words to it |
| `frame` | a coloured border, and the words on a dark strip along the bottom |
| `split` | before and after: the same camera just before the first block goes down, and at the hero moment; BEFORE and AFTER on the halves, an arrow across the seam, no other words |

Each comes in one of five colours: yellow, red, diamond blue, lime or orange. The thumbnail stage picks a design that none of the last few finished videos of the game used, and a colour that the last two didn't. The choice is repeatable for a job and is saved as `thumb_design.json`. The ring is used only when the picture knows where the subject is. The split is used whenever the story has a clean before (the house; not underground, where the camera would sit inside the rock), unless one of the last two videos used it: it is the look the most-viewed Minecraft thumbnails use most (see below). Both halves are real moments of the video. To choose one yourself, set the job option `thumb_design`. Every design adds a little contrast and colour, and a soft vignette so the eye goes to the middle.

**Checks.** The thumbnail stage measures the final `thumbnail.jpg` with ffmpeg's `signalstats` and writes `thumb_checks.json`:

| Check | Limit | If it fails |
| --- | --- | --- |
| Size | at least 1280×720 | the stage fails (YouTube's rule) |
| File size | at most 2 MB | the stage fails (YouTube's rule) |
| Brightness | 22% to 80% | warning on the Approve screen |
| Contrast (darkest to brightest tenth) | at least 45% | warning |
| Colour | at least 12% | warning |
| Subject in the picture and not hidden | 100% | warning |
| Words | at most 4 | warning (the split design carries none besides its labels) |

The smoke profile makes small pictures on purpose, so it skips the size check. The stage output also records each angle's score, light and exposure.

For comparison, the first house thumbnail (one fixed angle, the player's hand and crosshair in it) measured 12% brightness, 18% contrast and 5% colour. All three would now warn. The new one measures 37%, 72% and 20%.

### What the most-viewed Minecraft thumbnails do

Looked at on 2026-12-22: YouTube, search "minecraft", the 16 most-viewed gameplay videos (music videos, livestreams and trailers left out; from 4 million to 112 million views). Beera's designs follow from it. Nothing was copied or downloaded: these are the patterns, not anyone's pictures.

| What they do | How many of 16 | In Beera |
| --- | --- | --- |
| A split picture: before and after, day 1 and day 100, poor and rich, 2013 and 2026 | 6 | the `split` design |
| 0 to 3 words, often only a number or a label (DAY 31, POOR / RICH, #1) | 13 | the words check: at most 4 |
| One big subject, 40 to 60% of the picture | 14 | the angle score (size counts) |
| A bright red arrow at the odd detail | 2 | the `ring` design |
| Daylight colours, even for horror | 15 | the brightness and colour checks, the grade |
| Many of a thing for scale (armies, crowds) | 3 | not yet: needs a story with many mobs |

Faces of real people are on 6 of the 16; Beera has no presenter, so the Minecraft faces (the zombie at the window) take their place.

