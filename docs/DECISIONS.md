# Decisions

Your answers to the questions in QUESTIONS.md (given 2026-12-18), and the suggestions you asked me to make.
Change any of them here, or tell me in chat.

## Your answers

| # | Question | Answer | Where it is used |
|---|---|---|---|
| 1 | Which games go first | **Minecraft first.** Its YouTube, Facebook and Instagram accounts are not given yet. | `games/minecraft/game.yaml`. The accounts are needed in Phase 5 |
| 2 | Is any game for children | **No, not right now.** | `made_for_kids: false` in the profile, which goes to YouTube as `selfDeclaredMadeForKids: false` |
| 3 | How many videos | **1 long video (5–10 min) and 2 shorts** for Minecraft. You didn't say per day or per week; I read it as **per day**. Say if you meant per week | `schedule` in the profile; the `long` format is turned on |
| 6 | Real gameplay recordings | **Yes.** | Phase 4 adds a recordings folder per game, so clips can be mixed with the Blender scenes (spec §6) |
| 10 | Languages | **English.** | `languages: [en]` |

## My suggestions (you asked me to choose)

**4. GPU and render hours.**
- The gaming PC's RX 6800 XT has 16 GB of VRAM.
- Suggested window: **8 hours a night, 01:00–09:00 Pakistan time**, for final renders, plus any time the PC is idle and you're not playing.
- Keep **one GPU job at a time** (a second Blender on the same card is slower, not faster).
- The first job on that PC is the 60-frame test in RENDER_TIME.md, which gives the real seconds per frame.
- If Cycles is too slow for 1 long video and 2 shorts a day, use **EEVEE at full size as "final" for Minecraft**. Blocky scenes look almost the same in EEVEE.

**5. OS and service.**
- Windows 11 on both PCs.
- **Don't run `beera-core` as a Windows service.** Run it as your own background program, started when you log in (the tray app, or a Task Scheduler "at log on" task). The reasons:
  - Windows services run in a separate session (session 0). There they can't open your keychain, where the account tokens are stored with Electron safeStorage under your Windows user.
  - Blender GPU rendering is less reliable in session 0.
  - The Chrome-assisted upload mode needs your desktop.
- The core already keeps running in the tray when you close the window.

**9. Claude API or Ollama.**
- **No paid API is needed.** Ideas, scripts, titles and the weekly review can run on **Ollama**, which is free and runs on your own PC.
- Phase 4 builds a model provider with **Ollama as the default**. Claude stays switched off (budget 0) unless you turn it on.
- On the gaming PC, Ollama runs on the 6800 XT; that AMD card is supported on Windows. A model such as Qwen 2.5 14B or Llama 3.1 8B fits in 16 GB.
- On this work PC (no usable GPU), a small model runs on the processor, which is slow but fine for testing.
- Writing jobs and renders take turns on the GPU, so ideas are written in the daytime and renders run at night.
- Installing Ollama means downloading it from ollama.com. I'll ask before I do that.

## Decided later

- **Ollama goes on the gaming PC**, not this work PC (2026-12-18, "Later, on gaming PC"). The setup steps are in docs/PHASE4.md, *On the gaming PC*.

## Still open

- **7. Music.**
  - Today, Beera makes its own music and sound effects in code (licence: own work), so every video can be packaged.
  - To use real tracks, tell me where they come from, for example the YouTube Audio Library or Pixabay Music. Each track will be recorded with its source and licence.
- **8. Google Cloud and Meta.**
  - Is the Google Cloud project verified for YouTube uploads? Is there a Meta developer app?
  - Phase 5 (publishing) can't be tested without these. Until the project passes YouTube's audit, uploads stay private.
- **1. Accounts.** The Minecraft channel ID, Facebook Page ID and Instagram account ID, for Phase 5.
