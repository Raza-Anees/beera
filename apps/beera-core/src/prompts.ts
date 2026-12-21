// The prompt library (BUILD_SPEC.md section 11): every prompt is a file in prompts/<id>.md with a
// version, kept in Git. Each idea and script records "<id>@<version>" so later phases can compare
// which prompt versions lead to better videos.
import { readFileSync } from "node:fs";
import path from "node:path";
import { BeeraError } from "./errors.ts";
import type { Message } from "./llm.ts";

export type Prompt = { id: string; version: number; ref: string; system: string; user: string; variables: string[] };

export function loadPrompt(repo: string, id: string): Prompt {
  const file = path.join(repo, "prompts", `${id}.md`);
  let text: string;
  try {
    text = readFileSync(file, "utf8").replace(/^﻿/, "").replace(/\r\n/g, "\n");
  } catch {
    throw new BeeraError("internal", `The prompt file prompts/${id}.md is missing.`);
  }
  const fm = text.match(/^---\n([\s\S]*?)\n---\n/);
  if (!fm) throw new BeeraError("internal", `prompts/${id}.md has no front matter (--- id, version ---).`);
  const meta = Object.fromEntries(fm[1]!.split("\n").map((l) => l.match(/^(\w+):\s*(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
  const body = text.slice(fm[0].length);
  const sys = body.match(/# system\n([\s\S]*?)(?=\n# user\n)/);
  const usr = body.match(/\n# user\n([\s\S]*)$/);
  if (!sys || !usr) throw new BeeraError("internal", `prompts/${id}.md needs a "# system" and a "# user" part.`);
  const version = Number(meta.version);
  if (meta.id !== id || !Number.isInteger(version)) throw new BeeraError("internal", `prompts/${id}.md: id must be ${id} and version a whole number.`);
  return {
    id, version, ref: `${id}@${version}`, system: sys[1]!.trim(), user: usr[1]!.trim(),
    variables: String(meta.variables ?? "").split(",").map((v) => v.trim()).filter(Boolean),
  };
}

/** Fill {{name}} with values; a missing value is an error, so a prompt never goes out half filled. */
export function fill(p: Prompt, values: Record<string, unknown>): Message[] {
  const put = (s: string) => s.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => {
    if (!(k in values)) throw new BeeraError("internal", `The prompt ${p.ref} needs a value for {{${k}}}.`);
    const v = values[k];
    return typeof v === "string" ? v : JSON.stringify(v, null, 1);
  });
  return [{ role: "system", content: put(p.system) }, { role: "user", content: put(p.user) }];
}
