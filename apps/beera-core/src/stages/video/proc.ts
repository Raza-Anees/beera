// Runs one outside tool for a stage (Python, Blender, Node, ffmpeg) and talks to it through its output:
//   @@PROGRESS 0.40 note      -> the stage's progress bar
//   @@RESULT {...}            -> what the step returns
//   @@ERROR <kind> message    -> a clear reason when it fails
// Every other line goes to the stage's log. Cancel, shutdown and time limits stop the whole process tree.
import { spawn, execFile } from "node:child_process";
import { BeeraError } from "../../errors.ts";
import type { StageContext } from "../../runner.ts";
import { ERROR_KINDS } from "@beera/shared";

export type RunOpts = {
  cwd?: string;
  env?: Record<string, string>;
  /** maps this tool's progress (0..1) into a part of the stage's bar */
  span?: [number, number];
  label?: string;
  /** lines that are only noise in the log */
  quiet?: RegExp;
  /** keep every line (for tools whose answer is in their output, like ffmpeg measurements) */
  capture?: boolean;
};

export type RunResult = { result: any; code: number; tail: string[]; out: string };

function killTree(pid: number) {
  if (process.platform === "win32") {
    execFile("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true }, () => {});
  } else {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      try { process.kill(pid, "SIGKILL"); } catch { /* gone */ }
    }
  }
}

export function runTool(ctx: StageContext, file: string, args: string[], opts: RunOpts = {}): Promise<RunResult> {
  const [a, b] = opts.span ?? [0, 1];
  const label = opts.label ?? file.split(/[\\/]/).pop();
  return new Promise((resolve, reject) => {
    if (ctx.signal.aborted) return reject(ctx.signal.reason);
    ctx.log(`$ ${label} ${args.map((x) => (/\s/.test(x) ? `"${x}"` : x)).join(" ")}`);
    const child = spawn(file, args, {
      cwd: opts.cwd, windowsHide: true, detached: process.platform !== "win32",
      env: { ...process.env, PYTHONUNBUFFERED: "1", PYTHONIOENCODING: "utf-8", ...(opts.env ?? {}) },
    });
    let result: any = undefined;
    let error: { kind: string; message: string } | null = null;
    const tail: string[] = [];
    const all: string[] = [];
    const onLine = (line: string) => {
      const l = line.replace(/\r$/, "");
      if (!l.trim()) return;
      if (l.startsWith("@@PROGRESS ")) {
        const m = l.match(/^@@PROGRESS (\S+)\s*(.*)$/);
        if (m) ctx.progress(a + (b - a) * Number(m[1]), m[2] || undefined);
        return;
      }
      if (l.startsWith("@@RESULT ")) {
        try { result = JSON.parse(l.slice(9)); } catch { error = { kind: "tool_failed", message: "the tool's result could not be read" }; }
        return;
      }
      if (l.startsWith("@@ERROR ")) {
        const m = l.match(/^@@ERROR (\S+) (.*)$/);
        if (m) error = { kind: m[1]!, message: m[2]! };
      }
      if (opts.capture) all.push(l);
      tail.push(l);
      if (tail.length > 40) tail.shift();
      if (!opts.quiet || !opts.quiet.test(l)) ctx.log(l.length > 2000 ? `${l.slice(0, 2000)} ...` : l);
    };
    const split = (stream: NodeJS.ReadableStream) => {
      let buf = "";
      stream.setEncoding("utf8");
      stream.on("data", (d: string) => {
        buf += d;
        let i;
        while ((i = buf.indexOf("\n")) >= 0) { onLine(buf.slice(0, i)); buf = buf.slice(i + 1); }
      });
      stream.on("end", () => { if (buf) onLine(buf); });
    };
    split(child.stdout!);
    split(child.stderr!);
    const onAbort = () => { if (child.pid) killTree(child.pid); };
    ctx.signal.addEventListener("abort", onAbort, { once: true });
    child.on("error", (e) => {
      ctx.signal.removeEventListener("abort", onAbort);
      reject(new BeeraError("tool_missing", `Could not start ${label}: ${e.message}`));
    });
    child.on("close", (code) => {
      ctx.signal.removeEventListener("abort", onAbort);
      if (ctx.signal.aborted) return reject(ctx.signal.reason);
      if (code === 0 && !error) return resolve({ result, code: 0, tail, out: all.join("\n") });
      const e = error as { kind: string; message: string } | null;
      const kind = (e && (ERROR_KINDS as readonly string[]).includes(e.kind) ? e.kind : "tool_failed") as any;
      const message = e?.message ?? `${label} stopped with exit code ${code}. Last lines:\n${tail.slice(-8).join("\n")}`;
      reject(new BeeraError(kind, message));
    });
  });
}
