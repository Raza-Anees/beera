// Phase 6: how published videos did. The retention curve with every shot drawn under it, the drops named by
// the shot and line on screen, the score against the channel, what each recipe choice earns, and the
// suggestions the next ideas batch gets. Numbers come from YouTube Studio exports until Phase 5 connects the accounts.
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Upload, TrendingDown, Lightbulb, FileText } from "lucide-react";
import type { Job } from "@beera/shared";
import { api, ApiError, queryClient } from "../lib/api";
import { Button, Card, Empty, ErrorBox, Field, Select, SectionTitle, Textarea, cn } from "../components/ui";
import type { GameEntry } from "./Games";

type Shot = { start: number; end: number; beat: number; camera: string; subject: string; action: string; time: string };
type Drop = { start: number; end: number; loss: number; kind: string; at: number; shot: number; camera: string; line: string | null; label: string | null; text: string };
type Analysis = {
  job: string; title: string; created_at: string; platform: string; age: string | null; source: string | null;
  totals: Record<string, number> | null; retention: { x: number; y: number }[] | null; duration: number;
  z: Record<string, number>; score: number | null; baseline: number; drops: Drop[]; recipe: Record<string, string>;
  timeline: { durationSeconds: number; shots: Shot[]; sentences: { i: number; text: string; start: number; end: number; label?: string | null }[] } | null;
};
type Overview = {
  videos: Analysis[]; recipe: { dimension: string; value: string; n: number; mean: number }[];
  suggestions: { dimension: string; value: string; mode: string; n: number; mean: number | null }[];
  findings: string[]; file: string;
};

const sigma = (v: number | null | undefined) => (v === null || v === undefined ? "–" : `${v > 0 ? "+" : ""}${v.toFixed(1)}σ`);
const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
const TOTAL: Record<string, string> = {
  views: "Views", avg_view_duration_s: "Average watch time", avg_pct_viewed: "Average % viewed", likes: "Likes", shares: "Shares",
  comments: "Comments", subscribers: "Subscribers", impressions: "Impressions", ctr: "Click-through",
};
const LABEL: Record<string, string> = { avg_pct_viewed: "Average % viewed", avg_view_duration_s: "Average watch time", shares_per_view: "Shares per view" };

