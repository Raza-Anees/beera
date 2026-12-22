// The Beera window and tray. Closing the window hides it; the core keeps running either way.
import { app, BrowserWindow, Menu, Tray, dialog, ipcMain, nativeImage, session, shell } from "electron";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { orbPixels, type Look } from "./orb";
import { alive, call, readConnection, startCore, stopCore, useFolder, isBeeraFolder, DEV_REPO, HOME } from "./core-link";

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let lastStatus = "Starting...";

const orb = (size: number, look: Look = "ok") => nativeImage.createFromBitmap(orbPixels(size, look), { width: size, height: size });
const trayIcon = (look: Look) => orb(64, look).resize({ width: 16, height: 16, quality: "best" });
const ICONS = { ok: trayIcon("ok"), busy: trayIcon("busy"), off: trayIcon("off") };
const APP_ICON = orb(256);

function show() {
  if (!win) createWindow();
  win!.show();
  win!.focus();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 840, minWidth: 400, minHeight: 560, show: false, title: "Beera", icon: APP_ICON,
    backgroundColor: "#0b0610", autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, "../preload/index.js"), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.on("ready-to-show", () => { if (!process.env.BEERA_CAPTURE) win?.show(); });
  win.on("close", (e) => {
    if (!quitting) { e.preventDefault(); win?.hide(); }
  });
  win.on("closed", () => { win = null; });
  // links open in the normal browser, never inside the app
  win.webContents.setWindowOpenHandler(({ url }) => { void shell.openExternal(url); return { action: "deny" }; });
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(path.join(__dirname, "../renderer/index.html"));
}

function trayMenu() {
  return Menu.buildFromTemplate([
    { label: "Open Beera", click: show },
    { label: lastStatus, enabled: false },
    { type: "separator" },
    { label: "Start core", click: () => void startCore().then(refresh).catch((e) => { lastStatus = String(e.message); refresh(); }) },
    { label: "Stop core (pauses all jobs)", click: () => void stopCore().then(() => setTimeout(refresh, 800)) },
    { label: "Open data folder", click: () => void shell.openPath(path.join(HOME, "data")) },
    { label: "Change Beera folder...", click: () => void (async () => {
      const before = HOME;
      if (!(await chooseFolder(true)) || HOME === before) return;
      await dialog.showMessageBox({ type: "info", title: "Beera", message: "Beera folder changed.", detail: `Now using ${HOME}. Restart Beera to start the core there.` });
    })() },
    { type: "separator" },
    { label: "Close window (core keeps running)", click: () => { quitting = true; app.quit(); } },
  ]);
}

type Status = { jobs: { running: number; queued: number; failed: number }; pools: { pool: string; busy: number; size: number }[] };

async function refresh() {
  const c = await alive();
  let icon = ICONS.off;
  if (!c) {
    lastStatus = "Core: not running";
  } else {
    try {
      const s = await call<Status>(c, "GET", "/api/status");
      const gpu = s.pools.find((p) => p.pool === "gpu");
      lastStatus = `Running ${s.jobs.running}, queued ${s.jobs.queued}${s.jobs.failed ? `, failed ${s.jobs.failed}` : ""} · GPU ${gpu?.busy ?? 0}/${gpu?.size ?? 1}`;
      icon = s.jobs.running > 0 ? ICONS.busy : ICONS.ok;
    } catch {
      lastStatus = "Core: not answering";
    }
  }
  if (tray) {
    tray.setImage(icon);
    tray.setToolTip(`Beera\n${lastStatus}`);
    tray.setContextMenu(trayMenu());
  }
}

