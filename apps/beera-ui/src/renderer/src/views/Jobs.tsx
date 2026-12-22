import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Play, RotateCcw, Square, FolderOpen, Film } from "lucide-react";
import { PIPELINE, problems, type Job, type Stage } from "@beera/shared";
import { api, ApiError, fileUrl, queryClient, useLink } from "../lib/api";
import { NewVideo } from "./NewVideo";
import type { GameEntry } from "./Games";
import { Button, Card, Empty, ErrorBox, Field, Input, Select, SectionTitle, StatusBadge, Tabs, Orb, cn } from "../components/ui";

const SEG = {
  done: "bg-brand", running: "bg-run", queued: "bg-wait", waiting: "bg-wait/50",
  failed: "bg-bad", cancelled: "bg-wait/60", skipped: "bg-wait/60",
} as const;

const ago = (iso: string | null) => {
  if (!iso) return "";
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : new Date(iso).toLocaleString();
};

function NewPractice({ games }: { games: GameEntry[] }) {
  const usable = games.filter((g) => g.profile);
  const [game, setGame] = useState("");
  const [seconds, setSeconds] = useState(40);
  const [failOnce, setFailOnce] = useState("");
  const chosen = game || usable[0]?.slug || "";
  const start = useMutation({
    mutationFn: () => api<Job>("POST", "/api/jobs", { game: chosen, title: `Practice job (${seconds}s)`, options: { seconds, fail_once: failOnce } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["jobs"] }),
  });
  return (
    <div>
      {usable.length === 0 ? (
        <Empty>
          Add a game first, in <a href="#games" className="text-accent">Games</a>.
        </Empty>
      ) : (
        <div className="flex items-end gap-3 flex-wrap">
          <Field label="Game" className="w-full sm:w-56">
            <Select value={chosen} onChange={(e) => setGame(e.target.value)}>
              {usable.map((g) => <option key={g.slug} value={g.slug}>{g.profile!.name}</option>)}
            </Select>
          </Field>
          <Field label="Practice length (seconds)" className="w-full sm:w-44">
            <Input type="number" min={2} max={600} value={seconds} onChange={(e) => setSeconds(Number(e.target.value))} />
          </Field>
          <Field label="Fail once in (to see a retry)" className="w-full sm:w-56">
            <Select value={failOnce} onChange={(e) => setFailOnce(e.target.value)}>
              <option value="">no failure</option>
              {PIPELINE.map((d) => <option key={d.name} value={d.name}>{d.title}</option>)}
            </Select>
          </Field>
          <Button variant="primary" onClick={() => start.mutate()} disabled={start.isPending || !chosen}>
            <Play size={14} /> Start job
          </Button>
        </div>
      )}
      {start.error && <div className="mt-3"><ErrorBox error={(start.error as ApiError).error ?? start.error} /></div>}
      <p className="mt-3 text-[12px] text-dim/80">
        Practice stages pretend to work and save a checkpoint each step. Stop the core from the tray partway
        through, start it again, and the job carries on from where it stopped.
      </p>
    </div>
  );
}

function NewJob({ games }: { games: GameEntry[] }) {
  const [tab, setTab] = useState<"video" | "practice">("video");
  const tabs = [["video", "Make a video from an idea"], ["practice", "Practice job"]] as const;
  return (
    <Card className="p-4 sm:p-6 bg-[linear-gradient(160deg,#1e0d1d_0%,#160c16_55%)] border-[#2e1a2c]">
      <div className="flex flex-wrap items-center gap-4 mb-5">
        <Orb size={48} className="max-sm:hidden" />
        <div className="mr-auto min-w-0">
          <div className="font-display text-[20px] font-semibold">Hi, I'm Beera. <span className="text-brand">What should we make today?</span></div>
          <div className="text-[13px] text-muted mt-0.5">Write the beats, and I'll do the voice, the scene, the render, the edit and the checks.</div>
        </div>
        <Tabs label="What to make" value={tab} onChange={setTab} options={tabs} />
      </div>
      {tab === "video" ? <NewVideo games={games} /> : <NewPractice games={games} />}
    </Card>
  );
}

type Report = { passed: boolean; file: string; megabytes: number; profile: string; checks: { name: string; ok: boolean; detail: string }[] };

function Thumb({ job, rel, className }: { job: Job; rel: string; className: string }) {
  const url = useQuery({ queryKey: ["file", job.id, rel], queryFn: () => fileUrl(job.id, rel), staleTime: 60_000 });
  return url.data ? <img src={url.data} className={className} /> : <div className={className} />;
}

