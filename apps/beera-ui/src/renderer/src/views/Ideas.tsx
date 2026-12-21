// Phase 4: ideas written by the local model (Ollama), checked by the uniqueness gate. Approve one and
// Beera writes its script and makes the video; reject one with a reason and the next batch learns from it.
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Sparkles, Check, X, Clapperboard, AlertTriangle } from "lucide-react";
import type { IdeaRecord, Job, LlmStatus } from "@beera/shared";
import { api, ApiError, queryClient } from "../lib/api";
import { Button, Card, Empty, ErrorBox, Field, Input, Select, Textarea, Orb, cn } from "../components/ui";
import type { GameEntry } from "./Games";

const PILL: Record<string, string> = {
  proposed: "bg-run/15 text-run", duplicate: "bg-warn/15 text-warn", approved: "bg-ok/15 text-accent-soft",
  rejected: "bg-chip text-dim", used: "bg-ok/15 text-accent-soft",
};
const WORD: Record<string, string> = { proposed: "New", duplicate: "Too similar", approved: "Approved", rejected: "Rejected", used: "Made" };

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

function IdeaCard({ idea }: { idea: IdeaRecord }) {
  const [why, setWhy] = useState("");
  const [open, setOpen] = useState(false);
  const act = useMutation({
    mutationFn: (body: { decision: "approve" | "reject"; reason?: string; profile?: string }) => api<IdeaRecord>("POST", `/api/ideas/${idea.id}/decide`, body),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ["ideas"] }); void queryClient.invalidateQueries({ queryKey: ["jobs"] }); },
  });
  const d = idea.draft;
  return (
    <Card className={cn("p-5", idea.status === "duplicate" && "opacity-80")}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("inline-flex h-6 items-center rounded-full px-2.5 text-[11px] font-semibold", PILL[idea.status])}>{WORD[idea.status]}</span>
        <span className="rounded-full bg-chip px-2.5 py-0.5 text-[11px] text-muted">{d.recipe.hook_type.replace("_", " ")} · {d.recipe.structure} · {d.recipe.pacing}</span>
        {idea.similarity !== null && <span className="text-[11px] text-dim">closest match {Math.round(idea.similarity * 100)}%</span>}
      </div>
      <h3 className="mt-3 font-display text-[18px] font-semibold leading-tight">{d.title_lines.join(" ")}</h3>
      <div className="mt-1 text-[13px] text-muted">{d.premise}</div>
      <div className="mt-3 rounded-2xl bg-bg/60 p-3 text-[12.5px]">
        <span className="font-semibold text-accent-soft">First 2 seconds: </span>{d.hook.visual} <span className="font-semibold">"{d.hook.text}"</span>
      </div>
      {idea.reasons.length > 0 && (
        <div className="mt-3 space-y-1 text-[12.5px] text-warn">{idea.reasons.map((r, i) => <div key={i}>{r}</div>)}</div>
      )}
      <button onClick={() => setOpen(!open)} className="mt-3 text-[12.5px] text-accent-soft cursor-pointer">{open ? "Hide" : "Show"} the beats and why it should work</button>
      {open && (
        <div className="mt-2 space-y-1.5 text-[12.5px]">
          {d.beats.map((b, i) => <div key={i}><span className="text-dim">{i + 1}.</span> {b.text} <span className="text-dim">({b.on_screen})</span></div>)}
          <div className="pt-1 text-muted"><span className="text-ink">Why it should work:</span> {d.why_better}</div>
        </div>
      )}
      {(idea.status === "proposed" || idea.status === "duplicate") && (
        <div className="mt-4 flex flex-wrap items-end gap-2">
          <Button variant={idea.status === "proposed" ? "primary" : "secondary"} disabled={act.isPending} onClick={() => act.mutate({ decision: "approve", profile: "test" })}><Clapperboard size={15} /> {idea.status === "proposed" ? "Make this video" : "Make it anyway"}</Button>
          <Input className="w-full sm:w-64" value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Why not? (I learn from it)" />
          <Button variant="danger" disabled={act.isPending || !why.trim()} onClick={() => act.mutate({ decision: "reject", reason: why })}><X size={15} /> Reject</Button>
        </div>
      )}
      {idea.video_job && <div className="mt-3 text-[12.5px]"><Check size={13} className="inline -mt-0.5 text-accent-soft" /> Video job <a href="#jobs" className="text-accent-soft">{idea.video_job}</a></div>}
      {act.error && <div className="mt-3"><ErrorBox error={(act.error as ApiError).error ?? act.error} /></div>}
    </Card>
  );
}

