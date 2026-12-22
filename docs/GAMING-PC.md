# Running Beera on the gaming PC

The gaming PC (Ryzen 5 7500F, 16 GB DDR5, **RX 6800 XT 16 GB**) does three jobs the work PC can't:
- **final** renders: Cycles on the GPU at 1080×1920
- the **language model** (Ollama), so ideas, shot lists, titles and the weekly direction write themselves
- the nightly **daily plan**

Everything here is free. The only downloads are the tools below, from their official sites.

## 1. Install the tools

| Tool | Version | Where | Check |
|---|---|---|---|
| Git | any recent | git-scm.com | `git --version` |
| Node.js | 26 (runs `.ts` itself) | nodejs.org | `node --version` |
| Python | 3.12 | python.org (tick *Add to PATH*) | `py -3.12 --version` |
| Blender | 5.3 | blender.org | Beera finds it in `C:\Program Files\Blender Foundation` |
| ffmpeg | any recent full build | gyan.dev or ffmpeg.org | `ffmpeg -version` |
| AMD driver | latest Adrenalin | amd.com | needed for Cycles HIP and Ollama |
| Minecraft Java | the version you play | your own launcher | Beera copies textures from its jar |
| Ollama | latest | ollama.com | `ollama --version` |

## 2. Get Beera

The newest code is on the `gameplay` branch (it has every phase). Until it is merged into a `main` branch
that GitHub shows by default, clone that branch:

```powershell
git clone -b gameplay https://github.com/Raza-Anees/beera.git
```

```powershell
cd beera
```

```powershell
npm install
```

```powershell
npm run build
```

Set your Git name for this repo only:

```powershell
git config --local user.name "Raza Anees"
```

```powershell
git config --local user.email "razaanees567@gmail.com"
```

## 3. The Python venv (voice, timing, sound, checks)

Beera looks for `python\.venv` first.

```powershell
py -3.12 -m venv python\.venv
```

```powershell
python\.venv\Scripts\python.exe -m pip install torch==2.8.0 --index-url https://download.pytorch.org/whl/cpu
```

```powershell
python\.venv\Scripts\python.exe -m pip install -r python\requirements.txt
```

The first voice job downloads the Kokoro voice and the faster-whisper `small.en` model once. Keep torch
at 2.8.0: kokoro 0.9.4 breaks on newer versions.

## 4. The game's textures

Start Minecraft Java once, so the version jar exists, then:

```powershell
python\.venv\Scripts\python.exe -I python\extract_mc_assets.py
```

