// Finds the core through data/core.json, and starts it as its own process if it isn't running.
// The core is never a child of the window: closing the window leaves it running.
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync } from "node:fs";
import path from "node:path";

export type Connection = { port: number; token: string; pid: number; started_at: string };

// the repo (where the core's code is) and the Beera folder (data, work, games) are the same
// unless BEERA_HOME points somewhere else, e.g. a test folder. Run from the repo, the window finds it next to
// itself; installed, it uses the folder you chose on first start (see useFolder and main/index.ts).
export const DEV_REPO = path.resolve(__dirname, "..", "..", "..", "..");
let REPO = DEV_REPO;
export let HOME = process.env.BEERA_HOME || REPO;
let CONN = path.join(HOME, "data", "core.json");
let CORE_MAIN = path.join(REPO, "apps", "beera-core", "src", "main.ts");

/** A Beera folder holds the core's code. */
export const isBeeraFolder = (dir: string) => !!dir && existsSync(path.join(dir, "apps", "beera-core", "src", "main.ts"));

/** Point the window at a Beera folder (the installed app keeps it in its own settings). */
export function useFolder(dir: string) {
  REPO = dir;
  HOME = process.env.BEERA_HOME || dir;
  CONN = path.join(HOME, "data", "core.json");
  CORE_MAIN = path.join(REPO, "apps", "beera-core", "src", "main.ts");
}

export function readConnection(): Connection | null {
  try {
    return JSON.parse(readFileSync(CONN, "utf8")) as Connection;
  } catch {
    return null;
  }
}

export async function call<T = unknown>(c: Connection, method: string, url: string, body?: unknown): Promise<T> {
  const r = await fetch(`http://127.0.0.1:${c.port}${url}`, {
    method,
    headers: { authorization: `Bearer ${c.token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(3000),
  });
  if (!r.ok) throw new Error(`core answered ${r.status}`);
  return (await r.json()) as T;
}

export async function alive(): Promise<Connection | null> {
  const c = readConnection();
  if (!c) return null;
  try {
    await call(c, "GET", "/api/status");
    return c;
  } catch {
    return null;
  }
}

// Electron's own binary can't load the core's native SQLite module, so the core runs on real Node
function findNode(): string {
  if (process.env.BEERA_NODE) return process.env.BEERA_NODE;
  try {
    const cmd = process.platform === "win32" ? "where.exe" : "which";
    const first = execFileSync(cmd, ["node"], { encoding: "utf8", windowsHide: true }).split(/\r?\n/)[0]?.trim();
    if (first) return first;
  } catch { /* fall through */ }
  return "node";
}

export async function startCore(): Promise<Connection> {
  const running = await alive();
  if (running) return running;
  if (!existsSync(CORE_MAIN)) throw new Error(`Can't find the core at ${CORE_MAIN}`);
  const logs = path.join(HOME, "data", "logs");
  mkdirSync(logs, { recursive: true });
  const out = openSync(path.join(logs, "core.log"), "a");
  const before = readConnection()?.started_at;
  const child = spawn(findNode(), [CORE_MAIN], {
    cwd: HOME, detached: true, windowsHide: true, stdio: ["ignore", out, out],
    env: { ...process.env, BEERA_HOME: HOME, ELECTRON_RUN_AS_NODE: undefined },
  });
  child.unref();
  for (let i = 0; i < 150; i++) {
    await new Promise((r) => setTimeout(r, 100));
    const c = readConnection();
    if (c && c.started_at !== before && (await alive())) return c;
    if (child.exitCode !== null) break;
  }
  throw new Error(`The core did not start. See ${path.join(logs, "core.log")}`);
}

export async function stopCore() {
  const c = await alive();
  if (c) await call(c, "POST", "/api/shutdown").catch(() => undefined);
}
