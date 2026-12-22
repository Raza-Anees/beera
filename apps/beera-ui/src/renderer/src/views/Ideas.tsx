// Phase 4: ideas written by the local model (Ollama), checked by the uniqueness gate. Approve one and
// Beera writes its script and makes the video; reject one with a reason and the next batch learns from it.
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Sparkles, X, Clapperboard, AlertTriangle, BookOpen, PenLine, ShieldCheck, ChevronDown } from "lucide-react";
import type { IdeaRecord, Job, LlmStatus } from "@beera/shared";
import { api, ApiError, queryClient } from "../lib/api";
import { Button, Empty, ErrorBox, Field, Input, Select, cn, Tabs, buttonLook } from "../components/ui";
import type { GameEntry } from "./Games";

const PILL: Record<string, string> = {
  proposed: "bg-run/15 text-run", duplicate: "bg-warn/15 text-warn", approved: "bg-ok/15 text-accent-soft",
  rejected: "bg-chip text-dim", used: "bg-ok/15 text-accent-soft",
};
const WORD: Record<string, string> = { proposed: "New", duplicate: "Too similar", approved: "Approved", rejected: "Turned down", used: "Made" };
// the gate's meaning limit (apps/beera-core/src/uniqueness.ts GATE.similarity)
const LIMIT = 0.8;     // the uniqueness gate's limit (apps/beera-core/src/uniqueness.ts GATE.similarity)
// a night, sunset, forest or dawn sky behind the opening words, picked from the title so each idea keeps its own
const SKIES = [
  "linear-gradient(180deg,#3b2a1a 0%,#1b120c 55%,#0b0610 100%)", "linear-gradient(180deg,#7a1d10 0%,#2c0d0a 55%,#0b0610 100%)",
  "linear-gradient(180deg,#14234a 0%,#0d1024 55%,#0b0610 100%)", "linear-gradient(180deg,#1f3a1a 0%,#10200d 55%,#0b0610 100%)",
  "linear-gradient(180deg,#3d1a4a 0%,#1c0d24 55%,#0b0610 100%)",
];
const sky = (t: string) => SKIES[[...t].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % SKIES.length];
const nice = (t: string) => t.replace(/_/g, " ");
// how many ideas one batch writes: fewer is quicker on a PC without a usable graphics card
const COUNTS = [2, 4, 6, 8, 10] as const;
const WORDS: Record<number, string> = { 2: "two", 4: "four", 6: "six", 8: "eight", 10: "ten" };

