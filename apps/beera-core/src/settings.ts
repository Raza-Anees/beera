// Settings are kept in the database (one row). Everything has a default.
import { eq } from "drizzle-orm";
import { Settings, type SettingsInput } from "@beera/shared";
import type { Db } from "./db.ts";
import { settings } from "./schema.ts";
import { BeeraError } from "./errors.ts";
import { issues } from "./games.ts";

const KEY = "app";

export function loadSettings(db: Db): Settings {
  const row = db.select().from(settings).where(eq(settings.key, KEY)).get();
  const r = Settings.safeParse(row ? JSON.parse(row.value_json) : {});
  return r.success ? r.data : Settings.parse({});
}

export function saveSettings(db: Db, patch: SettingsInput): Settings {
  const current = loadSettings(db);
  const merged = {
    ...current, ...patch,
    pools: { ...current.pools, ...(patch.pools ?? {}) },
    tool_paths: { ...current.tool_paths, ...(patch.tool_paths ?? {}) },
  };
  const r = Settings.safeParse(merged);
  if (!r.success) throw new BeeraError("bad_input", issues(r.error).join("\n"), { hint: "Fix the settings listed and save again." });
  const value_json = JSON.stringify(r.data);
  db.insert(settings).values({ key: KEY, value_json }).onConflictDoUpdate({ target: settings.key, set: { value_json } }).run();
  return r.data;
}