export function Ideas() {
  const games = useQuery({ queryKey: ["games"], queryFn: () => api<GameEntry[]>("GET", "/api/games") });
  const usable = (games.data ?? []).filter((g) => g.profile);
  const [game, setGame] = useState("");
  const chosen = game || usable.find((g) => /minecraft/i.test(g.slug))?.slug || usable[0]?.slug || "";
  const [format, setFormat] = useState("short_30");
  const [trends, setTrends] = useState("");
  const [filter, setFilter] = useState<"open" | "all">("open");
  const ideas = useQuery({ queryKey: ["ideas", chosen], enabled: !!chosen, queryFn: () => api<IdeaRecord[]>("GET", `/api/ideas?game=${chosen}`) });
  const start = useMutation({
    mutationFn: () => api<Job>("POST", "/api/jobs", { game: chosen, kind: "ideas", format, title: `10 ideas for ${chosen}`, options: { trends, count: 10 } }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["jobs"] }),
  });
  const all = ideas.data ?? [];
  const list = filter === "open" ? all.filter((i) => i.status === "proposed" || i.status === "duplicate") : all;
  return (
    <div className="px-4 sm:px-8 pb-10 pt-1 max-w-[1240px] space-y-6">
      <Card className="p-6 bg-[linear-gradient(160deg,#1e0d1d_0%,#160c16_55%)]">
        <div className="flex flex-wrap items-center gap-4 mb-5">
          <Orb size={48} />
          <div className="mr-auto">
            <div className="font-display text-[20px] font-semibold">Let me think of <span className="text-brand">ten new ideas.</span></div>
            <div className="text-[13px] text-muted mt-0.5">I read the game's rules, your notes and the last videos, and I turn away anything too close to what we made.</div>
          </div>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-[1fr_1fr_2fr_auto] items-end gap-3 [&>*:nth-child(n+3)]:max-md:col-span-2">
          <Field label="Game"><Select value={chosen} onChange={(e) => setGame(e.target.value)}>{usable.map((g) => <option key={g.slug} value={g.slug}>{g.profile!.name}</option>)}</Select></Field>
          <Field label="Format"><Select value={format} onChange={(e) => setFormat(e.target.value)}><option value="short_30">Short, 25-35 s</option><option value="short_60">Short, 45-60 s</option><option value="long">Long, 5-10 min</option></Select></Field>
          <Field label="Trend notes (optional)"><Textarea rows={1} value={trends} onChange={(e) => setTrends(e.target.value)} placeholder="e.g. people love 'one block' challenges this week" /></Field>
          <Button size="lg" variant="primary" disabled={start.isPending || !chosen} onClick={() => start.mutate()}><Sparkles size={17} /> Write 10 ideas</Button>
        </div>
        <div className="mt-4"><ModelBanner /></div>
        {start.error && <div className="mt-3"><ErrorBox error={(start.error as ApiError).error ?? start.error} /></div>}
        {start.isSuccess && <div className="mt-3 text-[13px] text-accent-soft">On it. Writing takes a few minutes on this PC; you can watch it on the Videos screen.</div>}
      </Card>
      <div className="flex items-center gap-1 rounded-full border border-line bg-panel/70 p-1 w-fit">
        {(["open", "all"] as const).map((f) => (
          <button key={f} onClick={() => setFilter(f)} className={cn("h-8 rounded-full px-4 text-[13px] cursor-pointer whitespace-nowrap", filter === f ? "bg-brand text-accent-ink font-semibold" : "text-muted hover:text-ink")}>
            {f === "open" ? `Waiting for you (${all.filter((i) => i.status === "proposed" || i.status === "duplicate").length})` : `All ideas (${all.length})`}
          </button>
        ))}
      </div>
      {list.length === 0 ? <Empty>{all.length ? "Every idea has been decided. Write a new batch above." : "No ideas yet for this game. Press the button above and I'll write ten."}</Empty> : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">{list.map((i) => <IdeaCard key={i.id} idea={i} />)}</div>
      )}
    </div>
  );
}