function ModelBanner() {
  const m = useQuery({ queryKey: ["llm"], queryFn: () => api<LlmStatus>("GET", "/api/llm"), refetchInterval: 15000 });
  if (!m.data) return null;
  const s = m.data;
  if (s.provider !== "ollama") {
    return <div className="text-[12.5px] text-warn">No free local model is chosen. Choose Ollama in Settings, Models.</div>;
  }
  if (s.ready) {
    return <div className="text-[12.5px] text-muted">Writing with <span className="text-ink">{s.model}</span> on Ollama (free, on this PC). Similarity with <span className="text-ink">{s.embed_model}</span>.</div>;
  }
  return (
    <div className="flex gap-2 rounded-2xl border border-warn/40 bg-warn/5 px-4 py-3 text-[13px] text-warn">
      <AlertTriangle size={16} className="mt-0.5 shrink-0" />
      <div>
        {!s.running ? <>Ollama is not running at {s.url}, so I can't write ideas yet. It is free: install it from ollama.com, then download the two models.</> : <>Ollama is running, but these models are not downloaded yet: {s.missing.join(", ")}.</>}
        {s.missing.length > 0 && <div className="mt-1 font-mono text-[12px] text-soft">{s.missing.map((x) => `ollama pull ${x}`).join("   ")}</div>}
      </div>
    </div>
  );
}

function IdeaCard({ idea, order }: { idea: IdeaRecord; order: number }) {
  const [why, setWhy] = useState("");
  const [open, setOpen] = useState(false);
  const act = useMutation({
    mutationFn: (body: { decision: "approve" | "reject"; reason?: string; profile?: string; now?: boolean }) => api<IdeaRecord>("POST", `/api/ideas/${idea.id}/decide`, body),
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: ["ideas"] }); void queryClient.invalidateQueries({ queryKey: ["jobs"] });
      // the video starts at once: open the Videos screen on it
      if (r.video_job) { sessionStorage.setItem("beera.focus", r.video_job); location.hash = "jobs"; }
    },
  });
  const d = idea.draft;
  const title = d.title_lines.join(" ");
  const open4 = idea.status === "proposed" || idea.status === "duplicate";
  // 0: nothing earlier to compare with when it was written
  const sim = !idea.similarity ? null : Math.round(idea.similarity * 100);
  const over = idea.similarity !== null && idea.similarity > LIMIT;
  return (
    <article style={{ animationDelay: `${0.05 + order * 0.06}s` }}
      className={cn("rise flex min-w-0 flex-col gap-4 rounded-[24px] border p-4 sm:p-5 transition-[transform,border-color] duration-200 hover:-translate-y-0.5 motion-reduce:transition-none",
        idea.status === "proposed" ? "border-accent-2/45 bg-[#170c1a]" : "border-line bg-[#120912] hover:border-line-2")}>
      <div className="flex flex-wrap gap-4">
        <div className="relative flex h-[200px] w-[132px] shrink-0 flex-col justify-end overflow-hidden rounded-2xl border border-line-2 p-2.5" style={{ background: sky(title) }}>
          <span className="absolute left-2 top-2 rounded-full bg-bg/70 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.1em] text-ink">First 2 s</span>
          <span className="font-display text-[14px] font-extrabold uppercase leading-[1.15] text-white [text-shadow:0_2px_0_#1a0612,0_0_12px_rgb(0_0_0/0.6)] break-words">{d.hook.text}</span>
        </div>
        <div className="flex min-w-0 flex-[1_1_240px] flex-col gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={cn("inline-flex h-6 items-center rounded-full px-2.5 text-[11px] font-bold uppercase tracking-[0.06em]", PILL[idea.status])}>{WORD[idea.status]}</span>
            {[d.recipe.hook_type, d.recipe.structure, d.recipe.pacing].map((r, i) => <span key={i} className="inline-flex h-6 items-center rounded-full bg-panel-2 px-2.5 text-[11.5px] text-muted">{nice(r)}</span>)}
            {d.recipe.kind === "gameplay" && <span className="inline-flex h-6 items-center rounded-full bg-panel-2 px-2.5 text-[11.5px] text-muted">gameplay</span>}
          </div>
          <h3 className="m-0 font-display text-[20px] font-extrabold leading-tight tracking-[-0.01em] break-words">{title}</h3>
          <p className="m-0 text-[13.5px] leading-relaxed text-soft">{d.premise}</p>
          <p className="m-0 text-[12.5px] leading-relaxed text-muted"><span className="font-semibold text-accent-soft">We see:</span> {d.hook.visual}</p>
        </div>
      </div>

      {sim !== null && (
        <div className="flex flex-col gap-1.5">
          <div className="flex justify-between gap-3 text-[12.5px] text-muted">
            <span>Closest earlier video or idea: <span className="font-semibold text-ink">{sim}%</span> alike</span><span>limit {Math.round(LIMIT * 100)}%</span>
          </div>
          <div className="relative h-1.5 rounded-full bg-chip" role="meter" aria-label="How alike it is to earlier work" aria-valuenow={sim} aria-valuemin={0} aria-valuemax={100}>
            <div className={cn("rise absolute inset-y-0 left-0 rounded-full", over ? "bg-bad" : "bg-accent-2")} style={{ width: `${sim}%` }} />
            <span aria-hidden="true" className="absolute -top-1 h-3.5 w-0.5 rounded-full bg-ink" style={{ left: `${LIMIT * 100}%` }} />
          </div>
        </div>
      )}
      {idea.reasons.length > 0 && <div className="space-y-1 text-[12.5px] leading-snug text-warn">{idea.reasons.map((r, i) => <div key={i}>{r}</div>)}</div>}

      <div>
        <Button size="sm" variant="quiet" className="-ml-3.5" aria-expanded={open} onClick={() => setOpen(!open)}>
          <ChevronDown size={14} className={cn("transition-transform", open && "rotate-180")} /> {open ? "Hide" : "Show"} the {d.beats.length} beats{open ? "" : " and why it should work"}
        </Button>
        {open && (
          <div className="mt-2">
            <ol className="m-0 flex list-none flex-col p-0">
              {d.beats.map((b, i) => (
                <li key={i} className="flex gap-3">
                  <span className="flex w-6 shrink-0 flex-col items-center">
                    <span className="grid h-6 w-6 place-items-center rounded-full border border-accent bg-chip font-display text-[11px] font-bold text-accent-soft">{i + 1}</span>
                    {i < d.beats.length - 1 && <span className="min-h-2.5 w-px flex-1 bg-line-2" />}
                  </span>
                  <span className="pb-3 pt-0.5 text-[13px] leading-relaxed text-soft">{b.text} <span className="text-dim">({b.on_screen})</span></span>
                </li>
              ))}
            </ol>
            <p className="m-0 text-[12.5px] leading-relaxed text-muted"><span className="font-semibold text-ink">Why it should work:</span> {d.why_better}</p>
          </div>
        )}
      </div>

      {open4 && (
        <div className="flex flex-wrap items-center gap-2.5 border-t border-line pt-3.5">
          <Button variant={idea.status === "proposed" ? "primary" : "secondary"} disabled={act.isPending} onClick={() => act.mutate({ decision: "approve", profile: "test", now: true })}>
            <Clapperboard size={15} /> {act.isPending ? "Starting..." : idea.status === "proposed" ? "Make this video" : "Make it anyway"}
          </Button>
          <Input className="min-w-0 flex-[1_1_180px] rounded-full" aria-label="Why not" value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Why not? I learn from it" />
          <Button variant="danger" disabled={act.isPending || !why.trim()} onClick={() => act.mutate({ decision: "reject", reason: why })}><X size={15} /> Reject</Button>
        </div>
      )}
      {idea.video_job && (
        <button type="button" className={buttonLook({ size: "sm" }, "self-start")} onClick={() => { sessionStorage.setItem("beera.focus", idea.video_job!); location.hash = "jobs"; }}>
          See the video's steps
        </button>
      )}
      {act.error && <ErrorBox error={(act.error as ApiError).error ?? act.error} />}
    </article>
  );
}

