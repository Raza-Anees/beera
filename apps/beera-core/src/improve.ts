// Phase 7, Beera improving herself (BUILD_SPEC.md section 11):
//   weekly review  reads the week's jobs, quality-check failures, re-runs, stage times, model calls, rejected
//                  ideas and videos, and the analytics; writes reports/weekly-<date>.md with a ranked list of
//                  improvement proposals (each with its evidence, expected impact and effort)
//   approve        a proposal gets its own git worktree on branch auto/improve-<date>-<slug>, with the brief
//                  in it. A coding agent (Claude Code headless, only if you turn it on) or you do the change
//   check          runs the tests in that worktree and a smoke render, and shows the diff
//   merge          is yours. Beera never merges, pushes or deploys a proposal.
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { Db } from "./db.ts";
import { now } from "./config.ts";
import { BeeraError } from "./errors.ts";
import type { Learning } from "./learning.ts";

const run = promisify(execFile);

export const PROPOSAL_STATUS = ["proposed", "approved", "rejected", "coding", "waiting", "checking", "ready", "failed", "closed"] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUS)[number];
export const KINDS = ["qc_rule", "pipeline_fix", "render_speed", "pacing_rule", "hook_type", "scene_template", "prompt", "variety"] as const;
export type Kind = (typeof KINDS)[number];

export type Draft = { kind: Kind; title: string; why: string; evidence: string[]; impact: number; effort: number; files: string[]; slug: string };
export type Proposal = Draft & {
  id: string; report: string; status: ProposalStatus; created_at: string; decided_at: string | null; notes: string;
  branch: string | null; worktree: string | null; base: string | null; check: Check | null;
};
export type Check = {
  at: string; tests: { ok: boolean; passed: number; failed: number; tail: string } | null;
  smoke: { ok: boolean; seconds: number; tail: string } | null; diff: { files: number; added: number; removed: number; stat: string; patch: string };
};

// ---------------------------------------------------------------- the week in numbers
export type Week = {
  from: string; to: string;
  jobs: { total: number; done: number; failed: number; cancelled: number; by_kind: Record<string, number> };
  videos: { made: number; approved: number; rejected: number; waiting: number; reject_notes: string[] };
  qc: { failures: Record<string, number>; reruns: number; jobs_with_reruns: number; gave_up: number };
  stages: { name: string; runs: number; avg_s: number; max_s: number; retries: number; failed: number }[];
  errors: { kind: string; stage: string; count: number; example: string }[];
  model: { calls: number; failed: number; usd: number; by_prompt: Record<string, { calls: number; failed: number }> };
  ideas: { written: number; duplicate: number; approved: number; rejected: number; reject_reasons: string[] };
  analytics: Record<string, { videos: number; findings: string[]; drops_by_camera: Record<string, number>; hook_drops: number }>;
};

const secs = (a: string | null, b: string | null) => (a && b ? Math.max(0, (Date.parse(b) - Date.parse(a)) / 1000) : null);

