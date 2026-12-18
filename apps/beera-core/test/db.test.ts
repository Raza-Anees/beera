import { afterEach, describe, expect, it } from "vitest";
import path from "node:path";
import { getTableConfig } from "drizzle-orm/sqlite-core";
import { openDb, MIGRATIONS } from "../src/db.ts";
import * as schema from "../src/schema.ts";
import { tempHome } from "./helpers.ts";
import { loadSettings, saveSettings } from "../src/settings.ts";

const home = tempHome();
afterEach(() => undefined);

describe("database", () => {
  const db = openDb(path.join(home.dir, "db.db"));

  it("the SQL migrations and the Drizzle tables agree, column for column", () => {
    for (const table of [schema.games, schema.jobs, schema.jobStages, schema.settings, schema.auditLog]) {
      const cfg = getTableConfig(table);
      const cols = (db.$client.prepare(`PRAGMA table_info(${cfg.name})`).all() as { name: string; notnull: number }[]);
      expect(cols.map((c) => c.name).sort(), cfg.name).toEqual(cfg.columns.map((c) => c.name).sort());
      for (const c of cfg.columns) {
        const sqlCol = cols.find((x) => x.name === c.name)!;
        expect(Boolean(sqlCol.notnull) || c.primary, `${cfg.name}.${c.name} not-null`).toBe(c.notNull);
      }
    }
  });

  it("opening again does not re-run migrations", () => {
    const again = openDb(path.join(home.dir, "db.db"));
    const v = again.$client.prepare("SELECT COUNT(*) n FROM schema_version").get() as { n: number };
    expect(v.n).toBe(MIGRATIONS.length);
    again.$client.close();
  });

  it("settings have defaults (GPU pool = 1) and reject bad values", () => {
    expect(loadSettings(db).pools.gpu).toBe(1);
    expect(saveSettings(db, { pools: { cpu: 4 } }).pools).toEqual({ gpu: 1, cpu: 4, net: 2 });
    expect(() => saveSettings(db, { pools: { gpu: 0 } })).toThrow(/pools.gpu/);
    expect(loadSettings(db).pools.cpu).toBe(4);
    db.$client.close();
    home.cleanup();
  });
});
