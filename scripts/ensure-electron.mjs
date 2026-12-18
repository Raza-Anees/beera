// npm 12 does not run packages' own install steps, and Electron downloads its program in one.
// Runs after `npm install` (root "postinstall") and fetches Electron from its official release if missing.
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.join(root, "node_modules", "electron");
const exe = path.join(dir, "dist", process.platform === "win32" ? "electron.exe" : process.platform === "darwin" ? "Electron.app" : "electron");
if (!existsSync(dir)) process.exit(0);
if (existsSync(exe)) process.exit(0);
console.log("Fetching the Electron program (one time)...");
const r = spawnSync(process.execPath, ["install.js"], { cwd: dir, stdio: "inherit" });
process.exit(r.status ?? 1);
