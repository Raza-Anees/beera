// Practice ("dummy") stages for Phase 1. Each one does pretend work in small steps and saves a
// checkpoint after every step, the way the real render keeps every finished frame. So when the core
// is killed in the middle of a stage, the stage carries on from its last checkpoint instead of from
// the start. The real stages arrive in Phase 2 and follow the same contract.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PIPELINE } from "@beera/shared";
import { BeeraError } from "../errors.ts";
import type { StageContext } from "../runner.ts";

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const t = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(t); reject(signal.reason); };
    signal.addEventListener("abort", onAbort, { once: true });
  });

/** Seconds this stage takes, from the job's total and the stage's share of it. */
export function practiceSeconds(stageName: string, totalSeconds: number) {
  const sum = PIPELINE.reduce((a, d) => a + d.weight, 0);
  const def = PIPELINE.find((d) => d.name === stageName);
  return (totalSeconds * (def?.weight ?? 1)) / sum;
}

export async function runPractice(ctx: StageContext) {
  const seconds = practiceSeconds(ctx.stage.name, ctx.input.options?.seconds ?? 40);
  const steps = Math.max(4, Math.round(seconds * 4));
  const stepMs = (seconds * 1000) / steps;
  const checkpoint = path.join(ctx.dir, "checkpoint.json");

  let done = 0;
  if (existsSync(checkpoint)) {
    done = Math.min(steps, Number(JSON.parse(readFileSync(checkpoint, "utf8")).done) || 0);
    if (done > 0) ctx.log(`resuming from step ${done} of ${steps}`);
  }
  const resumedFrom = done;
  ctx.log(`practice ${ctx.stage.title}: ${steps} steps, ${seconds.toFixed(1)}s, try ${ctx.attempt}`);

  const failHere = ctx.input.options?.fail_once === ctx.stage.name && ctx.attempt === 1;
  while (done < steps) {
    await sleep(stepMs, ctx.signal);
    done++;
    writeFileSync(checkpoint, JSON.stringify({ done, steps }));
    ctx.progress(done / steps, `step ${done} of ${steps}`);
    if (failHere && done === Math.ceil(steps / 2)) {
      // a failure you asked for, to see the retry work
      throw new BeeraError("tool_failed", `Practice failure in "${ctx.stage.title}" (you asked for one on the first try).`);
    }
  }
  const output = { practice: true, steps, resumed_from: resumedFrom, attempt: ctx.attempt };
  writeFileSync(path.join(ctx.dir, "output.json"), JSON.stringify(output, null, 2));
  ctx.log("done");
  return output;
}
