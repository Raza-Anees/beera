import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb } from "../src/db.ts";
import { Events } from "../src/events.ts";
import { Queue } from "../src/queue.ts";

export function tempHome() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "beera-test-"));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) };
}

/** A queue on a fresh database with a clock the test controls. */
export function testQueue(leaseMs = 1000) {
  const home = tempHome();
  const db = openDb(path.join(home.dir, "test.db"));
  const events = new Events();
  let t = 1_000_000;
  const queue = new Queue(db, events, { leaseMs, clock: () => t });
  return {
    db, events, queue, home,
    advance: (ms: number) => { t += ms; },
    close: () => { db.$client.close(); home.cleanup(); },
  };
}
