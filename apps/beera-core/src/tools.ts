// Finds the outside tools and their versions. Order of places tried: the path set in Settings,
// an environment variable, the system PATH, then the usual install folders.
import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { TOOL_IDS, type Settings, type ToolId, type ToolInfo } from "@beera/shared";
import { REPO } from "./config.ts";

const WIN = process.platform === "win32";
const exe = (name: string) => (WIN ? `${name}.exe` : name);

type Candidate = { path: string; source: ToolInfo["source"] };
type Probe = {
  label: string;
  required: boolean;
  hint: string;
  env?: string;
  onPath?: string;
  search: (ctx: Ctx) => string[];
  version: (file: string) => Promise<string | null>;
};
type Ctx = { home: string; settings: Settings };

function run(file: string, args: string[], timeout = 20000): Promise<string> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout, windowsHide: true, maxBuffer: 1 << 20 }, (_err, stdout, stderr) =>
      resolve(`${stdout ?? ""}\n${stderr ?? ""}`));
  });
}

const firstMatch = (re: RegExp) => async (out: string) => out.match(re)?.[1] ?? null;
const versionOf = (args: string[], re: RegExp) => async (file: string) => firstMatch(re)(await run(file, args));

function subdirs(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(dir, d.name));
  } catch {
    return [];
  }
}

// "Blender 5.3" > "Blender 5.10" sorts wrong as text; compare the numbers
const byVersionDesc = (a: string, b: string) => {
  const n = (s: string) => (s.match(/\d+/g) ?? []).map(Number);
  const x = n(a), y = n(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0);
  return 0;
};

function onSystemPath(name: string): string[] {
  const dirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  const out: string[] = [];
  for (const d of dirs) {
    const f = path.join(d, WIN && !name.includes(".") ? `${name}.exe` : name);
    // System32\bash.exe is the WSL launcher, not Git Bash
    if (existsSync(f) && !(name === "bash" && /system32/i.test(d))) out.push(f);
  }
  return out;
}

const LOCAL = process.env.LOCALAPPDATA ?? "";
const PROGRAMS = process.env.ProgramFiles ?? "C:\\Program Files";
// Git for Windows installs either for everyone (Program Files) or for one user (AppData\Local\Programs)
const GIT_DIRS = [path.join(PROGRAMS, "Git"), path.join(LOCAL, "Programs", "Git")];
// the Beera folder and the repo are usually the same; look beside both
const roots = (ctx: Ctx) => [...new Set([ctx.home, REPO])];

function wingetFfmpeg(name: string): string[] {
  const root = path.join(LOCAL, "Microsoft", "WinGet", "Packages");
  const out: string[] = [];
  for (const pkg of subdirs(root).filter((d) => /ffmpeg/i.test(path.basename(d)))) {
    for (const build of subdirs(pkg)) out.push(path.join(build, "bin", exe(name)));
  }
  out.push(path.join(LOCAL, "Microsoft", "WinGet", "Links", exe(name)));
  return out.sort(byVersionDesc);
}

function venvPython(dir: string) {
  return WIN ? path.join(dir, "Scripts", "python.exe") : path.join(dir, "bin", "python");
}

// a Remotion project is any folder with @remotion/renderer installed
function remotionProjects(ctx: Ctx) {
  // Beera's own /remotion first (npm puts its packages in the repo's node_modules), then the older projects
  return [ctx.settings.remotion_project, REPO, ...roots(ctx).flatMap((r) => [path.join(r, "remotion"), path.join(r, "..", "mc-shorts"), path.join(r, "..", "climb-short")])]
    .filter(Boolean)
    .map((d) => path.join(d, "node_modules", "@remotion", "renderer", "package.json"));
}