export function weekData(db: Db, learning: Learning | null, from: string, to: string): Week {
  const q = db.$client;
  const jobs = q.prepare("SELECT id, game_slug, kind, status, review_status, review_notes, rework_json FROM jobs WHERE created_at >= ? AND created_at < ?").all(from, to) as
    { id: string; game_slug: string; kind: string; status: string; review_status: string; review_notes: string; rework_json: string | null }[];
  const ids = new Set(jobs.map((j) => j.id));
  const by_kind: Record<string, number> = {};
  for (const j of jobs) by_kind[j.kind] = (by_kind[j.kind] ?? 0) + 1;
  const videos = jobs.filter((j) => j.kind === "video");

  const failures: Record<string, number> = {};
  let reruns = 0, withReruns = 0, gaveUp = 0;
  for (const j of videos) {
    const r = j.rework_json ? (JSON.parse(j.rework_json) as { rounds: number; history: { checks: string[] }[] }) : null;
    if (!r?.rounds) continue;
    reruns += r.rounds;
    withReruns++;
    for (const h of r.history) for (const c of h.checks) failures[c] = (failures[c] ?? 0) + 1;
    if (j.status === "failed") gaveUp++;
  }

  const st = q.prepare("SELECT job_id, name, status, attempts, started_at, finished_at, error_json FROM job_stages").all() as
    { job_id: string; name: string; status: string; attempts: number; started_at: string | null; finished_at: string | null; error_json: string | null }[];
  const mine = st.filter((s) => ids.has(s.job_id));
  const stages: Week["stages"] = [];
  const errs: Record<string, { kind: string; stage: string; count: number; example: string }> = {};
  for (const s of mine) {
    let e = stages.find((x) => x.name === s.name);
    if (!e) stages.push(e = { name: s.name, runs: 0, avg_s: 0, max_s: 0, retries: 0, failed: 0 });
    const d = s.status === "done" ? secs(s.started_at, s.finished_at) : null;
    if (d !== null) { e.avg_s = (e.avg_s * e.runs + d) / (e.runs + 1); e.runs++; e.max_s = Math.max(e.max_s, d); }
    if (s.attempts > 1) e.retries += s.attempts - 1;
    if (s.status === "failed") e.failed++;
    if (s.error_json) {
      const er = JSON.parse(s.error_json) as { kind?: string; message?: string };
      const k = `${er.kind}:${s.name}`;
      (errs[k] ??= { kind: er.kind ?? "internal", stage: s.name, count: 0, example: String(er.message ?? "").split("\n")[0]!.slice(0, 160) }).count++;
    }
  }
  stages.forEach((s) => { s.avg_s = Math.round(s.avg_s); s.max_s = Math.round(s.max_s); });

  const calls = q.prepare("SELECT prompt, ok, cost_usd FROM llm_calls WHERE at >= ? AND at < ?").all(from, to) as { prompt: string; ok: number; cost_usd: number }[];
  const by_prompt: Week["model"]["by_prompt"] = {};
  for (const c of calls) { const p = (by_prompt[c.prompt] ??= { calls: 0, failed: 0 }); p.calls++; if (!c.ok) p.failed++; }

  const ideas = q.prepare("SELECT status, reasons_json FROM ideas WHERE created_at >= ? AND created_at < ?").all(from, to) as { status: string; reasons_json: string }[];
  const analytics: Week["analytics"] = {};
  for (const g of new Set(jobs.map((j) => j.game_slug))) {
    if (!learning) break;
    try {
      const o = learning.overview(g);
      const drops = o.videos.flatMap((v) => v.drops).filter((d) => d.kind !== "ending");
      const byCam: Record<string, number> = {};
      for (const d of drops) byCam[d.camera] = (byCam[d.camera] ?? 0) + 1;
      analytics[g] = { videos: o.videos.length, findings: o.findings, drops_by_camera: byCam, hook_drops: drops.filter((d) => d.kind === "hook").length };
    } catch {
      // no analytics for this game yet
    }
  }

  return {
    from, to,
    jobs: { total: jobs.length, done: jobs.filter((j) => j.status === "done").length, failed: jobs.filter((j) => j.status === "failed").length,
      cancelled: jobs.filter((j) => j.status === "cancelled").length, by_kind },
    videos: { made: videos.filter((j) => j.status === "done").length, approved: videos.filter((j) => j.review_status === "approved").length,
      rejected: videos.filter((j) => j.review_status === "rejected").length, waiting: videos.filter((j) => j.review_status === "pending").length,
      reject_notes: videos.filter((j) => j.review_status === "rejected" && j.review_notes).map((j) => j.review_notes) },
    qc: { failures, reruns, jobs_with_reruns: withReruns, gave_up: gaveUp },
    stages: stages.sort((a, b) => b.avg_s - a.avg_s),
    errors: Object.values(errs).sort((a, b) => b.count - a.count),
    model: { calls: calls.length, failed: calls.filter((c) => !c.ok).length, usd: Number(calls.reduce((a, c) => a + c.cost_usd, 0).toFixed(4)), by_prompt },
    ideas: { written: ideas.length, duplicate: ideas.filter((i) => i.status === "duplicate").length, approved: ideas.filter((i) => i.status === "approved" || i.status === "used").length,
      rejected: ideas.filter((i) => i.status === "rejected").length,
      reject_reasons: ideas.filter((i) => i.status === "rejected").flatMap((i) => JSON.parse(i.reasons_json) as string[]).slice(0, 20) },
    analytics,
  };
}

// ---------------------------------------------------------------- proposals from the numbers
const CHECK_STAGE: Record<string, { stage: string; file: string }> = {
  mix: { stage: "edit", file: "apps/beera-core/src/stages/video/index.ts" }, loudness: { stage: "edit", file: "apps/beera-core/src/stages/video/index.ts" },
  peak: { stage: "edit", file: "apps/beera-core/src/stages/video/index.ts" }, codec: { stage: "edit", file: "apps/beera-core/src/stages/video/index.ts" },
  freeze: { stage: "render", file: "blender/" }, black: { stage: "render", file: "blender/" }, silence: { stage: "sound", file: "python/" },
  zone: { stage: "edit", file: "remotion/" }, length: { stage: "voice", file: "apps/beera-core/src/stages/video/timeline.ts" },
};
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
const pct = (a: number, b: number) => (b ? Math.round((100 * a) / b) : 0);

