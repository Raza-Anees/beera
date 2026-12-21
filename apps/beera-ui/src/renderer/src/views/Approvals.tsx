// Phase 3: the approval queue. Watch the finished video (with the platforms' button zones drawn on
// it), read the quality checks and how it differs from the last five, then approve or reject with
// notes. Approving posts nothing: publishing comes in Phase 5, and it asks you first.
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, X, Eye, EyeOff, RotateCcw, FolderOpen } from "lucide-react";
import { problems, type Job, type Settings } from "@beera/shared";
import { api, ApiError, fileUrl, queryClient } from "../lib/api";
import { Button, Card, Empty, ErrorBox, SectionTitle, Textarea, cn } from "../components/ui";

type Report = { passed: boolean; file: string; megabytes: number; profile: string;
  checks: { id?: string; name: string; ok: boolean; detail: string; blame?: string | null }[];
  rework?: { rounds: number; history: { round: number; target: string; checks: string[] }[] };
  // Phase 4: checks that only warn (title and thumbnail unlike earlier videos), and the title it will use
  warnings?: { id: string; name: string; ok: boolean; detail: string }[]; title?: string };
type Compare = { recipe: Record<string, string> | null; labels: Record<string, string>;
  others: { id: string; title: string; finished_at: string | null; review: string; changed: string[]; same: string[]; too_similar: boolean }[] };

const FILTERS = [["pending", "Waiting for you"], ["approved", "Approved"], ["rejected", "Rejected"]] as const;
type Filter = (typeof FILTERS)[number][0];

const STATUS_PILL: Record<string, string> = {
  pending: "bg-run/15 text-run", approved: "bg-ok/15 text-accent-soft", rejected: "bg-warn/15 text-warn", none: "bg-chip text-dim",
};
const STATUS_WORD: Record<string, string> = { pending: "Waiting", approved: "Approved", rejected: "Rejected", none: "" };

function useFile(job: Job, rel: string | null) {
  return useQuery({ queryKey: ["file", job.id, rel], enabled: !!rel, queryFn: () => fileUrl(job.id, rel!), staleTime: 60_000 }).data;
}

function Player({ job, report }: { job: Job; report: Report }) {
  const video = useFile(job, `final/${report.file}`);
  const cover = useFile(job, "final/cover.jpg");
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => api<Settings>("GET", "/api/settings") });
  const [zones, setZones] = useState(true);
  const z = settings.data?.safe_zone ?? { top: 0.06, bottom: 0.25, right: 0.15, left: 0.04 };
  const band = "absolute bg-accent/18 border-accent-soft/70 pointer-events-none";
  return (
    <div className="shrink-0">
      <div className="relative h-[500px] aspect-[9/16] overflow-hidden rounded-3xl border border-line-2 bg-black shadow-[0_30px_70px_-34px_rgb(255_77_157/0.7)]">
        {video ? <video key={video} src={video} poster={cover} controls loop className="h-full w-full object-cover" /> : null}
        {zones && (
          <div aria-hidden="true">
            <div className={cn(band, "inset-x-0 bottom-0 border-t-2 border-dashed")} style={{ height: `${z.bottom * 100}%` }} />
            <div className={cn(band, "top-0 right-0 border-l-2 border-dashed")} style={{ width: `${z.right * 100}%`, bottom: `${z.bottom * 100}%` }} />
            <div className={cn(band, "inset-x-0 top-0 border-b-2 border-dashed")} style={{ height: `${z.top * 100}%`, right: `${z.right * 100}%` }} />
            <span className="absolute left-3 rounded-full bg-black/70 px-2.5 py-1 text-[11px] font-semibold text-accent-soft" style={{ bottom: `calc(${z.bottom * 100}% + 8px)` }}>
              buttons and captions of the app go here
            </span>
          </div>
        )}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <Button size="sm" onClick={() => setZones(!zones)} aria-pressed={zones}>
          {zones ? <EyeOff size={14} /> : <Eye size={14} />} {zones ? "Hide" : "Show"} the button zones
        </Button>
        <Button size="sm" variant="ghost" onClick={() => void window.beera?.openPath(`${job.folder}/final`)}><FolderOpen size={14} /> Final folder</Button>
      </div>
    </div>
  );
}