// how every idea is made; while a batch is being written, the steps follow it live
function Flow({ job, count }: { job: Job | undefined; count: number }) {
  const st = (name: string) => job?.stages.find((s) => s.name === name);
  const write = st("ideation"), check = st("uniqueness");
  const steps = [
    { icon: BookOpen, title: "Read", text: "The game's rules, your notes, what worked and what you turned down.",
      state: !job ? "idle" : write?.status === "done" ? "done" : write?.status === "running" ? "now" : "next" },
    { icon: PenLine, title: `Write ${WORDS[count] ?? count}`, text: `The model writes ${WORDS[count] ?? count} ideas: a title, the first 2 seconds and the beats.`,
      state: !job ? "idle" : write?.status === "done" ? "done" : write?.status === "running" ? "now" : "next" },
    { icon: ShieldCheck, title: "Check", text: "Each idea is matched with the videos and ideas made before. One too close is written again, so only new ones reach you.",
      state: !job ? "idle" : check?.status === "done" ? "done" : check?.status === "running" ? "now" : "next" },
  ];
  return (
    <ol className="m-0 grid list-none grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-4 p-0">
      {steps.map((s, i) => {
        const Icon = s.icon;
        const lit = s.state === "now" || (s.state === "idle" && i === 0);
        return (
          <li key={s.title} className="flex flex-col gap-2.5">
            <div className="flex items-center gap-3">
              <span className={cn("grid h-[46px] w-[46px] shrink-0 place-items-center rounded-full border bg-chip",
                s.state === "done" ? "border-accent bg-accent/15" : s.state === "next" ? "border-line-2" : "border-accent", lit && "ring-pulse")}>
                <Icon size={20} strokeWidth={2} className={s.state === "next" ? "text-dim" : "text-accent-soft"} aria-hidden="true" />
              </span>
              {i < steps.length - 1 && <span aria-hidden="true" className={cn("h-0.5 flex-1 rounded-full", s.state === "done" ? "bg-accent" : "flow-bar opacity-80")} />}
            </div>
            <span className="text-[12px] font-bold uppercase tracking-[0.14em] text-accent-soft">
              Step {i + 1}{s.state === "now" ? " · working" : s.state === "done" ? " · done" : ""}
            </span>
            <strong className="font-display text-[17px] font-bold">{s.title}</strong>
            <span className="text-[13.5px] leading-relaxed text-muted">{s.state === "now" && (i === 2 ? check : write)?.note ? (i === 2 ? check : write)!.note : s.text}</span>
          </li>
        );
      })}
    </ol>
  );
}