/** Improvement proposals the week's numbers support. Each says why, with the numbers. Ranked by impact over effort. */
export function proposalsFrom(w: Week): Draft[] {
  const out: Draft[] = [];
  const add = (d: Omit<Draft, "slug">) => out.push({ ...d, slug: slug(d.title) });
  const made = w.videos.made + w.qc.gave_up;

  for (const [check, n] of Object.entries(w.qc.failures)) {
    if (n < 2) continue;
    const where = CHECK_STAGE[check] ?? { stage: "edit", file: "apps/beera-core/src/stages/video/" };
    add({ kind: "pipeline_fix", title: `Stop the "${check}" check failing in the ${where.stage} stage`,
      why: `The quality checks sent ${n} video${n > 1 ? "s" : ""} back for "${check}" this week. Each re-run costs a stage and everything after it; fixing the cause in ${where.stage} saves that time.`,
      evidence: [`${n} re-runs for ${check}`, `${w.qc.reruns} re-runs in all across ${w.qc.jobs_with_reruns} of ${made} videos`],
      impact: Math.min(5, 2 + n), effort: 2, files: [where.file, "apps/beera-core/src/stages/video/qc.ts"] });
  }
  if (w.qc.gave_up > 0) {
    add({ kind: "qc_rule", title: "Look at the videos that still failed after 2 re-runs",
      why: `${w.qc.gave_up} video${w.qc.gave_up > 1 ? "s" : ""} failed the checks even after 2 re-runs and waited for you. Either the check is too strict or a stage can't fix the fault on its own.`,
      evidence: [`${w.qc.gave_up} jobs gave up`], impact: 4, effort: 2, files: ["apps/beera-core/src/stages/video/qc.ts"] });
  }
  for (const e of w.errors) {
    if (e.count < 2 || e.kind === "qc_failed" || e.kind === "cancelled") continue;
    add({ kind: "pipeline_fix", title: `Fix the repeated ${e.kind.replace("_", " ")} in ${e.stage}`,
      why: `The ${e.stage} stage stopped with ${e.kind} ${e.count} times this week, for example: "${e.example}".`,
      evidence: [`${e.count} × ${e.kind} in ${e.stage}`], impact: Math.min(5, 1 + e.count), effort: 2, files: [`apps/beera-core/src/stages/video/`] });
  }
  const render = w.stages.find((s) => s.name === "render");
  const total = w.stages.reduce((a, s) => a + s.avg_s, 0);
  if (render && render.runs >= 1 && total > 0 && render.avg_s / total > 0.5 && render.avg_s > 120) {
    add({ kind: "render_speed", title: "Make the render faster",
      why: `The render takes ${pct(render.avg_s, total)}% of a video's time (${Math.round(render.avg_s / 60)} min on average, the longest ${Math.round(render.max_s / 60)} min). Options: fewer EEVEE samples for test quality, render only the frames the edit uses, or render on the gaming PC.`,
      evidence: [`render: ${render.runs} runs, average ${render.avg_s}s, longest ${render.max_s}s`, `all stages: ${total}s on average`],
      impact: 3, effort: 3, files: ["apps/beera-core/src/stages/video/common.ts", "blender/"] });
  }
  for (const s of w.stages) {
    if (s.retries >= 3) add({ kind: "pipeline_fix", title: `Find why ${s.name} needs retries`,
      why: `${s.name} needed ${s.retries} extra tries this week over ${s.runs} runs.`, evidence: [`${s.retries} retries in ${s.name}`],
      impact: 2, effort: 2, files: ["apps/beera-core/src/stages/video/"] });
  }
  for (const [p, c] of Object.entries(w.model.by_prompt)) {
    if (c.calls >= 4 && c.failed / c.calls >= 0.4) add({ kind: "prompt", title: `Make the ${p} prompt easier for the model to follow`,
      why: `${c.failed} of ${c.calls} answers to ${p} broke the rules and had to be sent back. A clearer prompt or an example answer saves those tries.`,
      evidence: [`${p}: ${pct(c.failed, c.calls)}% of answers sent back`], impact: 2, effort: 1, files: [`prompts/${p.split("@")[0]}.md`] });
  }
  if (w.ideas.written >= 5 && w.ideas.duplicate / w.ideas.written >= 0.4) {
    add({ kind: "variety", title: "Give the idea writer more to vary",
      why: `${w.ideas.duplicate} of ${w.ideas.written} ideas this week were too close to earlier ones. The writer needs new building blocks: another scene template, more subjects or new hook types.`,
      evidence: [`${pct(w.ideas.duplicate, w.ideas.written)}% of ideas turned away by the uniqueness gate`], impact: 4, effort: 4,
      files: ["packages/shared/src/idea.ts", "blender/", "playbooks/"] });
  }
  for (const [g, a] of Object.entries(w.analytics)) {
    const [cam, n] = Object.entries(a.drops_by_camera).sort((x, y) => y[1] - x[1])[0] ?? [];
    if (cam && n! >= 2) add({ kind: "pacing_rule", title: `Shorten ${cam.replace("_", " ")} shots in ${g} videos`,
      why: `Viewers left during ${cam.replace("_", " ")} shots ${n} times across ${a.videos} videos with numbers. A pacing rule (keep them under 2 seconds, or cut away sooner) should hold them.`,
      evidence: [`${n} drops during ${cam}`, ...a.findings.slice(0, 2)], impact: 4, effort: 2, files: ["apps/beera-core/src/stages/video/timeline.ts", "prompts/script.md"] });
    if (a.hook_drops >= 2) add({ kind: "hook_type", title: `Try a new kind of hook for ${g}`,
      why: `${a.hook_drops} videos lost viewers in the first 3 seconds. A new hook type (a danger reveal in the first frame, a countdown on screen) is worth testing.`,
      evidence: [`${a.hook_drops} hook drops`], impact: 5, effort: 2, files: ["packages/shared/src/ideas.ts", "prompts/ideation.md", "playbooks/"] });
  }
  for (const note of w.videos.reject_notes.slice(0, 3)) {
    add({ kind: "scene_template", title: `Act on your note: "${note.slice(0, 60)}${note.length > 60 ? "…" : ""}"`,
      why: `You rejected a video this week saying: "${note}".`, evidence: ["your rejection note"], impact: 3, effort: 3, files: [] });
  }
  return out.sort((a, b) => b.impact / b.effort - a.impact / a.effort || b.impact - a.impact);
}