function VideoResult({ job }: { job: Job }) {
  const report = useQuery({ queryKey: ["report", job.id], queryFn: () => api<Report>("GET", `/api/jobs/${job.id}/file?path=final/report.json`) });
  const video = useQuery({ queryKey: ["file", job.id, "video", report.data?.file], enabled: !!report.data, queryFn: () => fileUrl(job.id, `final/${report.data!.file}`) });
  const [play, setPlay] = useState(false);
  if (!report.data) return null;
  const r = report.data;
  return (
    <div className="mt-4 flex flex-wrap gap-4 items-start rounded-3xl bg-bg/50 p-4">
      {play && video.data ? (
        <video src={video.data} controls autoPlay className="h-[320px] max-w-full rounded-2xl border border-line-2 bg-black" />
      ) : (
        <button title="Play the final video" onClick={() => setPlay(true)} className="relative">
          <Thumb job={job} rel="final/cover.jpg" className="h-[320px] aspect-[9/16] rounded-2xl border border-line-2 object-cover bg-panel-2 shadow-[0_30px_60px_-30px_rgb(255_77_157/0.6)]" />
          <span className="absolute inset-0 grid place-items-center"><span className="grid h-14 w-14 place-items-center rounded-full bg-brand glow"><Play size={24} className="text-accent-ink ml-0.5" fill="currentColor" /></span></span>
        </button>
      )}
      <Thumb job={job} rel="final/thumbnail.jpg" className="h-[120px] aspect-video rounded-2xl border border-line-2 object-cover bg-panel-2" />
      <div className="text-[12.5px] space-y-1 min-w-[min(100%,300px)] flex-1">
        <div className="font-display font-semibold text-[15px] mb-2">
          {r.passed ? <span className="text-brand">Every final check passed</span> : <span className="text-bad">Some final checks failed</span>}
          <span className="text-dim font-normal"> · {r.file} · {r.megabytes} MB · {r.profile} quality</span>
        </div>
        {r.checks.map((c) => (
          <div key={c.name} className="flex items-center gap-2">
            <span className={cn("inline-flex h-5 w-12 shrink-0 items-center justify-center rounded-full text-[10.5px] font-semibold", c.ok ? "bg-ok/15 text-accent-soft" : "bg-bad/15 text-bad")}>{c.ok ? "Pass" : "Fail"}</span>
            <span className="w-32 sm:w-52 shrink-0 truncate">{c.name}</span>
            <span className="text-dim truncate">{c.detail}</span>
          </div>
        ))}
        <div className="pt-2">
          <Button size="sm" onClick={() => void window.beera?.openPath(`${job.folder}/final`)}><Film size={13} /> Open the final folder</Button>
        </div>
      </div>
    </div>
  );
}

function StageStrip({ job, selected, onSelect }: { job: Job; selected: number | null; onSelect: (idx: number) => void }) {
  return (
    <ol aria-label="Stages" className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(118px,1fr))] gap-x-2 gap-y-3 p-0">
      {job.stages.map((s) => {
        const fill = s.status === "running" ? Math.max(6, s.progress * 100) : s.status === "waiting" ? 0 : 100;
        return (
          <li key={s.id}>
            <button type="button" onClick={() => onSelect(s.idx)} aria-pressed={selected === s.idx}
              title={`${s.title}: ${s.status}${s.note ? ` (${s.note})` : ""}. Click for its log.`}
              className={cn("group w-full cursor-pointer rounded-lg pb-1 text-left outline-offset-2", selected === s.idx && "outline-2 outline-accent-soft")}>
              <span className="block h-1.5 overflow-hidden rounded-full bg-chip">
                <span className={cn("block h-full rounded-full transition-[width] duration-300", SEG[s.status], s.status === "running" && "animate-pulse")} style={{ width: `${fill}%` }} />
              </span>
              <span className={cn("mt-1.5 flex items-center gap-1.5 text-[11.5px] leading-tight", s.status === "waiting" ? "text-dim" : "text-soft", "group-hover:text-ink")}>
                <span className="tabular-nums text-dim">{s.idx + 1}</span>
                <span className="truncate">{s.title}</span>
                {s.status === "failed" && <span className="text-bad">!</span>}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function StageDetail({ job, stage }: { job: Job; stage: Stage }) {
  const key = `${job.id}:${stage.idx}`;
  const live = useLink((s) => s.logs[key]);
  const log = useQuery({
    queryKey: ["log", key],
    queryFn: () => api<{ file: string; text: string }>("GET", `/api/jobs/${job.id}/stages/${stage.idx}/log`),
  });
  // reload the full log when the stage changes state; live lines fill in between
  useEffect(() => { void log.refetch(); }, [stage.status, stage.attempts]); // eslint-disable-line react-hooks/exhaustive-deps
  const text = useMemo(() => {
    const base = log.data?.text ?? "";
    const extra = (live ?? []).filter((l) => !base.includes(l)).join("\n");
    return (base + (extra ? `${extra}\n` : "")).trimEnd();
  }, [log.data, live]);
  const box = useRef<HTMLPreElement>(null);
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }); }, [text]);

  const retry = useMutation({
    mutationFn: () => api<Job>("POST", `/api/jobs/${job.id}/retry`, { idx: stage.idx }),
  });
  const before = job.stages.filter((s) => s.idx < stage.idx).every((s) => s.status === "done");
  const canRetry = !["queued", "running"].includes(job.status) && before;

  return (
    <div className="mt-4 rounded-2xl border border-line bg-bg/60 p-4">
      <div className="flex items-center gap-3 flex-wrap text-[12px]">
        <span className="text-[13px] font-semibold">{stage.idx + 1}. {stage.title}</span>
        <StatusBadge status={stage.status} />
        <span className="text-dim uppercase">{stage.pool} pool</span>
        <span className="text-dim">try {stage.attempts} of {stage.max_attempts}</span>
        {stage.resumes > 0 && <span className="text-run">resumed {stage.resumes}x after an interruption</span>}
        {stage.note && <span className="text-dim">{stage.note}</span>}
        <span className="ml-auto" />
        {canRetry && (
          <Button size="sm" onClick={() => retry.mutate()} disabled={retry.isPending}>
            <RotateCcw size={13} /> Run again from this stage
          </Button>
        )}
      </div>
      {stage.error && <div className="mt-2"><ErrorBox error={stage.error} /></div>}
      {retry.error && <div className="mt-2"><ErrorBox error={(retry.error as ApiError).error} /></div>}
      <pre ref={box} className="mt-3 max-h-56 overflow-auto rounded-xl bg-[#08040a] p-3 font-mono text-[11.5px] leading-relaxed text-muted whitespace-pre-wrap">
        {text || "No log yet."}
      </pre>
    </div>
  );
}