type Filter = "new" | "similar" | "made" | "turned" | "all";
const IN: Record<Filter, (i: IdeaRecord) => boolean> = {
  new: (i) => i.status === "proposed", similar: (i) => i.status === "duplicate",
  made: (i) => i.status === "approved" || i.status === "used", turned: (i) => i.status === "rejected", all: () => true,
};

export function Ideas() {
  const games = useQuery({ queryKey: ["games"], queryFn: () => api<GameEntry[]>("GET", "/api/games") });
  const usable = (games.data ?? []).filter((g) => g.profile);
  const [game, setGame] = useState("");
  const chosen = game || usable.find((g) => /minecraft/i.test(g.slug))?.slug || usable[0]?.slug || "";
  const name = usable.find((g) => g.slug === chosen)?.profile?.name ?? chosen;
  const [format, setFormat] = useState<"short_30" | "short_60" | "long">("short_60");
  const [trends, setTrends] = useState("");
  const [count, setCount] = useState<number>(() => { const n = Number(localStorage.getItem("beera.ideas.count")); return (COUNTS as readonly number[]).includes(n) ? n : 4; });
  const pickCount = (n: number) => { localStorage.setItem("beera.ideas.count", String(n)); setCount(n); };
  const [filter, setFilter] = useState<Filter>("new");
  const jobs = useQuery({ queryKey: ["jobs"], queryFn: () => api<Job[]>("GET", "/api/jobs?limit=1000") });
  const writing = (jobs.data ?? []).find((j) => j.kind === "ideas" && j.game_slug === chosen && (j.status === "running" || j.status === "queued"));
  const ideas = useQuery({ queryKey: ["ideas", chosen], enabled: !!chosen, refetchInterval: writing ? 5000 : false,
    queryFn: () => api<IdeaRecord[]>("GET", `/api/ideas?game=${chosen}&limit=200`) });
  const start = useMutation({
    mutationFn: () => api<Job>("POST", "/api/jobs", { game: chosen, kind: "ideas", format, title: `${count} ideas for ${chosen}`, options: { trends, count } }),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ["jobs"] }); setFilter("new"); },
  });
  const all = ideas.data ?? [];
  const list = all.filter(IN[filter]);
  const n = (f: Filter) => all.filter(IN[f]).length;
  const tabs = [["new", `New · ${n("new")}`], ["similar", `Too similar · ${n("similar")}`], ["made", `Made · ${n("made")}`], ["turned", `Turned down · ${n("turned")}`], ["all", `All · ${all.length}`]] as const;
  const empty: Record<Filter, string> = {
    new: writing ? "I'm writing new ideas now. They appear here as soon as they pass the check." : all.length ? `No new ideas waiting. Press Write ${count} ideas and I'll think of more.` : `No ideas yet for this game. Press Write ${count} ideas and I'll think of ${WORDS[count]}.`,
    similar: "No idea was too close to earlier work.", made: "No video made from an idea yet.", turned: "You haven't turned any idea down.", all: "No ideas yet.",
  };
  return (
    <div className="flex flex-col gap-7 pt-1">
      <section aria-labelledby="write-title" className="rise flex flex-col gap-6 rounded-[28px] border border-line-2 bg-[linear-gradient(180deg,#170b17,#100710)] p-4 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="write-title" className="m-0 font-display text-[clamp(21px,2.6vw,28px)] font-extrabold tracking-[-0.02em]">
              {writing ? <>Thinking of <span className="text-brand">new ideas</span> now</> : <>Let me think of <span className="text-brand">{WORDS[count]} new ideas</span></>}
            </h2>
            <p className="mt-1.5 mb-0 text-[14px] text-muted">{writing ? "Watch the steps below. On this PC it takes a few minutes; you can leave this screen." : "This is how every idea is made, in three steps."}</p>
          </div>
          {writing && <Button size="sm" variant="quiet" onClick={() => { sessionStorage.setItem("beera.focus", writing.id); location.hash = "jobs"; }}>See its log</Button>}
        </div>
        <Flow job={writing} count={Number(writing?.title.match(/^(\d+) ideas/)?.[1] ?? count)} />
        <div className="flex flex-wrap items-end gap-4 border-t border-line pt-5">
          <Field label="Game" className="min-w-0 flex-[1_1_180px]">
            <Select value={chosen} onChange={(e) => setGame(e.target.value)}>{usable.map((g) => <option key={g.slug} value={g.slug}>{g.profile!.name}</option>)}</Select>
          </Field>
          <div className="flex min-w-0 max-w-full flex-col gap-1.5">
            <span className="text-[12.5px] text-muted">Length</span>
            <Tabs className="flex-wrap rounded-[22px]" label="Length" value={format} onChange={setFormat} options={[["short_30", "Short · 30 s"], ["short_60", "Short · 60 s"], ["long", "Long · 5-10 min"]] as const} />
          </div>
          <div className="flex min-w-0 max-w-full flex-col gap-1.5">
            <span className="text-[12.5px] text-muted">How many</span>
            <Tabs className="flex-wrap rounded-[22px]" label="How many ideas" value={String(count)} onChange={(k) => pickCount(Number(k))}
              options={COUNTS.map((n) => [String(n), String(n), n <= 4 ? "Quick: a few minutes on this PC" : n >= 8 ? "Slow on a PC without a graphics card" : "About 10 minutes on this PC"] as const)} />
          </div>
          <Field label="Trend notes (optional)" className="min-w-0 flex-[2_1_280px]">
            <Input value={trends} onChange={(e) => setTrends(e.target.value)} placeholder="e.g. people love 'one block' challenges this week" />
          </Field>
          <Button variant="primary" className="h-12 px-6" disabled={start.isPending || !chosen || !!writing} onClick={() => start.mutate()}>
            <Sparkles size={17} /> {writing ? "Writing..." : `Write ${count} ideas`}
          </Button>
        </div>
        <ModelBanner />
        {start.error && <ErrorBox error={(start.error as ApiError).error ?? start.error} />}
      </section>

      <section aria-labelledby="list-title" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="list-title" className="m-0 font-display text-[21px] font-bold">Ideas for {name}</h2>
          <Tabs className="flex-wrap rounded-[22px]" label="Which ideas" value={filter} onChange={setFilter} options={tabs} />
        </div>
        {ideas.error && <ErrorBox error={(ideas.error as ApiError).error ?? ideas.error} />}
        {list.length === 0 ? <Empty>{empty[filter]}</Empty> : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,520px),1fr))] gap-4">
            {list.map((i, k) => <IdeaCard key={i.id} idea={i} order={k} />)}
          </div>
        )}
      </section>
    </div>
  );
}