It copies about 90 textures into `assets\mc\`. They belong to Mojang: the folder is git-ignored, and must
never be committed or shared. Run it again after a Minecraft update.

## 5. Ollama and the model

```powershell
ollama pull qwen2.5:14b
```

```powershell
ollama pull nomic-embed-text
```

In Beera, open **Settings → Models**:
- set *Writes ideas and scripts* to `qwen2.5:14b`
- keep the provider on **Ollama** and the monthly budget at **0**, so nothing is paid

If 14b is slow while Blender renders, use `qwen2.5:7b`. Only one GPU job runs at a time, so a render and
the model take turns on the card.

## 5b. Install the Beera app (Start menu and desktop icon)

After step 2 (the folder and `npm install`), make the installer and run it:

```powershell
node scripts/package-app.mjs
```

It writes `apps/beera-ui/release/Beera-Setup-0.1.0.exe` (about 120 MB). Run it, choose where to install, and Beera starts. The first time, it asks for your Beera folder: pick the folder from step 2 (the one with `apps`, `games` and `blender` in it). It remembers it; to change it, right-click the tray icon, then **Change Beera folder...**.

- The app is the window and the tray. The core, the games and the tools stay in the Beera folder, so after a `git pull` the app uses the new core at its next start. Rebuild the installer only when the window itself changed.
- The installer isn't code-signed, so Windows SmartScreen shows "Windows protected your PC" the first time: **More info**, then **Run anyway**.
- Uninstall it from Windows Settings > Apps. That leaves the Beera folder and its videos alone.

## 6. Moving your data from the work PC (optional)

Do this only if you want to keep the work PC's ideas, approvals, numbers and learnings.

1. On the work PC, quit Beera from the tray, so the database is closed.
2. Copy `beera\data\` (the database and its backups) into the gaming PC's `beera\data\`.
3. `games\<slug>\learnings.md` is in Git, and **Your notes** in it come along with the clone.
4. Don't copy `work\` (renders, which are big) or `assets\` (extract the textures again instead).

## 7. First run, step by step

1. Start the app:

   ```powershell
   npm start
   ```

2. **Settings:**
   - *Blender graphics backend*: keep `opengl` at first. Try `vulkan` later with a smoke job.
   - *GPU jobs at once*: 1.
3. **Smoke check** (a few minutes): on **Videos**, pick *Quality → Smoke check* and make the example idea. All 13 checks must pass.
4. **Test quality**, one 60-second short:

   ```powershell
   node scripts/video-job.mjs --idea scripts/ideas/one-day-house.json --format short_60 --profile test
   ```

5. **Final quality**, the same idea with `--profile final`. Cycles picks the GPU by itself (HIP on the 6800 XT).
   - Note the render time; it is also logged in `data\render-times.jsonl`.
   - If one long and two shorts a day don't fit in the night window, use EEVEE at full size as *final* for Minecraft (docs/DECISIONS.md). Blocky scenes look almost the same.
6. **Ideas:** on the **Ideas** screen, write a batch. With the new prompts about a third are gameplay ideas. Approve the ones you like.
7. **Plan** (when you're happy): turn on *auto* on the **Plan** screen.
   - The plan is written each morning.
   - Planned jobs render in the night window (01:00–09:00); **Render now** starts one early.

## 8. What runs on its own, and when

| When | What | Setting |
|---|---|---|
| every 10 min | the daily jobs below check if they are due | — |
| once a day | database backup (keeps the last N) | Plan screen |
| once a day | clean-up of old renders, keeping `final/` (off by default) | Plan screen → Disk |
| plan time | the daily plan: approved ideas become night jobs, and more ideas are asked for when few are left | Plan → auto |
| 01:00–09:00 | planned GPU work | Plan screen |
| 09:00 daily | **daily note** on yesterday, with fixes to paste to Claude | Settings → Improving Beera |
| Monday 09:00 | **weekly review** with ranked proposals | Settings → Improving Beera |

## 9. The important prompts

They are plain Markdown in `prompts\`. Each has a `version`, and every model answer records which one was used.

| File | What it writes | Notes |
|---|---|---|
| `ideation.md` (v3) | a batch of ideas | knows story and gameplay, and reads `learnings.md` |
| `script.md` (v3) | the shot list for an approved idea | gets rules for the idea's kind; the answer is checked and sent back until it fits |
| `metadata.md` | titles, descriptions, tags | honest-footage rules and used titles |
| `weekly.md` | next week's direction in the weekly review | only from the numbers given |

To change how Beera writes, edit a prompt and raise its `version`, so old and new results can be compared.

## 10. Rules that stay the same on this PC

- Nothing is posted without you. Auto-publish is a per-game switch that stays off.
- No paid API and no paid assets unless you turn them on. The model budget is 0.
- Never commit tokens, keys, renders, `assets\` or `data\`. Tokens go in the OS keychain.
- Beera never merges her own changes. A coding agent (`claude -p` in *Settings → Improving Beera*) runs only if you set it, and it may cost money.
- Every asset needs a recorded licence, or the video can't be packaged.

## 11. If something goes wrong

| Problem | What to do |
|---|---|
| "Beera core is already running" | Quit the other Beera from the tray, or the old core process. |
| The render uses the CPU, not the GPU | Update the AMD driver. In Blender, check *Preferences → System → Cycles → HIP* shows the 6800 XT. |
| The Ideas screen says the model isn't ready | Start Ollama, run `ollama list`, and check the model name in Settings → Models. |
| `bad_input … needs more words` from a gameplay scene | That beat is too short for its part; give it more words, or use `short_60`. |
| A quality check failed and the job gave up | The job page shows which check and the stage that made it; the daily note will list it with a fix. |
