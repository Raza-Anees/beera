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