// ---------------------------------------------------------------- the report
const mins = (s: number) => (s >= 90 ? `${Math.round(s / 60)} min` : `${s}s`);

/** A proposal as an instruction you can paste to Claude (Claude Code) as it is, to have Beera improved. */
export function instructionFor(p: Draft, repo = "the Beera repo") {
  return [
    `In my Beera project (${repo}), please: ${p.title}.`,
    `Why: ${p.why}`,
    ...(p.evidence.length ? [`Evidence: ${p.evidence.join("; ")}.`] : []),
    `Start with: ${p.files.length ? p.files.join(", ") : "docs/BUILD_SPEC.md and the latest report in reports/"}.`,
    "Rules: follow docs/BUILD_SPEC.md and docs/DECISIONS.md, keep the change small, add or update tests so npm test passes,",
    "and ask me before deleting files, rewriting my own tools, changing Git history, publishing anything, or adding anything that costs money.",
    "Commit on a new branch; don't merge or push without asking me.",
  ].join("\n");
}

const instructionBlock = (p: Draft, repo?: string) => ["", "   Give this to Claude:", "", "   ```text", ...instructionFor(p, repo).split("\n").map((l) => `   ${l}`), "   ```", ""];

export function reportMarkdown(w: Week, ps: Draft[], direction: string | null, repo?: string) {
  const L: string[] = [];
  L.push(`# Weekly review, ${w.from.slice(0, 10)} to ${w.to.slice(0, 10)}`, "");
  L.push("## The week in numbers", "");
  L.push(`- Jobs: ${w.jobs.total} (${w.jobs.done} done, ${w.jobs.failed} failed, ${w.jobs.cancelled} cancelled): ${Object.entries(w.jobs.by_kind).map(([k, n]) => `${n} ${k}`).join(", ") || "none"}`);
  L.push(`- Videos: ${w.videos.made} made, ${w.videos.approved} approved, ${w.videos.rejected} rejected, ${w.videos.waiting} waiting for you`);
  L.push(`- Quality checks: ${w.qc.reruns} automatic re-runs in ${w.qc.jobs_with_reruns} videos${Object.keys(w.qc.failures).length ? ` (${Object.entries(w.qc.failures).map(([c, n]) => `${c} ${n}`).join(", ")})` : ""}; ${w.qc.gave_up} gave up`);
  L.push(`- Ideas: ${w.ideas.written} written, ${w.ideas.duplicate} too similar, ${w.ideas.approved} approved, ${w.ideas.rejected} rejected`);
  L.push(`- Language model: ${w.model.calls} calls, ${w.model.failed} answers sent back, $${w.model.usd.toFixed(2)}`);
  if (w.stages.length) {
    L.push("", "| Stage | Runs | Average | Longest | Retries | Failed |", "|---|---|---|---|---|---|");
    for (const s of w.stages) L.push(`| ${s.name} | ${s.runs} | ${mins(s.avg_s)} | ${mins(s.max_s)} | ${s.retries} | ${s.failed} |`);
  }
  if (w.errors.length) {
    L.push("", "Errors:");
    for (const e of w.errors.slice(0, 8)) L.push(`- ${e.count} × ${e.kind} in ${e.stage}: ${e.example}`);
  }
  L.push("", "## What viewers did", "");
  const an = Object.entries(w.analytics).filter(([, a]) => a.videos);
  if (!an.length) L.push("- No published video has numbers yet.");
  for (const [g, a] of an) {
    L.push(`- ${g}: ${a.videos} videos with numbers, ${a.hook_drops} drops in the first 3 seconds`);
    for (const f of a.findings.slice(0, 5)) L.push(`  - ${f}`);
  }
  if (w.videos.reject_notes.length || w.ideas.reject_reasons.length) {
    L.push("", "## What you said", "");
    for (const n of w.videos.reject_notes) L.push(`- video rejected: ${n}`);
    for (const n of w.ideas.reject_reasons.slice(0, 8)) L.push(`- idea rejected: ${n}`);
  }
  L.push("", "## Next week's direction", "", direction ?? "- Keep the recipes the learnings file marks as best, and test the suggested ones (games/<slug>/learnings.md).");
  L.push("", "## Improvement proposals", "");
  if (!ps.length) L.push("- Nothing this week: no problem happened often enough to be worth a change.");
  ps.forEach((p, i) => {
    L.push(`${i + 1}. **${p.title}** (${p.kind.replace("_", " ")}; impact ${p.impact}/5, effort ${p.effort}/5)`);
    L.push(`   ${p.why}`);
    if (p.evidence.length) L.push(`   Evidence: ${p.evidence.join("; ")}.`);
    L.push(...instructionBlock(p, repo));
  });
  L.push("", "Approve a proposal on the Proposals screen to give it its own branch, or paste its instruction to Claude. Beera never merges it; you do.", "");
  return L.join("\n");
}

