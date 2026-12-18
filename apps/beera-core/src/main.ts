// beera-core: the daemon. Keeps running when the window is closed.
//   node apps/beera-core/src/main.ts            (or: npm run core)
// Writes data/core.json with its port and token; the window reads that to connect.
import { Core } from "./core.ts";
import { BeeraError } from "./errors.ts";

const log = (s: string) => console.log(`${new Date().toISOString()}  ${s}`);

try {
  const core = new Core();
  const { port, resumed } = await core.start();
  log(`beera-core ${core.status().version} listening on 127.0.0.1:${port} (process ${process.pid})`);
  log(`home ${core.p.home}`);
  if (resumed.length) log(`resuming ${resumed.length} interrupted stage(s): ${resumed.map((s) => `${s.job_id} ${s.name}`).join(", ")}`);
  for (const sig of ["SIGINT", "SIGTERM", "SIGBREAK"] as const) {
    process.on(sig, () => { log(`${sig}: stopping`); void core.shutdown(sig); });
  }
  core.events.on((ev) => {
    if (ev.type === "job" && ["done", "failed", "cancelled"].includes(ev.job.status)) log(`job ${ev.job.id} ${ev.job.status}`);
  });
} catch (e) {
  const msg = e instanceof BeeraError ? `${e.message}\n${e.hint}` : String((e as Error)?.stack ?? e);
  console.error(msg);
  process.exit(1);
}
