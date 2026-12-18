# Risks (Phase 0)

Ranked by how likely they are to stop the project. Platform facts marked *(verify)* are to be checked against the official docs in Phase 5, as the spec requires. They are not facts I have checked yet.

## 1. Content and policy

| Risk | Why it matters | Mitigation |
|---|---|---|
| **"Mass-produced / repetitive content"** (YouTube monetisation and spam policies) | Automated channels posting look-alike videos can be demonetised or removed | The uniqueness gate (embeddings, recipe distance, hook rotation), new narration per video, daily caps, and human approval for the first weeks, all as the spec says |
| **Games you own vs games you play** | The spec reads like your own mobile games (store links, bible, "never show what the game doesn't have"). Minecraft is Mojang's game: videos are allowed under Mojang's usage guidelines, but the textures can't be shared, and the channel is fan content | One `ownership` field per game (`developer` / `licensed-copy`), with different licence rules. Mojang assets are never committed (already git-ignored in `mc-shorts`) |
| **Pirated games** | The `Games\geting over it` folder is a cracked copy from a piracy site | Excluded. Never used as a source |
| **Made for kids** | Minecraft-style animation can count as child-directed. Getting the flag wrong has legal consequences (COPPA) and switches off features (comments, personalised ads) | Per-game flag in `game.yaml`, set by you, never guessed; ideation is told the audience |
| **Synthetic media disclosure** | YouTube asks for disclosure of *realistic* altered or synthetic content *(verify)*. Stylised animation is usually outside it, but the AI voice may need it on some platforms | One rule table per platform in config, reviewed in Phase 5 |
| **Honest footage** | Showing things the game doesn't have is misleading | The game bible's "never show" list is passed to every Claude prompt and checked at approval |

## 2. Platform APIs

| Risk | Mitigation |
|---|---|
| **YouTube API audit:** uploads from an unverified Cloud project stay private *(verify)* | Start the audit early (Phase 5 drafts the answers). Until then, use the manual pack or Chrome-assisted fallback |
| **YouTube upload quota:** uploads cost many quota units a day *(verify the current cost)* | Read the quota at runtime and show what's left. The scheduler blocks posts that would go over |
| **Instagram publishing limit per 24 h** (`content_publishing_limit`) and no native scheduling *(verify)* | The core publishes at the scheduled time itself, so it has to be running then (a service on the gaming PC) |
| **Facebook Reels length and daily limits** *(verify)* | Read from the docs and enforce in `validate()` |
| **Meta App Review** may be needed even for your own accounts *(verify)* | `docs/META_SETUP.md` in Phase 5 |
| **Tokens expiring** (Google refresh tokens, long-lived Page tokens) | An "auth expired" error type with a re-connect button. Tokens are kept in Windows DPAPI via Electron `safeStorage` |

## 3. Throughput and machines

| Risk | Mitigation |
|---|---|
| **Only one GPU, and it is on the other PC.** The work PC manages about 21 × 60 s shorts a day at 720p (RENDER_TIME.md) | Measure the 6800 XT first. Plan finals overnight. EEVEE may be enough as "final" for some games |
| **Two PCs drift apart** (tool versions, paths, the torch pin) | Tool versions recorded in each job manifest. Auto-detected paths. A `doctor` check on startup |
| **The PC sleeps or reboots during a scheduled publish** | Run as a service, use Windows "keep awake" while jobs run, and catch up missed posts with your approval |
| **Disk:** one 60 s episode keeps about 300 MB of frames | Clean-up policy in Phase 8; frames can already be deleted once `scene.mp4` exists |

## 4. Licences

| Source | Licence | Risk |
|---|---|---|
| Poly Haven | CC0 | Low |
| BlenderKit | Per asset (royalty-free or CC-BY; some need attribution) *(verify each)* | The licence has to be stored per asset at download, or the video can't be packaged |
| Mixamo | Adobe terms: use in projects, no redistribution of the raw files *(verify)* | Raw files never committed |
| Kokoro voice | Apache-2.0 model *(verify the voice pack)* | Low |
| Music and SFX | Synthesized in code today | None. Any downloaded music needs its licence recorded |
| Minecraft textures | Mojang EULA and usage guidelines | Video use only; never committed or shared |

## 5. Cost and safety

| Risk | Mitigation |
|---|---|
| **Claude API cost** grows with batch ideation and weekly Opus reviews | Monthly cap in Settings (question Q9). Cost logged per call. Haiku for small tasks |
| **Claude Code changing the pipeline** | Worktree branch only, tests and smoke render, you merge. Never auto-merged, as the spec says |
| **Secrets in Git** | `.env.example` only. A pre-commit secret scan from Phase 1 |
| **Losing the database** | Daily copy of `data/beera.db` (SQLite backup API), keep 14 |