/** The morning note: what yesterday's jobs, checks, decisions and viewers showed, and what is worth fixing. */
export function dailyMarkdown(w: Week, ps: Draft[], day: string, repo?: string) {
  const L: string[] = [`# Daily note, ${day}`, ""];
  L.push(`- Jobs: ${w.jobs.total} (${w.jobs.done} done, ${w.jobs.failed} failed). Videos: ${w.videos.made} made, ${w.videos.approved} approved, ${w.videos.rejected} rejected, ${w.videos.waiting} waiting for you.`);
  L.push(`- Quality checks: ${w.qc.reruns} automatic re-runs${Object.keys(w.qc.failures).length ? ` (${Object.entries(w.qc.failures).map(([c, n]) => `${c} ${n}`).join(", ")})` : ""}${w.qc.gave_up ? `, ${w.qc.gave_up} gave up` : ""}.`);
  const slow = [...w.stages].sort((a, b) => b.avg_s - a.avg_s)[0];
  if (slow) L.push(`- Slowest stage: ${slow.name}, ${mins(Math.round(slow.avg_s))} on average over ${slow.runs} run${slow.runs === 1 ? "" : "s"}.`);
  for (const e of w.errors.slice(0, 3)) L.push(`- Error: ${e.count} × ${e.kind} in ${e.stage}: ${e.example}`);
  const an = Object.entries(w.analytics).filter(([, a]) => a.videos);
  for (const [g, a] of an) for (const f of a.findings.slice(0, 3)) L.push(`- Viewers (${g}): ${f}`);
  for (const n of [...w.videos.reject_notes, ...w.ideas.reject_reasons].slice(0, 4)) L.push(`- You said: ${n}`);
  L.push("", "## Worth fixing", "");
  if (!ps.length) L.push(w.jobs.total ? "- Nothing went wrong often enough to fix. The weekly review looks at the whole week." : "- Nothing ran yesterday.");
  ps.slice(0, 3).forEach((p, i) => {
    L.push(`${i + 1}. **${p.title}** (impact ${p.impact}/5, effort ${p.effort}/5)`, `   ${p.why}`);
    L.push(...instructionBlock(p, repo));
  });
  L.push("", "These are notes only; the weekly review turns what keeps happening into proposals on the Proposals screen.", "");
  return L.join("\n");
}