// for checking the screens without a person: BEERA_CAPTURE=<folder> saves each screen as a PNG and exits
async function capture(dir: string) {
  mkdirSync(dir, { recursive: true });
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  await wait(2500);
  for (const view of (process.env.BEERA_CAPTURE_VIEWS ?? "jobs,games,settings").split(",")) {
    await win!.webContents.executeJavaScript(`location.hash = ${JSON.stringify(view)}`);
    await wait(Number(process.env.BEERA_CAPTURE_WAIT ?? 1800));
    // BEERA_CAPTURE_CLICK=<button text> clicks that button first (to capture a state such as Gameplay)
    if (process.env.BEERA_CAPTURE_CLICK) {
      for (let k = 0; k < 20; k++) {   // the form may still be loading: try for a few seconds
        const hit = await win!.webContents.executeJavaScript(`(() => { const b = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === ${JSON.stringify(process.env.BEERA_CAPTURE_CLICK)}); b?.click(); return !!b; })()`);
        if (hit) break;
        await wait(300);
      }
      await wait(1200);
    }
    const img = await win!.webContents.capturePage();
    writeFileSync(path.join(dir, `${view.replace(/[^\w-]+/g, "_")}.png`), img.toPNG());
    // BEERA_CAPTURE_SCROLL=1 also saves the bottom of the screen (the job list under the form); 0.5 saves the middle
    if (process.env.BEERA_CAPTURE_SCROLL) {
      const f = Math.min(1, Math.max(0, Number(process.env.BEERA_CAPTURE_SCROLL) || 1));
      await win!.webContents.executeJavaScript(`document.querySelectorAll("*").forEach((e) => { if (e.scrollHeight > e.clientHeight + 50) e.scrollTop = (e.scrollHeight - e.clientHeight) * ${f}; })`);
      win!.webContents.invalidate(); // a hidden window may not repaint on its own after a scroll
      await wait(1500);
      const low = await win!.webContents.capturePage();
      writeFileSync(path.join(dir, `${view.replace(/[^\w-]+/g, "_")}-bottom.png`), low.toPNG());
    }
  }
  quitting = true;
  app.quit();
}

// ---------------------------------------------------------------- which Beera folder
// The installed app is only the window and tray: the core, the games and the tools stay in your Beera folder
// (the GitHub checkout). Its path is kept in the app's own settings, never in the folder itself.
const folderFile = () => path.join(app.getPath("userData"), "beera-folder.json");
function savedFolder(): string {
  try { return String(JSON.parse(readFileSync(folderFile(), "utf8")).folder ?? ""); } catch { return ""; }
}
async function askFolder(why: string): Promise<string | null> {
  for (;;) {
    const r = await dialog.showOpenDialog({ title: "Where is your Beera folder?", message: why, properties: ["openDirectory"] });
    if (r.canceled || !r.filePaths[0]) return null;
    if (isBeeraFolder(r.filePaths[0])) return r.filePaths[0];
    await dialog.showMessageBox({ type: "warning", title: "Beera", message: "That isn't a Beera folder.",
      detail: "Pick the folder you cloned from GitHub: the one with apps, games, blender and docs in it." });
  }
}
async function chooseFolder(force = false): Promise<boolean> {
  const found = [process.env.BEERA_REPO ?? "", force ? "" : savedFolder(), DEV_REPO].find(isBeeraFolder);
  let dir = force ? null : found ?? null;
  if (!dir) {
    if (!force) await dialog.showMessageBox({ type: "info", title: "Beera", message: "Hi, I'm Beera. Where is my folder?",
      detail: "Pick your Beera folder: the one you cloned from github.com/Raza-Anees/beera (with apps, games and blender in it). I remember it, and you can change it from the tray menu." });
    dir = await askFolder("Pick your Beera folder");
    if (!dir) return force;
  }
  useFolder(dir);
  mkdirSync(path.dirname(folderFile()), { recursive: true });
  writeFileSync(folderFile(), JSON.stringify({ folder: dir }, null, 2));
  return true;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", show);
  app.whenReady().then(async () => {
    app.setAppUserModelId("app.beera.desktop");   // the taskbar shows Beera's icon, not Electron's
    if (!(await chooseFolder())) { quitting = true; app.quit(); return; }
    if (!process.env.ELECTRON_RENDERER_URL) {
      // the page may only talk to the local core
      session.defaultSession.webRequest.onHeadersReceived((d, cb) => cb({
        responseHeaders: {
          ...d.responseHeaders,
          "Content-Security-Policy": ["default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: file: http://127.0.0.1:*; media-src http://127.0.0.1:*; connect-src http://127.0.0.1:* ws://127.0.0.1:*"],
        },
      }));
    }
    ipcMain.handle("beera:connection", async () => readConnection());
    ipcMain.handle("beera:start-core", async () => { const c = await startCore(); void refresh(); return c; });
    ipcMain.handle("beera:stop-core", async () => { await stopCore(); setTimeout(refresh, 800); return true; });
    ipcMain.handle("beera:open-path", async (_e, p: string) => shell.openPath(p));

    tray = new Tray(ICONS.off);
    tray.on("click", show);
    await refresh();
    try { await startCore(); } catch (e) { lastStatus = String((e as Error).message); }
    await refresh();
    setInterval(refresh, 3000);
    createWindow();
    if (process.env.BEERA_CAPTURE) void capture(process.env.BEERA_CAPTURE);
  });
  // keep running in the tray when the window is closed
  app.on("window-all-closed", () => { if (quitting) app.quit(); });
  app.on("before-quit", () => { quitting = true; });
}