function Chart({ a }: { a: Analysis }) {
  const W = 820, H = 270, L = 44, R = 12, T = 34, B = 26;
  const d = a.duration || 30;
  const X = (t: number) => L + (t / d) * (W - L - R);
  const Y = (y: number) => T + (1 - Math.max(0, Math.min(1.05, y)) / 1.05) * (H - T - B);
  const shots = a.timeline?.shots ?? [];
  const pts = a.retention ?? [];
  const line = pts.map((p, i) => `${i ? "L" : "M"}${X(p.x * d).toFixed(1)},${Y(p.y).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Retention curve with the shots under it">
      <defs>
        <linearGradient id="rc" x1="0" x2="1"><stop offset="0" stopColor="#ff4d9d" /><stop offset="1" stopColor="#b866ff" /></linearGradient>
        <linearGradient id="rf" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#ff4d9d" stopOpacity="0.22" /><stop offset="1" stopColor="#ff4d9d" stopOpacity="0" /></linearGradient>
      </defs>
      {shots.map((s, i) => (
        <g key={i}>
          <rect x={X(s.start)} y={T} width={Math.max(0, X(s.end) - X(s.start))} height={H - T - B} fill={i % 2 ? "#1e1020" : "#160c16"} />
          <line x1={X(s.start)} x2={X(s.start)} y1={T - 6} y2={H - B} stroke="#3a2036" />
          {X(s.end) - X(s.start) > 34 && <text x={X(s.start) + 4} y={T - 10} fontSize="10" fill="#a38a9c">{i + 1} {s.camera.replace("_", " ")}</text>}
        </g>
      ))}
      {[0, 0.25, 0.5, 0.75, 1].map((g) => (
        <g key={g}>
          <line x1={L} x2={W - R} y1={Y(g)} y2={Y(g)} stroke="#2a1828" strokeDasharray="3 4" />
          <text x={L - 8} y={Y(g) + 3} fontSize="10" textAnchor="end" fill="#a38a9c">{Math.round(g * 100)}%</text>
        </g>
      ))}
      {a.drops.map((p, i) => (
        <g key={i}>
          <rect x={X(p.start)} y={T} width={Math.max(3, X(p.end) - X(p.start))} height={H - T - B} fill="#ff9f5a" opacity="0.16" />
          <circle cx={X(p.at)} cy={T + 12} r="9" fill="#ff9f5a" />
          <text x={X(p.at)} y={T + 15.5} fontSize="10.5" fontWeight="700" textAnchor="middle" fill="#1a0612">{i + 1}</text>
        </g>
      ))}
      {pts.length > 1 && <path d={`${line} L${X(d)},${Y(0)} L${X(0)},${Y(0)} Z`} fill="url(#rf)" />}
      {pts.length > 1 && <path d={line} fill="none" stroke="url(#rc)" strokeWidth="2.5" strokeLinejoin="round" />}
      {[0, d / 4, d / 2, (3 * d) / 4, d].map((t) => <text key={t} x={X(t)} y={H - 8} fontSize="10" textAnchor="middle" fill="#a38a9c">{clock(t)}</text>)}
    </svg>
  );
}

function ImportBox({ job }: { job: string }) {
  const [platform, setPlatform] = useState("youtube");
  const [age, setAge] = useState("7d");
  const [totals, setTotals] = useState("");
  const [retention, setRetention] = useState("");
  const save = useMutation({
    mutationFn: () => api<Analysis>("POST", `/api/jobs/${job}/metrics`, { platform, age, totals_csv: totals, retention_csv: retention }),
    onSuccess: () => { setTotals(""); setRetention(""); void queryClient.invalidateQueries({ queryKey: ["analytics"] }); },
  });
  const file = (set: (s: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) void f.text().then(set);
  };
  return (
    <Card className="p-5">
      <SectionTitle>Add its numbers</SectionTitle>
      <div className="text-[12.5px] text-muted mb-3">In YouTube Studio, open the video, then Analytics, Advanced mode, Export: the Totals file and the Audience retention file. Choose them here or paste them.</div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Platform"><Select value={platform} onChange={(e) => setPlatform(e.target.value)}><option value="youtube">YouTube</option><option value="instagram">Instagram</option><option value="facebook">Facebook</option></Select></Field>
        <Field label="Time after posting"><Select value={age} onChange={(e) => setAge(e.target.value)}>{["1h", "24h", "72h", "7d", "28d"].map((a) => <option key={a} value={a}>{a === "7d" ? "7 days (final score)" : a === "24h" ? "24 hours (early signal)" : a}</option>)}</Select></Field>
        <Field label="Totals (CSV)"><Textarea rows={3} value={totals} onChange={(e) => setTotals(e.target.value)} placeholder={"Views,1520\nAverage percentage viewed,63.4\nShares,12"} /><input type="file" accept=".csv,.txt" onChange={file(setTotals)} className="mt-1 block w-full max-w-full text-[11.5px] text-dim" /></Field>
        <Field label="Audience retention (CSV)"><Textarea rows={3} value={retention} onChange={(e) => setRetention(e.target.value)} placeholder={"Video position (%),Absolute audience retention (%)\n0,100\n10,82"} /><input type="file" accept=".csv,.txt" onChange={file(setRetention)} className="mt-1 block w-full max-w-full text-[11.5px] text-dim" /></Field>
      </div>
      <Button className="mt-3" variant="primary" disabled={save.isPending || (!totals.trim() && !retention.trim())} onClick={() => save.mutate()}><Upload size={14} /> Add the numbers</Button>
      {save.error && <div className="mt-2"><ErrorBox error={(save.error as ApiError).error ?? save.error} /></div>}
    </Card>
  );
}

function Detail({ id }: { id: string }) {
  const q = useQuery({ queryKey: ["analytics", "job", id], queryFn: () => api<Analysis>("GET", `/api/jobs/${id}/analytics`) });
  if (q.error) return <ErrorBox error={(q.error as ApiError).error ?? q.error} />;
  const a = q.data;
  if (!a) return <div className="text-dim p-4">Loading...</div>;
  return (
    <div className="space-y-5">
      <Card className="p-6">
        <div className="flex flex-wrap items-baseline gap-3">
          <h2 className="font-display text-[20px] font-semibold mr-auto">{a.title}</h2>
          {a.score !== null ? <span className={cn("rounded-full px-3 py-1 text-[12.5px] font-semibold", a.score >= 0 ? "bg-ok/15 text-accent-soft" : "bg-bad/15 text-bad")}>{sigma(a.score)} against the channel</span>
            : <span className="rounded-full bg-chip px-3 py-1 text-[12px] text-dim">{a.totals ? `a score needs 3 other videos with numbers (${a.baseline} so far)` : "no numbers yet"}</span>}
        </div>
        {a.totals && (
          <div className="mt-3 flex flex-wrap gap-2 text-[12px]">
            {Object.entries(a.totals).map(([k, v]) => <span key={k} className="rounded-full bg-chip px-2.5 py-1 text-muted">{TOTAL[k] ?? k.replace(/_/g, " ")}: <span className="text-ink">{k === "avg_view_duration_s" ? `${v}s` : k.includes("pct") || k === "ctr" ? `${v}%` : v}</span></span>)}
            {Object.entries(a.z).map(([k, v]) => <span key={k} className="rounded-full bg-brand-soft px-2.5 py-1 text-soft">{LABEL[k] ?? k}: <span className="text-ink">{sigma(v)}</span></span>)}
            <span className="rounded-full px-2.5 py-1 text-dim">{a.platform}, {a.age}, {a.source}</span>
          </div>
        )}
        <div className="mt-4">{a.retention ? <Chart a={a} /> : <Empty>No retention curve yet. Add the Audience retention export below.</Empty>}</div>
        {a.drops.length > 0 && (
          <div className="mt-4 space-y-2">
            <div className="flex items-center gap-2 text-[13px] font-semibold"><TrendingDown size={15} className="text-bad" /> Where viewers left, and what was on screen</div>
            {a.drops.map((p, i) => (
              <div key={i} className="flex items-start gap-2.5 text-[12.5px]">
                <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-bad text-[10.5px] font-bold text-accent-ink">{i + 1}</span>
                <span>{p.text}{p.kind !== "middle" && <span className="ml-1 text-dim">({p.kind === "hook" ? "the hook" : "the ending"})</span>}</span>
              </div>
            ))}
          </div>
        )}
        {a.retention && a.drops.length === 0 && <div className="mt-3 text-[12.5px] text-muted">No sharp drops: viewers left slowly and evenly.</div>}
      </Card>
      <ImportBox job={id} />
    </div>
  );
}

export function Analytics() {
  const games = useQuery({ queryKey: ["games"], queryFn: () => api<GameEntry[]>("GET", "/api/games") });
  const usable = (games.data ?? []).filter((g) => g.profile);
  const [game, setGame] = useState("");
  const chosen = game || usable.find((g) => /minecraft/i.test(g.slug))?.slug || usable[0]?.slug || "";
  const jobs = useQuery({ queryKey: ["jobs", "analytics", chosen], enabled: !!chosen, queryFn: () => api<Job[]>("GET", `/api/jobs?game=${chosen}&limit=200`) });
  const ov = useQuery({ queryKey: ["analytics", "overview", chosen], enabled: !!chosen, queryFn: () => api<Overview>("GET", `/api/analytics?game=${chosen}`) });
  const done = (jobs.data ?? []).filter((j) => j.kind === "video" && j.status === "done");
  const [pick, setPick] = useState("");
  const sel = pick || ov.data?.videos[0]?.job || done[0]?.id || "";
  const scoreOf = (id: string) => ov.data?.videos.find((v) => v.job === id);
  return (
    <div className="px-4 sm:px-8 pb-10 pt-1 max-w-[1300px] space-y-6">
      <div className="flex items-end gap-3">
        <Field label="Game" className="w-56"><Select value={chosen} onChange={(e) => setGame(e.target.value)}>{usable.map((g) => <option key={g.slug} value={g.slug}>{g.profile!.name}</option>)}</Select></Field>
        <div className="pb-2 text-[12.5px] text-muted">Numbers come from YouTube Studio exports for now. Once the accounts are connected (Phase 5) I fetch them myself at 1 h, 24 h, 3 days, 7 days and 28 days.</div>
      </div>
      {ov.error && <ErrorBox error={(ov.error as ApiError).error ?? ov.error} />}
      <div className="grid grid-cols-1 lg:grid-cols-[260px_minmax(0,1fr)] gap-6 items-start">
        <Card className="p-3 space-y-1">
          {done.length === 0 && <Empty>No finished videos yet. Once one is made, it shows up here.</Empty>}
          {done.map((j) => {
            const s = scoreOf(j.id);
            return (
              <button key={j.id} onClick={() => setPick(j.id)} className={cn("w-full rounded-2xl px-3 py-2.5 text-left cursor-pointer", sel === j.id ? "bg-brand-soft shadow-[inset_0_0_0_1px_rgb(255_140_198/0.28)]" : "hover:bg-accent/8")}>
                <div className="text-[13px] font-semibold truncate">{j.title}</div>
                <div className="text-[11.5px] text-dim">{new Date(j.created_at).toLocaleDateString()} · {s ? (s.score !== null ? sigma(s.score) : "numbers in") : "no numbers"}{s?.drops.length ? ` · ${s.drops.length} drop${s.drops.length > 1 ? "s" : ""}` : ""}</div>
              </button>
            );
          })}
        </Card>
        {sel ? <Detail id={sel} /> : <Empty>Pick a finished video on the left to add its YouTube numbers.</Empty>}
      </div>
      {ov.data && (
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-6 items-start">
          <Card className="p-6">
            <SectionTitle>What each choice earns</SectionTitle>
            {ov.data.recipe.length === 0 ? <div className="text-[12.5px] text-dim">Scores appear once 4 videos have numbers (each is compared with the other 3 or more).</div> : (
              <table className="w-full text-[12.5px]"><thead><tr className="text-left text-dim"><th className="pb-2 font-normal">Choice</th><th className="pb-2 font-normal">Videos</th><th className="pb-2 font-normal">Average score</th></tr></thead>
                <tbody>{ov.data.recipe.map((r) => (
                  <tr key={r.dimension + r.value} className="border-t border-line"><td className="py-1.5"><span className="text-dim">{r.dimension.replace(/_/g, " ")}:</span> {r.value.replace(/_/g, " ")}</td><td>{r.n}</td>
                    <td className={r.mean >= 0 ? "text-accent-soft" : "text-bad"}>{sigma(r.mean)}</td></tr>
                ))}</tbody></table>
            )}
          </Card>
          <Card className="p-6 space-y-4">
            <div>
              <SectionTitle>For the next batch of ideas</SectionTitle>
              <div className="flex flex-wrap gap-2">{ov.data.suggestions.map((s) => (
                <span key={s.dimension} className={cn("rounded-full px-2.5 py-1 text-[12px]", s.mode === "exploit" ? "bg-brand-soft text-ink" : "bg-chip text-muted")} title={s.mode === "exploit" ? `best so far (n=${s.n})` : "worth testing"}>
                  {s.dimension.replace(/_/g, " ")}: <span className="font-semibold">{s.value.replace(/_/g, " ")}</span> <span className="text-dim">{s.mode === "exploit" ? "best" : s.n ? "test" : "untested"}</span>
                </span>
              ))}</div>
              <div className="mt-2 text-[11.5px] text-dim">{ov.data.suggestions.some((s) => s.mode === "exploit") ? "About 7 in 10 choices use what scored best; the rest try something less tested." : "Nothing is scored yet, so every choice is a test for now."}</div>
            </div>
            <div>
              <div className="flex items-center gap-2 text-[13px] font-semibold mb-2"><Lightbulb size={15} className="text-accent-soft" /> What we have learned</div>
              {ov.data.findings.length ? ov.data.findings.map((f, i) => <div key={i} className="text-[12.5px]">· {f}</div>) : <div className="text-[12.5px] text-dim">Nothing yet. Findings need scored videos (4 or more with numbers), and at least 2 of them sharing a choice.</div>}
            </div>
            <div className="flex items-start gap-2 text-[11.5px] text-dim min-w-0"><FileText size={13} className="mt-0.5 shrink-0" /> <span className="min-w-0"><span className="break-all">{ov.data.file}</span>. You can edit it: anything under "Your notes" stays as you wrote it, and the idea writer reads all of it.</span></div>
          </Card>
        </div>
      )}
    </div>
  );
}