export const PROBES: Record<ToolId, Probe> = {
  node: {
    label: "Node.js", required: true, hint: "Runs Beera itself.",
    search: () => [process.execPath],
    version: async () => process.versions.node,
  },
  blender: {
    label: "Blender", required: true, env: "BLENDER", onPath: "blender",
    hint: "Install Blender 5.3 from blender.org, or set its path here.",
    search: () => subdirs(path.join(PROGRAMS, "Blender Foundation")).sort(byVersionDesc).map((d) => path.join(d, exe("blender"))),
    version: versionOf(["--version"], /Blender (\d+\.\d+(?:\.\d+)?)/),
  },
  ffmpeg: {
    label: "ffmpeg", required: true, env: "FFMPEG", onPath: "ffmpeg",
    hint: "Install with: winget install Gyan.FFmpeg",
    search: () => wingetFfmpeg("ffmpeg"),
    version: versionOf(["-version"], /ffmpeg version n?(\d+(?:\.\d+)*)/),
  },
  ffprobe: {
    label: "ffprobe", required: true, env: "FFPROBE", onPath: "ffprobe",
    hint: "Comes with ffmpeg.",
    search: () => wingetFfmpeg("ffprobe"),
    version: versionOf(["-version"], /ffprobe version n?(\d+(?:\.\d+)*)/),
  },
  python: {
    label: "Python (sidecar venv)", required: true, env: "BEERA_PYTHON",
    hint: "The venv with faster-whisper and the voice. Set the venv folder in Settings.",
    search: (ctx) => [
      ctx.settings.python_venv ? venvPython(ctx.settings.python_venv) : "",
      ...roots(ctx).flatMap((r) => [venvPython(path.join(r, "python", ".venv")), venvPython(path.join(r, "..", "climb-short", ".venv"))]),
      ...onSystemPath("python"),
    ].filter(Boolean),
    version: versionOf(["--version"], /Python (\d+\.\d+\.\d+)/),
  },
  remotion: {
    label: "Remotion", required: true,
    hint: "Installed by npm in a Remotion project. Set the project folder in Settings.",
    search: remotionProjects,
    version: async (file) => {
      try {
        return JSON.parse(readFileSync(file, "utf8")).version ?? null;
      } catch {
        return null;
      }
    },
  },
  git: {
    label: "Git", required: true, env: "GIT", onPath: "git",
    hint: "Install Git for Windows from git-scm.com.",
    search: () => GIT_DIRS.map((d) => path.join(d, "cmd", exe("git"))),
    version: versionOf(["--version"], /git version (\d+\.\d+\.\d+)/),
  },
  bash: {
    label: "Bash (Git Bash)", required: false, env: "BEERA_BASH", onPath: "bash",
    hint: "Needed only for bash tools such as fin.sh. Comes with Git for Windows.",
    // next to whichever git.exe is on PATH, then the usual install folders
    search: () => [...onSystemPath("git").map((g) => path.resolve(g, "..", "..", "bin", exe("bash"))), ...GIT_DIRS.map((d) => path.join(d, "bin", exe("bash")))],
    version: versionOf(["--version"], /version (\d+\.\d+\.\d+)/),
  },
};

function candidates(id: ToolId, ctx: Ctx): Candidate[] {
  const p = PROBES[id];
  const out: Candidate[] = [];
  const set = ctx.settings.tool_paths[id];
  if (set) out.push({ path: set, source: "setting" });
  if (p.env && process.env[p.env]) out.push({ path: process.env[p.env]!, source: "env" });
  if (p.onPath) for (const f of onSystemPath(p.onPath)) out.push({ path: f, source: "path" });
  for (const f of p.search(ctx)) out.push({ path: f, source: id === "node" ? "path" : "search" });
  return out;
}

export async function detect(id: ToolId, ctx: Ctx): Promise<ToolInfo> {
  const p = PROBES[id];
  const base = { id, label: p.label, required: p.required, hint: p.hint };
  for (const c of candidates(id, ctx)) {
    if (!existsSync(c.path)) {
      if (c.source === "setting") return { ...base, path: c.path, version: null, source: "setting", hint: `Nothing at the path set in Settings. ${p.hint}` };
      continue;
    }
    const version = await p.version(c.path);
    const shown = id === "remotion" ? path.resolve(c.path, "..", "..", "..", "..") : c.path;
    return { ...base, path: shown, version, source: c.source };
  }
  return { ...base, path: null, version: null, source: "none" };
}

export async function detectAll(ctx: Ctx): Promise<ToolInfo[]> {
  return Promise.all(TOOL_IDS.map((id) => detect(id, ctx)));
}
