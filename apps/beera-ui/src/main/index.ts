// The Beera window and tray. Closing the window hides it; the core keeps running either way.
import { app, BrowserWindow, Menu, Tray, ipcMain, nativeImage, session, shell } from "electron";
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { alive, call, readConnection, startCore, stopCore, HOME } from "./core-link";

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let lastStatus = "Starting...";

// Beera's icon: her orb (pink to violet, a soft highlight, a glow), drawn here so there is no image file to
// ship (BGRA pixels). The same orb as the app's: radial-gradient(at 34% 28%, #ffe3f0, #ff6fb0, #ff4d9d, #a13bff, #2a0a3a).
const STOPS: [number, [number, number, number]][] = [[0, [255, 227, 240]], [0.22, [255, 111, 176]], [0.4, [255, 77, 157]], [0.74, [161, 59, 255]], [1, [42, 10, 58]]];
function gradient(u: number): [number, number, number] {
  for (let i = 1; i < STOPS.length; i++) {
    const [p1, c1] = STOPS[i]!, [p0, c0] = STOPS[i - 1]!;
    if (u <= p1) { const k = (u - p0) / (p1 - p0); return [0, 1, 2].map((j) => c0[j]! + (c1[j]! - c0[j]!) * k) as [number, number, number]; }
  }
  return STOPS[STOPS.length - 1]![1];
}
type Look = "ok" | "busy" | "off";
function orb(size: number, look: Look = "ok") {
  const buf = Buffer.alloc(size * size * 4);
  const c = (size - 1) / 2, r = size * 0.4, hx = c - r * 0.32 * 1.6, hy = c - r * 0.44 * 1.6;   // highlight at 34% 28%
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - c, y - c);
      let col: [number, number, number] = [0, 0, 0], alpha = 0;
      if (d <= r + 1) {
        const u = Math.min(1, Math.hypot(x - hx, y - hy) / (r * 1.75));
        col = gradient(u);
        alpha = Math.max(0, Math.min(1, r + 0.5 - d));
      }
      // the glow round the orb (pink), or a bright ring when Beera is busy
      const glow = d > r ? Math.max(0, 1 - (d - r) / (size * 0.1)) ** 2 * (look === "busy" ? 0.95 : 0.55) : 0;
      const ring = look === "busy" && Math.abs(d - (r + size * 0.06)) < size * 0.025 ? 1 : 0;
      if (glow > 0 || ring > 0) {
        const g = Math.max(glow, ring);
        const gc: [number, number, number] = ring ? [255, 209, 232] : [255, 77, 157];
        const a = alpha + g * (1 - alpha);
        col = [0, 1, 2].map((j) => (col[j]! * alpha + gc[j]! * g * (1 - alpha)) / Math.max(a, 1e-6)) as [number, number, number];
        alpha = a;
      }
      if (look === "off") { const grey = 0.3 * col[0] + 0.59 * col[1] + 0.11 * col[2]; col = [grey * 0.75, grey * 0.75, grey * 0.8]; }
      const i = (y * size + x) * 4;
      buf[i] = Math.round(col[2]); buf[i + 1] = Math.round(col[1]); buf[i + 2] = Math.round(col[0]); buf[i + 3] = Math.round(alpha * 255);
    }
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}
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

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", show);
  app.whenReady().then(async () => {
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
