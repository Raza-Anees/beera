// Where everything lives. Nothing is hard-coded elsewhere: every path comes from here.
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(here, "..", "..", "..");

export type Paths = {
  home: string;      // the Beera folder (repo root by default; BEERA_HOME overrides it, e.g. for tests)
  data: string;      // SQLite, core.json, lock, logs (git-ignored)
  work: string;      // job folders (git-ignored)
  games: string;     // game profiles (tracked in Git)
  logs: string;
  db: string;
  connection: string;
  lock: string;
};

export function paths(home = process.env.BEERA_HOME || REPO): Paths {
  const data = path.join(home, "data");
  const p: Paths = {
    home,
    data,
    work: path.join(home, "work"),
    games: path.join(home, "games"),
    logs: path.join(data, "logs"),
    db: path.join(data, "beera.db"),
    connection: path.join(data, "core.json"),
    lock: path.join(data, "core.lock"),
  };
  for (const d of [p.data, p.work, p.games, p.logs]) mkdirSync(d, { recursive: true });
  return p;
}

export const VERSION: string = (() => {
  try {
    return JSON.parse(readFileSync(path.join(here, "..", "package.json"), "utf8")).version;
  } catch {
    return "0.0.0";
  }
})();

export const now = () => new Date().toISOString();