function Detail({ job }: { job: Job }) {
  const report = useQuery({ queryKey: ["report", job.id], queryFn: () => api<Report>("GET", `/api/jobs/${job.id}/file?path=final/report.json`) });
  const cmp = useQuery({ queryKey: ["compare", job.id], queryFn: () => api<Compare>("GET", `/api/jobs/${job.id}/compare`) });
  const [notes, setNotes] = useState(job.review.notes);
  useEffect(() => setNotes(job.review.notes), [job.id, job.review.notes]);
  const decide = useMutation({
    mutationFn: (decision: "approve" | "reject") => api<Job>("POST", `/api/jobs/${job.id}/review`, { decision, notes }),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ["reviews"] }); void queryClient.invalidateQueries({ queryKey: ["jobs"] }); },
  });
  const r = report.data;
  if (report.error) return <ErrorBox error={(report.error as ApiError).error ?? report.error} />;
  if (!r) return <Card className="p-6 text-dim">Loading...</Card>;
  const failed = r.checks.filter((c) => !c.ok).length;

  return (
    <Card className="p-6">
      <div className="flex flex-wrap items-start gap-6">
        <Player job={job} report={r} />
        <div className="min-w-0 sm:min-w-[300px] flex-1 space-y-6">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className={cn("inline-flex h-6 items-center rounded-full px-2.5 text-[11px] font-semibold", STATUS_PILL[job.review.status])}>{STATUS_WORD[job.review.status]}</span>
              <span className="text-[12px] text-dim">{job.game_slug} · {job.format.replace("_", " ")} · {r.profile} quality · {r.megabytes} MB</span>
            </div>
            <h2 className="mt-2 font-display text-[24px] font-semibold leading-tight">{job.title}</h2>
            <p className="mt-1 text-[13px] text-muted">
              {failed === 0 ? <span className="text-brand font-semibold">Every quality check passed</span> : <span className="text-bad">{failed} check(s) failed</span>}
              {r.rework && r.rework.rounds > 0 ? ` after ${r.rework.rounds} re-run${r.rework.rounds > 1 ? "s" : ""}.` : " on the first try."}
            </p>
          </div>

          {r.rework && r.rework.history.length > 0 && (
            <div className="rounded-2xl border border-line bg-bg/50 p-4">
              <div className="mb-2 flex items-center gap-2 text-[13px] font-semibold"><RotateCcw size={14} className="text-accent-soft" /> What I fixed on my own</div>
              {r.rework.history.map((h) => (
                <div key={h.round} className="text-[12.5px] text-muted">
                  Re-run {h.round}: the checks found <span className="text-ink">{problems(h.checks)}</span>, so I ran the <span className="text-ink">{h.target}</span> stage again.
                </div>
              ))}
            </div>
          )}

          <div>
            <SectionTitle>Quality checks</SectionTitle>
            <div className="space-y-2 text-[12.5px]">
              {r.checks.map((c) => (
                <div key={c.name} className="flex items-start gap-2.5">
                  <span className={cn("mt-0.5 inline-flex h-5 w-12 shrink-0 items-center justify-center rounded-full text-[10.5px] font-semibold", c.ok ? "bg-ok/15 text-accent-soft" : "bg-bad/15 text-bad")}>{c.ok ? "Pass" : "Fail"}</span>
                  <span className="min-w-0"><span className="block">{c.name}</span><span className="block text-[11.5px] text-dim">{c.detail}</span></span>
                </div>
              ))}
            </div>
          </div>

          {(r.warnings?.length ?? 0) > 0 && (
            <div>
              <SectionTitle>Before posting</SectionTitle>
              {r.title && <div className="mb-2 text-[12.5px] text-muted">Title: <span className="text-ink">{r.title}</span></div>}
              <div className="space-y-2 text-[12.5px]">
                {r.warnings!.map((w) => (
                  <div key={w.id} className="flex items-start gap-2.5">
                    <span className={cn("mt-0.5 inline-flex h-5 w-12 shrink-0 items-center justify-center rounded-full text-[10.5px] font-semibold", w.ok ? "bg-ok/15 text-accent-soft" : "bg-warn/15 text-warn")}>{w.ok ? "Pass" : "Look"}</span>
                    <span className="min-w-0"><span className="block">{w.name}</span><span className="block text-[11.5px] text-dim">{w.detail}</span></span>
                  </div>
                ))}
              </div>
              {r.warnings!.some((w) => !w.ok) && <div className="mt-2 text-[11.5px] text-warn">These only warn. You decide whether it is different enough.</div>}
            </div>
          )}

          {cmp.data?.recipe && (
            <div>
              <SectionTitle>{cmp.data.others.length === 1 ? "How it differs from the last video" : `How it differs from the last ${cmp.data.others.length || ""} videos`}</SectionTitle>
              <div className="mb-3 flex flex-wrap gap-1.5">
                {Object.entries(cmp.data.recipe).map(([k, v]) => (
                  <span key={k} className="rounded-full bg-chip px-2.5 py-1 text-[11.5px] text-soft"><span className="text-dim">{cmp.data!.labels[k] ?? k}:</span> {v}</span>
                ))}
              </div>
              {cmp.data.others.length === 0 ? <div className="text-[12.5px] text-dim">This is the first finished video for this game, so there is nothing to compare yet.</div> : (
                <table className="w-full text-[12.5px]">
                  <thead><tr className="text-left text-dim"><th className="pb-1.5 font-medium">Earlier video</th><th className="pb-1.5 font-medium">Changed</th><th className="pb-1.5 font-medium">Same as before</th></tr></thead>
                  <tbody>
                    {cmp.data.others.map((o) => (
                      <tr key={o.id} className="border-t border-line align-top">
                        <td className="py-2 pr-3"><div className="font-semibold">{o.title}</div><div className="text-[11px] text-dim">{o.id}</div></td>
                        <td className="py-2 pr-3"><span className={o.too_similar ? "text-warn" : "text-accent-soft"}>{o.changed.length} of {o.changed.length + o.same.length}</span>{o.too_similar && <div className="text-[11px] text-warn">fewer than 3 changes: too similar</div>}</td>
                        <td className="py-2 text-dim">{o.same.map((k) => cmp.data!.labels[k] ?? k).join(", ") || "nothing"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          <div>
            <SectionTitle>Your notes</SectionTitle>
            <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)}
              placeholder="What to keep or change next time, e.g. 'the hook is slow: show Gary in the first second'. I read these before writing the next ideas." />
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <Button size="lg" variant="primary" disabled={decide.isPending || failed > 0} onClick={() => decide.mutate("approve")}>
                <Check size={17} /> Approve
              </Button>
              <Button size="lg" variant="danger" disabled={decide.isPending || !notes.trim()} onClick={() => decide.mutate("reject")} title={notes.trim() ? "" : "Write why first"}>
                <X size={17} /> Reject
              </Button>
              <span className="text-[12px] text-dim">Approving posts nothing. Publishing comes in Phase 5, and it asks you first.</span>
            </div>
            {decide.error && <div className="mt-3"><ErrorBox error={(decide.error as ApiError).error ?? decide.error} /></div>}
          </div>
        </div>
      </div>
    </Card>
  );
}

function Row({ job, active, onClick }: { job: Job; active: boolean; onClick: () => void }) {
  const cover = useFile(job, "final/cover.jpg");
  return (
    <button onClick={onClick} className={cn("flex w-full items-center gap-3 rounded-2xl p-2.5 text-left cursor-pointer", active ? "bg-brand-soft shadow-[inset_0_0_0_1px_rgb(255_140_198/0.28)]" : "hover:bg-panel-2")}>
      {cover ? <img src={cover} alt="" className="h-16 aspect-[9/16] rounded-lg object-cover bg-panel-2" /> : <div className="h-16 aspect-[9/16] rounded-lg bg-panel-2" />}
      <div className="min-w-0">
        <div className="truncate font-semibold">{job.title}</div>
        <div className="text-[11.5px] text-dim">{job.finished_at ? new Date(job.finished_at).toLocaleString() : ""}</div>
        <span className={cn("mt-1 inline-flex h-5 items-center rounded-full px-2 text-[10.5px] font-semibold", STATUS_PILL[job.review.status])}>{STATUS_WORD[job.review.status]}</span>
      </div>
    </button>
  );
}

export function Approvals() {
  const [filter, setFilter] = useState<Filter>("pending");
  const list = useQuery({ queryKey: ["reviews", filter], queryFn: () => api<Job[]>("GET", `/api/reviews?status=${filter}`) });
  const [chosen, setChosen] = useState<string | null>(null);
  const jobs = list.data ?? [];
  const job = jobs.find((j) => j.id === chosen) ?? jobs[0] ?? null;
  return (
    <div className="px-4 sm:px-8 pb-10 pt-1 max-w-[1400px]">
      <div role="tablist" className="mb-5 inline-flex rounded-full border border-line bg-panel p-1">
        {FILTERS.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={filter === k} onClick={() => { setFilter(k); setChosen(null); }}
            className={cn("h-9 rounded-full px-4 text-[13px] cursor-pointer", filter === k ? "bg-brand text-accent-ink font-semibold" : "text-muted hover:text-ink")}>
            {label}
          </button>
        ))}
      </div>
      {list.error && <ErrorBox error={(list.error as ApiError).error ?? list.error} />}
      {jobs.length === 0 ? (
        <Empty action={filter === "pending" ? <a href="#jobs" className="rounded-full border border-accent/45 px-4 py-2 text-[13px] font-semibold text-accent-soft no-underline hover:bg-accent/10">Make a video</a> : undefined}>{filter === "pending" ? "Nothing is waiting for you. A video comes here once it is finished and every quality check has passed." : `No ${filter} videos yet.`}</Empty>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[240px_minmax(0,1fr)] gap-5 items-start">
          <Card className="p-3 space-y-1">{jobs.map((j) => <Row key={j.id} job={j} active={job?.id === j.id} onClick={() => setChosen(j.id)} />)}</Card>
          {job && <Detail key={job.id} job={job} />}
        </div>
      )}
    </div>
  );
}
