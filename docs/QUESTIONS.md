# Questions before Phase 1

The repo couldn't answer these. The first five block Phase 1 and 2. The rest are needed by Phase 4–5.

## Blocking

1. **Where are your six tools?** `bshort`, `vivid_look`, `dress`, `render_queue`, `fin.sh`, `thumb-pro` are not on this PC. Are they on the gaming PC, or in a Git repo I can clone? (EXISTING_TOOLS.md §1 can't be finished without them.)
2. **Which games go first, and are they games you developed, or games you play?** The spec reads like your own titles (store links, game bible). Is Minecraft one of the channels?
3. **Gaming PC: what OS does it run, and should `beera-core` run there as a Windows service?** (Proposal in ARCHITECTURE.md §1.)
4. **GPU hours:** how many hours a day can the 6800 XT render? Can you run the 60-frame test in RENDER_TIME.md on it and send me the last line?
5. **Is `beera` in `Desktop\Work\automation\beera` the right place for the repo?** Should it get a GitHub (or other) remote?

## Spec section 14

6. For each game: its YouTube channel, Facebook Page and Instagram account.
7. Is any game aimed at children (made-for-kids)?
8. Videos per day or week per channel, per format (30 s, 60 s, long).
9. Do you have real gameplay recordings for each game?
10. Where does your music come from today, and under what licence? (Today's videos use music made in code.)
11. Is your Google Cloud project verified for YouTube uploads? Do you have a Meta developer app?
12. Monthly budget for the Claude API (it costs money; the build asks before turning it on).
13. Which languages each channel posts in.

## Decisions I'm proposing (say no if you disagree)

- **Voice before scene build** (ARCHITECTURE.md §4), so animation is timed to the words.
- **Windows-first**, with bash tools run through Git Bash.
- **Move the captions** out of the bottom 25% / right 15% UI zone in all compositions.
- **EEVEE as "final"** for blocky games if the 6800 XT test shows Cycles is too slow.
