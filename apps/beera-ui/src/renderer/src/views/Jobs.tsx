import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Play, RotateCcw, Square, FolderOpen, Film, X, FileText, Mic, Music, Box, Clapperboard, SunMedium, Scissors, ShieldCheck, Image, Tag, Package, Lightbulb, Fingerprint, Circle, type LucideIcon } from "lucide-react";
import { PIPELINE, pipelineFor, problems, type Job, type Stage } from "@beera/shared";
import { api, ApiError, fileUrl, queryClient, useLink } from "../lib/api";
import { NewVideo } from "./NewVideo";
import type { GameEntry } from "./Games";
import { Button, Card, Empty, ErrorBox, Field, Input, Select, StatusBadge, Tabs, Orb, buttonLook, cn } from "../components/ui";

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

function NewJob({ games, tab, setTab, onClose }: { games: GameEntry[]; tab: "video" | "practice"; setTab: (t: "video" | "practice") => void; onClose?: () => void }) {
  const tabs = [["video", "Make a video"], ["practice", "Practice job"]] as const;
  return (
    <Card className="rise p-4 sm:p-6 bg-[linear-gradient(160deg,#1e0d1d_0%,#160c16_55%)] border-[#2e1a2c]">
      <div className="flex flex-wrap items-center gap-4 mb-5">
        <Orb size={48} className="max-sm:hidden" />
        <div className="mr-auto min-w-0">
          <div className="font-display text-[20px] font-semibold">Hi, I'm Beera. <span className="text-brand">What should we make today?</span></div>
          <div className="text-[13px] text-muted mt-0.5">Write the beats, and I'll do the voice, the scene, the render, the edit and the checks.</div>
        </div>
        <Tabs label="What to make" value={tab} onChange={setTab} options={tabs} />
        {onClose && <Button size="sm" variant="quiet" title="Close" aria-label="Close" onClick={onClose}><X size={15} /></Button>}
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

// What each step does, in plain words: a short line for its card and a sentence for its detail
const STEP: Record<string, { icon: LucideIcon; short: string; what: string }> = {
  ideation: { icon: Lightbulb, short: "Ideas are written", what: "The language model writes a batch of video ideas for the game." },
  uniqueness: { icon: Fingerprint, short: "Too-close ideas go", what: "Ideas too close to earlier videos are turned away, so every video is new." },
  script: { icon: FileText, short: "The story, beat by beat", what: "I write what the voice says in each beat and which shot shows it." },
  voice: { icon: Mic, short: "A narrator reads it", what: "A narrator voice picked for the mood reads the script, and every word is timed." },
  sound: { icon: Music, short: "Music and effects", what: "Music and sound effects go under the voice, quieter where the voice speaks." },
  scene: { icon: Box, short: "The 3D world is set up", what: "Blender builds the scene for each shot: blocks, light, weather and camera." },
  render: { icon: Clapperboard, short: "Every frame is drawn", what: "Each shot is rendered frame by frame. This is usually the longest step." },
  look: { icon: SunMedium, short: "Colour and light", what: "One colour look across every shot, so the video feels like one piece." },
  edit: { icon: Scissors, short: "Cut to the voice", what: "Shots are cut on the words they belong to, and the captions are placed." },
  qc: { icon: ShieldCheck, short: "The checks must pass", what: "Length, loudness, frame size, black or frozen frames, the safe zone and every licence are checked." },
  thumbnail: { icon: Image, short: "An eye-catching cover", what: "The thumbnail and the cover are made, and checked so the subject stands out." },
  metadata: { icon: Tag, short: "Title, text and tags", what: "The language model writes the title, the description and the tags, then I check them." },
  package: { icon: Package, short: "Ready for your yes", what: "Everything goes in one folder and waits on the Approve screen. Nothing is posted." },
};
const stepInfo = (name: string) => STEP[name] ?? { icon: Circle, short: "", what: "" };

// a video's steps in three easy rows; ideas and practice jobs keep one row
const PHASES = [
  { name: "Write", steps: ["script", "voice", "sound"] },
  { name: "Build", steps: ["scene", "render", "look", "edit"] },
  { name: "Finish", steps: ["qc", "thumbnail", "metadata", "package"] },
];
function phasesOf(job: Job) {
  if (job.kind !== "video") return [{ name: "Steps", stages: job.stages }];
  const rows = PHASES.map((p) => ({ name: p.name, stages: job.stages.filter((s) => p.steps.includes(s.name)) }));
  const rest = job.stages.filter((s) => !PHASES.some((p) => p.steps.includes(s.name)));
  if (rest.length) rows.push({ name: "More", stages: rest });
  return rows.filter((r) => r.stages.length);
}

// share of the work done, by each step's usual weight (the render is most of a video)
function percent(job: Job) {
  const weight = new Map(pipelineFor(job.kind).map((d) => [d.name, d.weight]));
  let all = 0, done = 0;
  for (const s of job.stages) {
    const w = weight.get(s.name) ?? 1;
    all += w;
    done += w * (s.status === "done" || s.status === "skipped" ? 1 : s.status === "running" ? s.progress : 0);
  }
  return all ? Math.round((done / all) * 100) : 0;
}

const STATE: Record<Stage["status"], { label: string; badge: string; card: string; num: string; icon: string; bar: string }> = {
  done: { label: "Done", badge: "bg-accent/12 text-accent-soft", card: "border-accent/35 bg-panel text-ink", num: "text-accent-soft", icon: "text-accent-soft", bar: "bg-accent" },
  running: { label: "Working", badge: "bg-accent-2 text-accent-ink", card: "ring-pulse border-accent-2 bg-panel-2 text-ink", num: "text-[#d9b8ff]", icon: "text-[#d9b8ff]", bar: "bg-accent-2" },
  queued: { label: "Queued", badge: "bg-chip text-soft", card: "border-line-2 bg-[#0f080f] text-soft", num: "text-dim", icon: "text-dim", bar: "bg-wait" },
  waiting: { label: "Next", badge: "bg-[#1a0f19] text-dim", card: "border-line bg-[#0f080f] text-muted", num: "text-dim", icon: "text-[#7d6277]", bar: "bg-wait" },
  failed: { label: "Failed", badge: "bg-bad/15 text-bad", card: "border-bad/60 bg-panel text-ink", num: "text-bad", icon: "text-bad", bar: "bg-bad" },
  cancelled: { label: "Cancelled", badge: "bg-chip text-dim", card: "border-line bg-[#0f080f] text-muted", num: "text-dim", icon: "text-[#7d6277]", bar: "bg-wait" },
  skipped: { label: "Skipped", badge: "bg-chip text-dim", card: "border-line bg-[#0f080f] text-muted", num: "text-dim", icon: "text-[#7d6277]", bar: "bg-wait" },
};

function StepCard({ stage, order, selected, onSelect }: { stage: Stage; order: number; selected: boolean; onSelect: () => void }) {
  const st = STATE[stage.status];
  const info = stepInfo(stage.name);
  const Icon = info.icon;
  const fill = stage.status === "running" ? Math.max(6, stage.progress * 100) : ["waiting", "queued"].includes(stage.status) ? 0 : 100;
  return (
    <li className="flex">
      <button type="button" onClick={onSelect} aria-pressed={selected}
        title={`${stage.title}: ${st.label}${stage.note ? ` (${stage.note})` : ""}`}
        style={{ animationDelay: `${0.05 + order * 0.04}s` }}
        className={cn("rise flex min-h-[150px] sm:min-h-[176px] w-full cursor-pointer flex-col items-start gap-2.5 rounded-[20px] border p-3.5 sm:p-4 text-left transition-[transform,border-color] duration-200 hover:-translate-y-0.5 motion-reduce:transition-none",
          st.card, selected && "outline-2 outline-offset-[3px] outline-accent-soft")}>
        <span className="flex w-full items-center justify-between">
          <span className={cn("font-display text-[13px] font-extrabold tracking-[0.06em] tabular-nums", st.num)}>{String(stage.idx + 1).padStart(2, "0")}</span>
          <span className={cn("rounded-full px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-[0.08em]", st.badge)}>{st.label}</span>
        </span>
        <Icon size={26} strokeWidth={1.8} aria-hidden="true" className={st.icon} />
        <span className="font-display text-[15px] font-bold leading-snug">{stage.title}</span>
        {info.short && <span className="text-[12.5px] leading-snug text-muted">{info.short}</span>}
        <span className="relative mt-auto block h-[3px] w-full overflow-hidden rounded-full bg-chip">
          <span className={cn("absolute inset-y-0 left-0 rounded-full transition-[width] duration-500", st.bar)} style={{ width: `${fill}%` }} />
          {stage.status === "running" && <span aria-hidden="true" className="scan absolute inset-y-0 left-0 w-2/5 bg-[linear-gradient(90deg,transparent,#fbf1f6,transparent)]" />}
        </span>
      </button>
    </li>
  );
}

function StepRows({ job, selected, onSelect }: { job: Job; selected: number | null; onSelect: (idx: number) => void }) {
  const rows = phasesOf(job);
  let order = 0;
  return (
    <div className="flex flex-col gap-5">
      {rows.map((row, r) => {
        const done = row.stages.filter((s) => s.status === "done" || s.status === "skipped").length;
        const share = Math.round((done / row.stages.length) * 100);
        return (
          <div key={row.name} className="flex flex-wrap items-stretch gap-x-5 gap-y-3">
            <div className="flex flex-[1_1_150px] flex-col gap-1.5 pt-1.5">
              <span className="font-display text-[18px] font-bold">{rows.length > 1 ? `${r + 1} · ${row.name}` : row.name}</span>
              <span className="text-[13px] text-muted">{done === row.stages.length ? "All done" : `${done} of ${row.stages.length} done`}</span>
              <span className="block h-[3px] w-full max-w-[140px] rounded-full" style={{ background: `linear-gradient(90deg, #ff4d9d ${share}%, #3a2036 ${share}%)` }} />
            </div>
            <ol aria-label={`${row.name} steps`} className="m-0 grid min-w-0 flex-[999_1_560px] list-none grid-cols-[repeat(auto-fill,minmax(max(140px,calc((100%-42px)/4)),1fr))] gap-3.5 p-0">
              {row.stages.map((s) => <StepCard key={s.id} stage={s} order={order++} selected={selected === s.idx} onSelect={() => onSelect(s.idx)} />)}
            </ol>
          </div>
        );
      })}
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
    <div className="rounded-[20px] border border-line-2 bg-[#0d060d] p-4 sm:p-5">
      <div className="text-[12px] font-bold uppercase tracking-[0.14em] text-accent-soft">Step {stage.idx + 1}</div>
      <h3 className="mt-1 font-display text-[21px] font-bold">{stage.title}</h3>
      {stepInfo(stage.name).what && <p className="mt-1 mb-3 max-w-[760px] text-[14px] leading-relaxed text-soft">{stepInfo(stage.name).what}</p>}
      <div className="flex items-center gap-3 flex-wrap text-[12px]">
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
        {text || "No log yet."}{stage.status === "running" && <span className="blink text-accent-soft"> ▍</span>}
      </pre>
    </div>
  );
}

// the big card at the top: one video, its share done, and every step
function JobFocus({ job }: { job: Job }) {
  const active = job.stages.find((s) => s.status === "running") ?? job.stages.find((s) => s.status === "failed");
  const [selected, setSelected] = useState<number | null>(null);
  useEffect(() => setSelected(null), [job.id]);
  const shownIdx = selected ?? active?.idx ?? null;
  const shown = job.stages.find((s) => s.idx === shownIdx) ?? null;
  const cancel = useMutation({ mutationFn: () => api("POST", `/api/jobs/${job.id}/cancel`) });
  const retry = useMutation({ mutationFn: () => api("POST", `/api/jobs/${job.id}/retry`, {}) });
  const doneCount = job.stages.filter((s) => s.status === "done").length;
  const pct = percent(job);
  const live = ["queued", "running"].includes(job.status);
  const head = job.status === "running" ? "Making now" : job.status === "queued" ? "Waiting to start"
    : job.status === "failed" ? "Stopped: needs a look" : job.status === "cancelled" ? "Cancelled"
    : job.review.status === "pending" ? "Done: waiting for your yes" : "Finished";
  const where = active ? `${active.status === "running" ? "Now" : "Stopped at"}: ${active.title}${active.note ? ` · ${active.note}` : ""}` : `${doneCount} of ${job.stages.length} steps done`;

  return (
    <section aria-labelledby={`focus-${job.id}`} className="rise relative flex flex-col gap-6 overflow-hidden rounded-[28px] border border-line-2 bg-[linear-gradient(180deg,#170b17,#100710)] p-4 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-2">
          <span className={cn("inline-flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.14em]", job.status === "failed" ? "text-bad" : live ? "text-run" : "text-accent-soft")}>
            <span className={cn("h-2 w-2 rounded-full", job.status === "failed" ? "bg-bad" : live ? "blink bg-accent-2" : "bg-accent")} />{head}
          </span>
          <h2 id={`focus-${job.id}`} className="m-0 font-display text-[clamp(22px,3vw,32px)] font-extrabold leading-tight tracking-[-0.02em] break-words">{job.title}</h2>
          <span className="text-[13.5px] text-muted">
            {job.game_slug} · {ago(job.created_at)} · <span className="font-mono text-[12px] text-dim">{job.id}</span>
          </span>
        </div>
        <div className="flex w-full flex-wrap items-center justify-between gap-3 sm:w-auto sm:flex-nowrap sm:justify-end sm:gap-4">
          <div className="min-w-0 sm:text-right">
            <div className="font-display text-[44px] font-extrabold leading-none tabular-nums text-accent-soft">{pct}%</div>
            <div className="mt-1 max-w-[260px] truncate text-[13px] text-muted max-sm:max-w-[60vw]">{where}</div>
          </div>
          <div className="flex gap-2 sm:flex-col">
            {live && <Button size="sm" variant="danger" onClick={() => cancel.mutate()} disabled={cancel.isPending}><Square size={12} /> Cancel</Button>}
            {["failed", "cancelled"].includes(job.status) && <Button size="sm" onClick={() => retry.mutate()} disabled={retry.isPending}><RotateCcw size={13} /> Retry</Button>}
            <Button size="sm" variant="quiet" onClick={() => void window.beera?.openPath(job.folder)}><FolderOpen size={14} /> Folder</Button>
          </div>
        </div>
      </div>

      <div role="progressbar" aria-label="Share of the work done" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded-full bg-chip">
        <div className={cn("h-full rounded-full bg-accent transition-[width] duration-700", live && "flow-bar")} style={{ width: `${pct}%` }} />
      </div>

      <StepRows job={job} selected={shownIdx} onSelect={(i) => setSelected(i)} />

      {job.rework.history.length > 0 && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-muted">
          {job.rework.history.map((h) => (
            <span key={h.round}><RotateCcw size={12} className="inline -mt-0.5 mr-1 text-accent-soft" />Re-run {h.round}: the checks found <span className="text-ink">{problems(h.checks)}</span>, so <span className="text-ink">{h.target}</span> ran again</span>
          ))}
        </div>
      )}
      {job.review.status === "pending" && <a href="#approve" className={buttonLook({ variant: "primary" }, "self-start")}>Open it on the Approve screen</a>}
      {job.error && job.status === "failed" && <ErrorBox error={job.error} />}
      {shown ? <StageDetail key={`${job.id}:${shown.idx}`} job={job} stage={shown} />
        : <div className="text-[13px] text-dim">Click a step to see what it does and its log.</div>}
      {job.kind === "video" && job.stages.some((s) => s.name === "package" && (s.status === "done" || s.status === "failed")) && <VideoResult job={job} />}
    </section>
  );
}

function MakeCard({ onStart }: { onStart: (tab: "video" | "practice") => void }) {
  const steps = [
    ["Pick Story or Gameplay", "Then the game and the length: a short or a 5 to 10 minute video."],
    ["Write each beat", "What the voice says, and what we see. Or start from one of my ideas."],
    ["Press Make", "Watch every step in the card above. The video waits for your yes."],
  ];
  return (
    <section aria-labelledby="make-title" className="rise flex min-w-0 flex-[1_1_340px] flex-col gap-5 rounded-[28px] border border-line-2 bg-[#140a14] p-5 sm:p-6" style={{ animationDelay: "0.12s" }}>
      <div>
        <h2 id="make-title" className="m-0 font-display text-[21px] font-bold">Make a new video</h2>
        <p className="mt-1 mb-0 text-[13.5px] text-muted">Three easy steps. I do the voice, the scene, the render and the checks.</p>
      </div>
      <ol className="m-0 flex list-none flex-col gap-3 p-0">
        {steps.map(([t, d], i) => (
          <li key={t} className="flex items-start gap-3.5">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-accent bg-chip font-display text-[14px] font-bold text-accent-soft">{i + 1}</span>
            <span className="flex flex-col gap-0.5 pt-1"><strong className="text-[14.5px] font-semibold">{t}</strong><span className="text-[13px] text-muted">{d}</span></span>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2.5">
        <Button variant="primary" onClick={() => onStart("video")}><Play size={14} /> Start writing</Button>
        <a href="#ideas" className={buttonLook()}>Use one of my ideas</a>
        <Button variant="quiet" onClick={() => onStart("practice")}>Practice job</Button>
      </div>
    </section>
  );
}

function RecentRow({ job, active, onPick }: { job: Job; active: boolean; onPick: () => void }) {
  const doneCount = job.stages.filter((s) => s.status === "done").length;
  return (
    <li className={cn("rounded-[20px] border transition-colors", active ? "border-accent-soft/45 bg-brand-soft" : "border-line bg-[#120912] hover:border-line-2")}>
      <button type="button" onClick={onPick} aria-pressed={active} className="flex w-full cursor-pointer flex-col gap-3 rounded-[20px] p-4 text-left">
        <span className="flex w-full flex-wrap items-center gap-x-3 gap-y-1.5">
          <StatusBadge status={job.status} />
          <strong className="min-w-0 flex-[1_1_180px] truncate font-display text-[15px] font-bold">{job.title}</strong>
          <span className="text-[12.5px] tabular-nums text-dim">{doneCount} of {job.stages.length} steps · {ago(job.created_at)}</span>
        </span>
        <span className="flex w-full gap-1" aria-label={`${doneCount} of ${job.stages.length} steps done`}>
          {job.stages.map((s) => <span key={s.id} className={cn("h-1.5 flex-1 rounded-full", SEG[s.status], s.status === "running" && "animate-pulse")} />)}
        </span>
        {job.review.status === "pending" && <span className="text-[12.5px] text-accent-soft">Waiting for your approval</span>}
      </button>
    </li>
  );
}

// the tab switch over the list: every video, or only those in one state
type Show = "all" | "making" | "waiting" | "done" | "stopped";
const SHOW: Record<Show, (j: Job) => boolean> = {
  all: () => true,
  making: (j) => j.status === "running" || j.status === "queued",
  waiting: (j) => j.review.status === "pending",
  done: (j) => j.status === "done" && j.review.status !== "pending",
  stopped: (j) => j.status === "failed" || j.status === "cancelled",
};
const PAGE_SIZE = 20;

// after the change has drawn, so the form or the card above is in view
const toTop = () => setTimeout(() => document.querySelector("main .overflow-auto")?.scrollTo({ top: 0 }), 60);

export function Jobs() {
  const games = useQuery({ queryKey: ["games"], queryFn: () => api<GameEntry[]>("GET", "/api/games") });
  const jobs = useQuery({ queryKey: ["jobs"], queryFn: () => api<Job[]>("GET", "/api/jobs?limit=1000") });
  // the Ideas screen leaves the id of a video it just started, so this screen opens on it
  const [pick, setPick] = useState<string | null>(() => { const id = sessionStorage.getItem("beera.focus"); sessionStorage.removeItem("beera.focus"); return id; });
  const [form, setForm] = useState<"video" | "practice" | null>(null);
  const [show, setShow] = useState<Show>("all");
  const [more, setMore] = useState(PAGE_SIZE);
  const list = jobs.data ?? [];
  // the card at the top shows the video you clicked, else the one being made, else the newest one waiting for your yes, else the newest
  const focus = list.find((j) => j.id === pick) ?? list.find((j) => j.status === "running") ?? list.find((j) => j.status === "queued") ?? list.find((j) => j.review.status === "pending") ?? list[0];
  const shown = list.filter(SHOW[show]);
  const showForm = form ?? (jobs.data && list.length === 0 ? "video" : null);
  return (
    <div className="flex flex-col gap-7 pt-1">
      {showForm && <NewJob games={games.data ?? []} tab={showForm} setTab={setForm} onClose={list.length ? () => setForm(null) : undefined} />}
      {jobs.error && <ErrorBox error={(jobs.error as ApiError).error ?? jobs.error} />}
      {focus && <JobFocus key={focus.id} job={focus} />}
      <div className="flex flex-wrap items-start gap-6">
        {!showForm && <MakeCard onStart={(t) => { setForm(t); toTop(); }} />}
        <section aria-labelledby="recent-title" className="rise flex min-w-0 flex-[999_1_520px] flex-col gap-3.5" style={{ animationDelay: "0.2s" }}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="recent-title" className="m-0 font-display text-[21px] font-bold">All videos</h2>
            {list.length > 1 && <span className="text-[13px] text-dim">Click one to see its steps above</span>}
          </div>
          <Tabs className="flex-wrap rounded-[22px]" label="Which videos" value={show} onChange={(k) => { setShow(k); setMore(PAGE_SIZE); }} options={([
            ["all", "All"], ["making", "Making"], ["waiting", "Waiting for you"], ["done", "Done"], ["stopped", "Stopped or cancelled"],
          ] as const).map(([k, t]) => [k, `${t} · ${list.filter(SHOW[k]).length}`] as const)} />
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {shown.slice(0, more).map((j) => <RecentRow key={j.id} job={j} active={j.id === focus?.id} onPick={() => { setPick(j.id); toTop(); }} />)}
          </ul>
          {shown.length > more && (
            <Button className="self-center" onClick={() => setMore(more + PAGE_SIZE)}>Show {Math.min(PAGE_SIZE, shown.length - more)} more of {shown.length - more}</Button>
          )}
          {jobs.data?.length === 0 && <Empty>No videos yet. Write your first story above and press Make.</Empty>}
          {list.length > 0 && shown.length === 0 && <Empty>No videos here right now.</Empty>}
        </section>
      </div>
    </div>
  );
}