function JobCard({ job }: { job: Job }) {
  const active = job.stages.find((s) => s.status === "running") ?? job.stages.find((s) => s.status === "failed");
  const [selected, setSelected] = useState<number | null>(null);
  const shown = job.stages.find((s) => s.idx === selected) ?? null;
  const cancel = useMutation({ mutationFn: () => api("POST", `/api/jobs/${job.id}/cancel`) });
  const retry = useMutation({ mutationFn: () => api("POST", `/api/jobs/${job.id}/retry`, {}) });
  const doneCount = job.stages.filter((s) => s.status === "done").length;

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <StatusBadge status={job.status} />
        <span className="font-display text-[15px] font-semibold">{job.title}</span>
        <span className="text-dim text-[12px]">{job.game_slug}</span>
        <span className="text-dim/70 font-mono text-[11px]">{job.id}</span>
        <span className="ml-auto text-dim text-[12px] tabular-nums">
          {doneCount}/{job.stages.length} stages · {ago(job.created_at)}
        </span>
        <Button size="sm" variant="quiet" title="Open the job folder" onClick={() => void window.beera?.openPath(job.folder)}>
          <FolderOpen size={14} />
        </Button>
        {["queued", "running"].includes(job.status) && (
          <Button size="sm" variant="danger" onClick={() => cancel.mutate()} disabled={cancel.isPending}>
            <Square size={12} /> Cancel
          </Button>
        )}
        {["failed", "cancelled"].includes(job.status) && (
          <Button size="sm" onClick={() => retry.mutate()} disabled={retry.isPending}>
            <RotateCcw size={13} /> Retry
          </Button>
        )}
      </div>
      <StageStrip job={job} selected={selected} onSelect={(i) => setSelected(selected === i ? null : i)} />
      {job.rework.history.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted">
          {job.rework.history.map((h) => (
            <span key={h.round}><RotateCcw size={12} className="inline -mt-0.5 mr-1 text-accent-soft" />Re-run {h.round}: the checks found <span className="text-ink">{problems(h.checks)}</span>, so <span className="text-ink">{h.target}</span> ran again</span>
          ))}
        </div>
      )}
      {job.review.status === "pending" && <div className="mt-2 text-[12.5px]"><a href="#approve" className="text-accent-soft">Waiting for your approval</a></div>}
      {active && !shown && (
        <div className="mt-2 text-[12px] text-dim">
          {active.status === "running" ? "Now" : "Stopped at"}: <span className="text-ink">{active.title}</span>
          {active.note && ` · ${active.note}`}
          {active.resumes > 0 && <span className="text-run"> · resumed after an interruption</span>}
          <span className="text-dim/60"> · click a stage for its log</span>
        </div>
      )}
      {job.error && !shown && job.status === "failed" && <div className="mt-2"><ErrorBox error={job.error} /></div>}
      {shown && <StageDetail job={job} stage={shown} />}
      {job.kind === "video" && job.stages.some((s) => s.name === "package" && (s.status === "done" || s.status === "failed")) && <VideoResult job={job} />}
    </Card>
  );
}

export function Jobs() {
  const games = useQuery({ queryKey: ["games"], queryFn: () => api<GameEntry[]>("GET", "/api/games") });
  const jobs = useQuery({ queryKey: ["jobs"], queryFn: () => api<Job[]>("GET", "/api/jobs?limit=50") });
  return (
    <div className="pb-10 pt-1 space-y-6">
      <NewJob games={games.data ?? []} />
      <div>
        <SectionTitle>Recent videos</SectionTitle>
        {jobs.error && <ErrorBox error={(jobs.error as ApiError).error ?? jobs.error} />}
        <div className="space-y-3">
          {(jobs.data ?? []).map((j) => <JobCard key={j.id} job={j} />)}
          {jobs.data?.length === 0 && <Empty>No videos yet. Write your first story above and press Make.</Empty>}
        </div>
      </div>
    </div>
  );
}
