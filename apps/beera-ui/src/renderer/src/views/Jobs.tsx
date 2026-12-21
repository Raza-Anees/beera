import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Play, RotateCcw, Square, FolderOpen, Film } from "lucide-react";
import { PIPELINE, type Job, type Stage } from "@beera/shared";
import { api, ApiError, fileUrl, queryClient, useLink } from "../lib/api";
import { NewVideo } from "./NewVideo";
import type { GameEntry } from "./Games";
import { Button, Card, Empty, ErrorBox, Field, Input, Select, SectionTitle, StatusBadge, cn } from "../components/ui";

const SEG = {
  done: "bg-ok", running: "bg-run", queued: "bg-wait", waiting: "bg-wait/50",
  failed: "bg-bad", cancelled: "bg-wait/40", skipped: "bg-wait/40",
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
          <Field label="Game" className="w-56">
            <Select value={chosen} onChange={(e) => setGame(e.target.value)}>
              {usable.map((g) => <option key={g.slug} value={g.slug}>{g.profile!.name}</option>)}
            </Select>
          </Field>
          <Field label="Practice length (seconds)" className="w-44">
            <Input type="number" min={2} max={600} value={seconds} onChange={(e) => setSeconds(Number(e.target.value))} />
          </Field>
          <Field label="Fail once in (to see a retry)" className="w-56">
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
    <Card className="p-4">
      <div className="flex gap-1 mb-3 border-b border-line">
        {tabs.map(([k, label]) => (
          <button key={k} onClick={() => setTab(k)}
            className={cn("px-3 py-1.5 text-[13px] -mb-px border-b-2", tab === k ? "border-accent text-ink font-semibold" : "border-transparent text-dim hover:text-ink")}>
            {label}
          </button>
        ))}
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
    <div className="mt-3 flex gap-3 items-start">
      {play && video.data ? (
        <video src={video.data} controls autoPlay className="h-[300px] rounded border border-line bg-black" />
      ) : (
        <button title="Play the final video" onClick={() => setPlay(true)} className="relative">
          <Thumb job={job} rel="final/cover.jpg" className="h-[300px] aspect-[9/16] rounded border border-line object-cover bg-bg" />
          <span className="absolute inset-0 grid place-items-center"><Play size={40} className="text-white/90 drop-shadow" /></span>
        </button>
      )}
      <Thumb job={job} rel="final/thumbnail.jpg" className="h-[110px] aspect-video rounded border border-line object-cover bg-bg" />
      <div className="text-[12px] space-y-0.5 min-w-0">
        <div className="font-semibold text-[13px] mb-1">
          {r.passed ? <span className="text-ok">All final checks passed</span> : <span className="text-bad">Some final checks failed</span>}
          <span className="text-dim font-normal"> · {r.file} · {r.megabytes} MB · {r.profile} quality</span>
        </div>
        {r.checks.map((c) => (
          <div key={c.name} className="flex gap-2">
            <span className={c.ok ? "text-ok" : "text-bad"}>{c.ok ? "PASS" : "FAIL"}</span>
            <span className="w-52 shrink-0">{c.name}</span>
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
    <div className="flex gap-[3px]">
      {job.stages.map((s) => (
        <button
          key={s.id}
          title={`${s.title}: ${s.status}${s.note ? ` (${s.note})` : ""}`}
          onClick={() => onSelect(s.idx)}
          className={cn(
            "relative h-6 flex-1 overflow-hidden rounded-[3px] bg-wait/40 cursor-pointer outline-offset-1",
            selected === s.idx && "outline-2 outline-accent",
          )}
        >
          <span
            className={cn("absolute inset-y-0 left-0 transition-[width] duration-300", SEG[s.status])}
            style={{ width: s.status === "running" ? `${Math.max(6, s.progress * 100)}%` : s.status === "waiting" ? "0%" : "100%" }}
          />
          <span className={cn("relative text-[10px] font-semibold px-1 truncate block leading-6", ["done", "failed"].includes(s.status) || (s.status === "running" && s.progress > 0.5) ? "text-black/75" : "text-ink/75")}>
            {s.title}
          </span>
        </button>
      ))}
    </div>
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
    <div className="mt-3 rounded-md border border-line bg-bg/60 p-3">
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
      <pre ref={box} className="mt-2 max-h-48 overflow-auto rounded bg-black/40 p-2.5 font-mono text-[11.5px] leading-relaxed text-dim whitespace-pre-wrap">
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
    <Card className="p-4">
      <div className="flex items-center gap-3 mb-3">
        <StatusBadge status={job.status} />
        <span className="font-semibold">{job.title}</span>
        <span className="text-dim text-[12px]">{job.game_slug}</span>
        <span className="text-dim/70 font-mono text-[11px]">{job.id}</span>
        <span className="ml-auto text-dim text-[12px] tabular-nums">
          {doneCount}/{job.stages.length} stages · {ago(job.created_at)}
        </span>
        <Button size="sm" variant="ghost" title="Open the job folder" onClick={() => void window.beera?.openPath(job.folder)}>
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
    <div className="p-6 space-y-5 max-w-[1200px]">
      <NewJob games={games.data ?? []} />
      <div>
        <SectionTitle>Recent jobs</SectionTitle>
        {jobs.error && <ErrorBox error={(jobs.error as ApiError).error ?? jobs.error} />}
        <div className="space-y-3">
          {(jobs.data ?? []).map((j) => <JobCard key={j.id} job={j} />)}
          {jobs.data?.length === 0 && <Empty>No jobs yet.</Empty>}
        </div>
      </div>
    </div>
  );
}
