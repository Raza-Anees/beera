# Render-time reality check

## Measured on the work PC (Intel UHD 630, EEVEE, `test` profile: 720×1280, 6 samples)

| Video | Frames | Render | s/frame | Rest of pipeline* | Total |
|---|---|---|---|---|---|
| climb-short (60 s, simple robot scene) | 1800 | 34.5 min | 1.15 | ~6 min | ~41 min |
| dirt-block (60 s, Minecraft world, lights at night) | 1800 | 63.6 min | 2.12 | ~9 min | ~73 min |
| zombie-sunrise (60 s, larger world) | 1800 | 60.8 min | 2.03 | ~9 min | ~70 min |

\*Voice, word check, sound (~4 min), thumbnail stills (~4 min), Remotion edit (2.3–3.2 min), ffmpeg finish (~15 s).

Running more than one Blender process at once was measured and gave **no gain** (3 workers: 3.07 s/frame against 1.15 s/frame for one).

### What that allows per day on this PC (GPU busy 24 h, 2.1 s/frame)

| Format | Frames | Render | Videos per 24 h |
|---|---|---|---|
| `short_30` (30 s) | 900 | ~32 min | ~40 |
| `short_60` (60 s) | 1800 | ~64 min | ~21 |
| `long` (5 min, 720p-class) | 9000 | ~5.3 h | ~4 |

These are upper limits. Development and previews also use the GPU, and the quality is 720p upscaled, not a true 1080×1920 or 1920×1080.

## Gaming PC: not measured yet

There is no number for the RX 6800 XT. Cycles there uses HIP, and EEVEE uses its much faster GPU. I won't guess; it needs one short test. On the gaming PC, after copying `mc-shorts` and running `npm install`:

```powershell
node scripts/render_queue.mjs --episode dirt-block --profile final --start 1 --end 60
```

The last line prints seconds per frame at full 1080×1920 Cycles, 96 samples. Running the same command with `--profile test` gives the EEVEE number on the same card.

**A choice to make after measuring:** blocky Minecraft-style scenes look nearly the same in EEVEE as in Cycles. If Cycles is slow, EEVEE at full resolution on the 6800 XT may be the better "final" for that game, and Cycles can be kept for realistic scenes.

## For the scheduler

The estimator will use `frames × s/frame` from the last 10 jobs of the same game and profile. That is the number in the last line of every render-queue run, saved per job.