/** The date on this computer's calendar (toISOString would give the UTC date, a day early here before 05:00). */
export const localDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Monday 00:00 (this computer's time) of the week `at` is in. */
export function weekStart(at: Date) {
  const d = new Date(at);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}

// ---------------------------------------------------------------- storage, worktrees and checks
type Row = {
  id: string; report: string; kind: string; title: string; why: string; evidence_json: string; impact: number; effort: number;
  files_json: string; slug: string; status: string; created_at: string; decided_at: string | null; notes: string;
  branch: string | null; worktree: string | null; base: string | null; check_json: string | null;
};
const toProposal = (r: Row): Proposal => ({
  id: r.id, report: r.report, kind: r.kind as Kind, title: r.title, why: r.why, evidence: JSON.parse(r.evidence_json), impact: r.impact,
  effort: r.effort, files: JSON.parse(r.files_json), slug: r.slug, status: r.status as ProposalStatus, created_at: r.created_at,
  decided_at: r.decided_at, notes: r.notes, branch: r.branch, worktree: r.worktree, base: r.base, check: r.check_json ? JSON.parse(r.check_json) : null,
});

export type ImproverOpts = {
  db: Db; home: string; repo: string; learning: Learning | null;
  coder: () => string;                                   // a coding agent command, e.g. "claude -p"; "" = you do the change
  direction?: (w: Week) => Promise<string | null>;       // the local model's view of next week, when it is ready
  smoke?: (worktree: string) => Promise<{ ok: boolean; seconds: number; tail: string }>;
  tests?: (worktree: string) => Promise<NonNullable<Check["tests"]>>;   // tests only: the real run is vitest in the worktree
  log?: (line: string) => void;
};

export class Improver {
  o: ImproverOpts;
  constructor(o: ImproverOpts) {
    this.o = o;
  }
  private get sql() {
    return this.o.db.$client;
  }

  get(id: string) {
    const r = this.sql.prepare("SELECT * FROM proposals WHERE id = ?").get(id) as Row | undefined;
    return r ? toProposal(r) : null;
  }
  list(status?: string): Proposal[] {
    const rs = (status ? this.sql.prepare("SELECT * FROM proposals WHERE status = ? ORDER BY report DESC, rank").all(status)
      : this.sql.prepare("SELECT * FROM proposals ORDER BY report DESC, rank").all()) as Row[];
    return rs.map(toProposal);
  }
  private set(id: string, f: Partial<Record<"status" | "notes" | "branch" | "worktree" | "base" | "check_json" | "decided_at", string | null>>) {
    const keys = Object.keys(f);
    this.sql.prepare(`UPDATE proposals SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).run(...keys.map((k) => (f as any)[k]), id);
    return this.get(id)!;
  }

  reports() {
    const dir = path.join(this.o.home, "reports");
    const weekly = (this.sql.prepare("SELECT report, MIN(created_at) AS at, COUNT(*) AS n FROM proposals GROUP BY report ORDER BY report DESC").all() as { report: string; at: string; n: number }[])
      .map((r) => ({ ...r, exists: existsSync(path.join(dir, r.report)) }));
    // a weekly review with no proposals and the daily notes are files only
    const files = existsSync(dir) ? readdirSync(dir).filter((f) => /^(weekly|daily)-\d{4}-\d{2}-\d{2}\.md$/.test(f)) : [];
    for (const f of files) if (!weekly.some((r) => r.report === f)) weekly.push({ report: f, at: statSync(path.join(dir, f)).mtime.toISOString(), n: 0, exists: true });
    return weekly.sort((a, b) => b.report.slice(-13).localeCompare(a.report.slice(-13)) || a.report.localeCompare(b.report));
  }

  /** The note on one day (by default yesterday): written to reports/daily-<that day>.md. */
  daily(at = new Date()) {
    const to = new Date(at.getFullYear(), at.getMonth(), at.getDate());
    const from = new Date(to);
    from.setDate(from.getDate() - 1);
    const w = weekData(this.o.db, this.o.learning, from.toISOString(), to.toISOString());
    const name = `daily-${localDate(from)}.md`;
    const dir = path.join(this.o.home, "reports");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, name), dailyMarkdown(w, proposalsFrom(w), localDate(from), this.o.repo));
    return { report: name, file: path.join(dir, name), day: w };
  }

  /** Is yesterday's note still to write? (From 09:00, after the night renders.) */
  dailyDue(at = new Date()) {
    const y = new Date(at.getFullYear(), at.getMonth(), at.getDate() - 1);
    return at.getHours() >= 9 && !existsSync(path.join(this.o.home, "reports", `daily-${localDate(y)}.md`));
  }

  /** The weekly review: the week's numbers, a report file and its proposals. `at` is any moment of the week after the one reviewed. */
  async review(at = new Date()) {
    const to = weekStart(at);
    const from = new Date(to);
    from.setDate(from.getDate() - 7);
    const w = weekData(this.o.db, this.o.learning, from.toISOString(), to.toISOString());
    const drafts = proposalsFrom(w);
    let direction: string | null = null;
    try {
      direction = this.o.direction ? await this.o.direction(w) : null;
    } catch (e) {
      this.o.log?.(`weekly review: the model could not write the direction (${(e as Error).message}); the report uses the rules`);
    }
    const name = `weekly-${localDate(to)}.md`;
    const dir = path.join(this.o.home, "reports");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, name), reportMarkdown(w, drafts, direction, this.o.repo));
    this.sql.prepare("DELETE FROM proposals WHERE report = ? AND status = 'proposed'").run(name);
    const ins = this.sql.prepare(`INSERT INTO proposals (id, report, rank, kind, title, why, evidence_json, impact, effort, files_json, slug, status, created_at, notes)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,'proposed',?,'')`);
    drafts.forEach((d, i) => {
      const id = `${name.replace(/\.md$/, "")}-${i + 1}-${d.slug}`.slice(0, 80);
      if (this.get(id)) return;                        // already decided on: keep it as it is
      ins.run(id, name, i, d.kind, d.title, d.why, JSON.stringify(d.evidence), d.impact, d.effort, JSON.stringify(d.files), d.slug, now());
    });
    return { report: name, file: path.join(dir, name), week: w, proposals: this.list().filter((p) => p.report === name) };
  }

  /** Has this week's review been written? (Monday morning onward.) */
  due(at = new Date()) {
    const name = `weekly-${localDate(weekStart(at))}.md`;
    return at.getDay() === 1 && at.getHours() < 9 ? false : !existsSync(path.join(this.o.home, "reports", name));
  }

  reject(id: string, reason: string) {
    const p = this.get(id);
    if (!p) throw new BeeraError("bad_input", "No such proposal.");
    if (p.status !== "proposed") throw new BeeraError("bad_input", `This proposal is already ${p.status}.`);
    return this.set(id, { status: "rejected", notes: reason, decided_at: now() });
  }

  private async git(args: string[], cwd = this.o.repo) {
    try {
      return (await run("git", args, { cwd, maxBuffer: 32 << 20, windowsHide: true })).stdout;
    } catch (e: any) {
      throw new BeeraError("tool_failed", `git ${args[0]} failed: ${String(e.stderr || e.message).trim().split("\n").slice(-3).join(" ")}`);
    }
  }

  /** Approve: its own worktree and branch, with the brief in it. A coding agent starts only if you turned one on. */
  async approve(id: string) {
    const p = this.get(id);
    if (!p) throw new BeeraError("bad_input", "No such proposal.");
    if (p.status !== "proposed") throw new BeeraError("bad_input", `This proposal is already ${p.status}.`);
    const date = localDate(new Date()).replace(/-/g, "");
    const branch = `auto/improve-${date}-${p.slug}`.slice(0, 90);
    const tree = path.join(this.o.repo, "worktrees", `${date}-${p.slug}`);
    const base = (await this.git(["rev-parse", "HEAD"])).trim();
    await this.git(["worktree", "add", "-b", branch, tree, base]);
    writeFileSync(path.join(tree, ".beera-proposal.md"), this.brief(p, branch));
    this.set(id, { status: "approved", branch, worktree: tree, base, decided_at: now() });
    const coder = this.o.coder().trim();
    if (!coder) return this.set(id, { status: "waiting", notes: "Do the change on this branch (in Claude Code or by hand), commit it, then press Check." });
    this.set(id, { status: "coding" });
    void this.code(id, coder);
    return this.get(id)!;
  }

  brief(p: Proposal, branch: string) {
    return [
      `# Improvement proposal: ${p.title}`, "",
      `Branch \`${branch}\`, made by Beera from ${p.report}. Kind: ${p.kind}; impact ${p.impact}/5, effort ${p.effort}/5.`, "",
      "## Why", "", p.why, "", "## Evidence", "", ...p.evidence.map((e) => `- ${e}`), "",
      "## Where to look", "", ...(p.files.length ? p.files.map((f) => `- ${f}`) : ["- (no file named; read docs/BUILD_SPEC.md and the report)"]), "",
      "## Rules", "",
      "- Follow docs/BUILD_SPEC.md and docs/DECISIONS.md. Keep the change small and on this branch.",
      "- Add or update tests. `npm test` must pass.",
      "- Do not rewrite, rename or delete the user's own tools; write a proposal instead.",
      "- Commit on this branch. Do not merge, push or deploy.",
      "- This file is the brief; do not commit it.", "",
    ].join("\n");
  }

  private async code(id: string, command: string) {
    const p = this.get(id)!;
    const [exe, ...args] = command.split(/\s+/);
    const brief = readFileSync(path.join(p.worktree!, ".beera-proposal.md"), "utf8");
    try {
      const r = await run(exe!, [...args, brief], { cwd: p.worktree!, timeout: 60 * 60_000, maxBuffer: 64 << 20, windowsHide: true });
      writeFileSync(path.join(p.worktree!, "..", `${path.basename(p.worktree!)}.coder.log`), `${r.stdout}\n${r.stderr}`);
      this.set(id, { status: "waiting", notes: "The coding agent finished. Press Check to run the tests and the smoke render." });
    } catch (e) {
      this.set(id, { status: "failed", notes: `The coding agent stopped: ${(e as Error).message.slice(0, 300)}` });
    }
  }

  async diff(p: Proposal) {
    const range = `${p.base}..${p.branch}`;
    const stat = await this.git(["diff", "--stat", range]);
    const num = await this.git(["diff", "--numstat", range]);
    const patch = (await this.git(["diff", range])).slice(0, 400_000);
    let added = 0, removed = 0, files = 0;
    for (const l of num.split("\n").filter(Boolean)) { const [a, r] = l.split("\t"); files++; added += Number(a) || 0; removed += Number(r) || 0; }
    return { files, added, removed, stat: stat.trim(), patch };
  }

  /** The tests of the worktree's own code (its shared package, not the main checkout's), and a smoke render. */
  async check(id: string, opts: { smoke?: boolean } = {}) {
    await this.precheck(id);
    this.set(id, { status: "checking" });
    return this.runCheck(id, opts);
  }

  /** The same check, answered at once; the proposal shows "checking" until it is done. */
  async startCheck(id: string, opts: { smoke?: boolean } = {}) {
    await this.precheck(id);
    const p = this.set(id, { status: "checking" });
    void this.runCheck(id, opts).catch(() => { /* the proposal carries the error */ });
    return p;
  }

  private async precheck(id: string) {
    const p = this.get(id);
    if (!p?.worktree || !p.branch) throw new BeeraError("bad_input", "This proposal has no worktree yet: approve it first.");
    if (p.status === "checking" || p.status === "coding") throw new BeeraError("bad_input", `The proposal is ${p.status} already.`);
    if (p.status === "closed") throw new BeeraError("bad_input", "This proposal is closed.");
    const dirty = (await this.git(["status", "--porcelain", "--untracked-files=no"], p.worktree)).trim();
    if (dirty) throw new BeeraError("bad_input", "The worktree has changes that are not committed. Commit them on the branch first.");
    return p;
  }

  private async runCheck(id: string, opts: { smoke?: boolean }) {
    const p = this.get(id)!;
    try {
      const diff = await this.diff(p);
      const tests = await (this.o.tests ?? ((t: string) => this.tests(t)))(p.worktree!);
      const smoke = opts.smoke && this.o.smoke ? await this.o.smoke(p.worktree!) : null;
      const check: Check = { at: now(), tests, smoke, diff };
      const ok = tests.ok && (smoke?.ok ?? true) && diff.files > 0;
      return this.set(id, { status: ok ? "ready" : "failed", check_json: JSON.stringify(check),
        notes: ok ? "Ready for you: read the diff, then merge it yourself (Beera never merges)." : diff.files === 0 ? "The branch has no commits yet." : "The check failed: see the tests and the smoke render below." });
    } catch (e) {
      this.set(id, { status: "failed", notes: (e as Error).message.slice(0, 400) });
      throw e;
    }
  }

  private async tests(tree: string) {
    const cfg = path.join(this.o.home, "data", "check-vitest.config.mjs");
    mkdirSync(path.dirname(cfg), { recursive: true });
    const fwd = (s: string) => s.replace(/\\/g, "/");
    writeFileSync(cfg, `export default { root: ${JSON.stringify(fwd(tree))}, resolve: { alias: { "@beera/shared": ${JSON.stringify(fwd(path.join(tree, "packages", "shared", "src", "index.ts")))} } },
  test: { include: ["apps/beera-core/test/**/*.test.ts", "packages/shared/test/**/*.test.ts"], exclude: ["**/e2e*.test.ts", "**/node_modules/**"], testTimeout: 30000, hookTimeout: 30000, pool: "forks" } };\n`);
    const vitest = path.join(path.dirname(createRequire(import.meta.url).resolve("vitest/package.json")), "vitest.mjs");
    let out = "", ok = true;
    try {
      const r = await run(process.execPath, [vitest, "run", "--config", cfg], { cwd: tree, timeout: 20 * 60_000, maxBuffer: 64 << 20, windowsHide: true });
      out = r.stdout + r.stderr;
    } catch (e: any) {
      ok = false;
      out = `${e.stdout ?? ""}${e.stderr ?? ""}${e.message ?? ""}`;
    }
    const plain = out.replace(/\x1b\[[0-9;]*m/g, "");
    const m = plain.match(/Tests\s+(?:(\d+) failed \| )?(\d+) passed/);
    const failed = Number(m?.[1] ?? (ok ? 0 : 1)), passed = Number(m?.[2] ?? 0);
    return { ok: ok && failed === 0 && passed > 0, passed, failed, tail: plain.split("\n").filter(Boolean).slice(-25).join("\n") };
  }

  /** Close a proposal after you merged it, or gave up on it: removes its worktree (the branch stays). */
  async close(id: string) {
    const p = this.get(id);
    if (!p) throw new BeeraError("bad_input", "No such proposal.");
    if (p.worktree && existsSync(p.worktree)) {
      rmSync(path.join(p.worktree, ".beera-proposal.md"), { force: true });
      await this.git(["worktree", "remove", p.worktree]);
    }
    return this.set(id, { status: "closed", worktree: null, notes: `${p.notes} Closed; the branch ${p.branch ?? ""} is kept.`.trim() });
  }
}
