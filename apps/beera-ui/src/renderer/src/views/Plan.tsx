// Phase 8: the daily plan for every game, the night window for the GPU, the disk and the backups.
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CalendarClock, Moon, Sun, HardDrive, DatabaseBackup, Play, Save, Trash2 } from "lucide-react";
import type { Settings } from "@beera/shared";
import { api, ApiError, queryClient } from "../lib/api";
import { Button, Card, ErrorBox, Field, Input, SectionTitle, Select, cn } from "../components/ui";

type Row = { day: string; game: string; format: string; wanted: number; made: string[]; notes: string[]; at: string };
type Status = {
  day: string; plan: Settings["plan"]; cleanup: Settings["cleanup"]; backup: Settings["backup"]; planned: Row[]; done_today: Record<string, string>;
  night: { open: boolean; next: string };
  waiting_for_night: { id: string; title: string; format: string; game: string; status: string }[];
  backlog: { game: string; name: string; format: string; approved: number; proposed: number }[];
  disk: { work_bytes: number; per_game: { game: string; bytes: number }[]; cleanable: { jobs: number; bytes: number; files: number } };
  backups: { day: string; bytes: number; file: string }[];
};

const FMT: Record<string, string> = { short_30: "30-second shorts", short_60: "60-second shorts", long: "long videos (5-10 min)" };
const size = (b: number) => (b >= 1 << 30 ? `${(b / (1 << 30)).toFixed(1)} GB` : b >= 1 << 20 ? `${(b / (1 << 20)).toFixed(0)} MB` : `${Math.round(b / 1024)} KB`);
const refresh = () => void queryClient.invalidateQueries({ queryKey: ["plan"] });

function useSave() {
  return useMutation({ mutationFn: (patch: Partial<Settings>) => api<Settings>("PUT", "/api/settings", patch),
    onSuccess: (d) => { queryClient.setQueryData(["settings"], d); refresh(); } });
}

function PlanCard({ st }: { st: Status }) {
  const [p, setP] = useState(st.plan);
  useEffect(() => setP(st.plan), [st.plan]);
  const save = useSave();
  const run = useMutation({ mutationFn: () => api<{ rows: Row[] }>("POST", "/api/plan/run"), onSuccess: refresh });
  return (
    <Card className="p-6">
      <SectionTitle right={<Button size="sm" variant="secondary" disabled={run.isPending} onClick={() => run.mutate()}><CalendarClock size={14} /> Plan today now</Button>}>The daily plan</SectionTitle>
      <label className="flex items-start gap-2 text-[13px]">
        <input type="checkbox" className="mt-1" checked={p.auto} onChange={(e) => setP({ ...p, auto: e.target.checked })} />
        <span>Make each game's videos every day on my own, from approved ideas, as its schedule asks
          <span className="block text-[11.5px] text-dim">Off: nothing is made unless you start it. Turn it on on the gaming PC. Nothing is ever posted without your yes.</span></span>
      </label>
      <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Field label="Quality of planned videos"><Select value={p.profile} onChange={(e) => setP({ ...p, profile: e.target.value as "test" | "final" })}><option value="test">Test (EEVEE)</option><option value="final">Final (Cycles, gaming PC)</option></Select></Field>
        <Field label="Plan each day at"><Input value={p.plan_at} onChange={(e) => setP({ ...p, plan_at: e.target.value })} /></Field>
        <Field label="Ideas kept ahead (days)"><Input type="number" min={1} max={14} value={p.backlog_days} onChange={(e) => setP({ ...p, backlog_days: Number(e.target.value) })} /></Field>
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="flex items-center gap-2 pb-2 text-[13px]"><input type="checkbox" checked={p.night.enabled} onChange={(e) => setP({ ...p, night: { ...p.night, enabled: e.target.checked } })} /> Planned renders only at night</label>
        <Field label="from" className="w-24"><Input value={p.night.start} onChange={(e) => setP({ ...p, night: { ...p.night, start: e.target.value } })} /></Field>
        <Field label="to" className="w-24"><Input value={p.night.end} onChange={(e) => setP({ ...p, night: { ...p.night, end: e.target.value } })} /></Field>
        <span className={cn("mb-2 flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px]", st.night.open ? "bg-brand-soft text-soft" : "bg-chip text-muted")}>
          {st.night.open ? <><Moon size={13} /> the GPU takes planned jobs now</> : <><Sun size={13} /> daytime: planned renders wait until {new Date(st.night.next).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</>}
        </span>
      </div>
      <div className="mt-1 text-[11.5px] text-dim">Videos you start yourself always render at once.</div>
      <Button className="mt-3" variant="primary" disabled={save.isPending} onClick={() => save.mutate({ plan: p })}><Save size={13} /> Save</Button>
      {(save.error || run.error) && <div className="mt-2"><ErrorBox error={((save.error || run.error) as ApiError).error ?? save.error ?? run.error} /></div>}
    </Card>
  );
}

function Today({ st }: { st: Status }) {
  const now = useMutation({ mutationFn: (id: string) => api("POST", `/api/jobs/${id}/now`), onSuccess: refresh });
  return (
    <Card className="p-6">
      <SectionTitle>Today, {st.day}</SectionTitle>
      {st.planned.length === 0 ? <div className="text-[12.5px] text-dim">Not planned yet today{st.plan.auto ? ` (at ${st.plan.plan_at})` : ". The plan is off"}. Press Plan today now to see what it would make.</div> : (
        <div className="space-y-3">
          {st.planned.map((r) => (
            <div key={r.game + r.format} className="rounded-2xl bg-panel/60 p-3">
              <div className="flex items-center gap-2 text-[13px]">
                <span className="font-semibold">{r.game}</span><span className="text-muted">{FMT[r.format] ?? r.format}</span>
                <span className={cn("ml-auto rounded-full px-2.5 py-0.5 text-[12px] font-semibold", r.made.length >= r.wanted ? "bg-ok/15 text-accent-soft" : "bg-warn/15 text-warn")}>{r.made.length} of {r.wanted} queued</span>
              </div>
              {r.notes.map((n, i) => <div key={i} className="mt-1 text-[12px] text-muted">· {n}</div>)}
            </div>
          ))}
        </div>
      )}
      {st.waiting_for_night.length > 0 && (
        <div className="mt-4">
          <div className="mb-1.5 text-[12.5px] font-semibold">Waiting for the night</div>
          {st.waiting_for_night.map((j) => (
            <div key={j.id} className="flex items-center gap-2 py-1 text-[12.5px]">
              <Moon size={13} className="text-soft" /><span className="truncate">{j.title}</span><span className="text-dim">{j.game}, {j.format}, {j.status}</span>
              <Button size="sm" variant="ghost" className="ml-auto" disabled={now.isPending} onClick={() => now.mutate(j.id)}><Play size={12} /> Render now</Button>
            </div>
          ))}
        </div>
      )}
      <div className="mt-4">
        <div className="mb-1.5 text-[12.5px] font-semibold">Ideas ready to make</div>
        <table className="w-full text-[12.5px]"><tbody>
          {st.backlog.map((b) => (
            <tr key={b.game + b.format} className="border-t border-line"><td className="py-1.5">{b.name}</td><td className="text-muted">{FMT[b.format] ?? b.format}</td>
              <td>{b.approved} approved</td><td className="text-dim">{b.proposed} waiting for your review</td></tr>
          ))}
        </tbody></table>
      </div>
    </Card>
  );
}

function Disk({ st }: { st: Status }) {
  const [c, setC] = useState(st.cleanup);
  const [b, setB] = useState(st.backup);
  useEffect(() => { setC(st.cleanup); setB(st.backup); }, [st.cleanup, st.backup]);
  const save = useSave();
  const [sure, setSure] = useState(false);
  const clean = useMutation({ mutationFn: () => api<{ jobs: number; files: number; freed: number }>("POST", "/api/disk/clean"), onSuccess: () => { setSure(false); refresh(); } });
  const backup = useMutation({ mutationFn: () => api("POST", "/api/backups"), onSuccess: refresh });
  const k = st.disk.cleanable;
  return (
    <Card className="p-6 space-y-5">
      <div>
        <SectionTitle>Disk</SectionTitle>
        <div className="flex items-center gap-2 text-[13px]"><HardDrive size={15} className="text-accent-soft" /> Job folders use {size(st.disk.work_bytes)}
          <span className="text-dim">({st.disk.per_game.map((g) => `${g.game} ${size(g.bytes)}`).join(", ")})</span></div>
        <label className="mt-3 flex items-start gap-2 text-[13px]">
          <input type="checkbox" className="mt-1" checked={c.enabled} onChange={(e) => setC({ ...c, enabled: e.target.checked })} />
          <span>Clean finished videos every day
            <span className="block text-[11.5px] text-dim">Keeps final/ (video, captions, thumbnail, words) and every .json, including the timeline the analytics use. Deletes renders, frames, scene files and sound files. Videos waiting for your yes, failed jobs and recent jobs are never touched.</span></span>
        </label>
        <Field label="after (days)" className="mt-2 w-28"><Input type="number" min={1} value={c.after_days} onChange={(e) => setC({ ...c, after_days: Number(e.target.value) })} /></Field>
        <div className="mt-2 text-[12.5px] text-muted">Right now that would delete {k.files} files in {k.jobs} jobs and free {size(k.bytes)}.</div>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" variant="primary" disabled={save.isPending} onClick={() => save.mutate({ cleanup: c, backup: b })}><Save size={13} /> Save</Button>
          {!sure ? <Button size="sm" variant="secondary" disabled={!k.files} onClick={() => setSure(true)}><Trash2 size={13} /> Clean now</Button>
            : <Button size="sm" variant="danger" disabled={clean.isPending} onClick={() => clean.mutate()}><Trash2 size={13} /> Yes, delete {k.files} files ({size(k.bytes)})</Button>}
        </div>
        {clean.data && <div className="mt-2 text-[12px] text-accent-soft">Deleted {clean.data.files} files in {clean.data.jobs} jobs, {size(clean.data.freed)} freed.</div>}
      </div>
      <div>
        <div className="mb-2 flex items-center gap-2 text-[13px] font-semibold"><DatabaseBackup size={15} className="text-accent-soft" /> Database backup</div>
        <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={b.enabled} onChange={(e) => setB({ ...b, enabled: e.target.checked })} /> A copy every day, the newest
          <Input type="number" className="w-16" min={1} max={90} value={b.keep} onChange={(e) => setB({ ...b, keep: Number(e.target.value) })} /> kept</label>
        <div className="mt-2 text-[12.5px] text-muted">{st.backups.length ? `${st.backups.length} ${st.backups.length === 1 ? "copy" : "copies"}, the newest from ${st.backups[0]!.day} (${size(st.backups[0]!.bytes)})` : "No copy yet."}</div>
        {st.backups[0] && <div className="mt-1 text-[11.5px] text-dim break-all">{st.backups[0].file}</div>}
        <Button size="sm" className="mt-2" variant="secondary" disabled={backup.isPending} onClick={() => backup.mutate()}><DatabaseBackup size={13} /> Back up now</Button>
      </div>
      {(save.error || clean.error || backup.error) && <ErrorBox error={((save.error || clean.error || backup.error) as ApiError).error ?? null} />}
    </Card>
  );
}

export function Plan() {
  const q = useQuery({ queryKey: ["plan"], queryFn: () => api<Status>("GET", "/api/plan"), refetchInterval: 30_000 });
  if (q.error) return <div className="px-4 sm:px-8"><ErrorBox error={(q.error as ApiError).error ?? q.error} /></div>;
  if (!q.data) return <div className="px-4 sm:px-8 text-dim">Loading...</div>;
  return (
    <div className="px-4 sm:px-8 pb-10 pt-1 max-w-[1300px] grid grid-cols-1 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] gap-6 items-start">
      <div className="space-y-6"><PlanCard st={q.data} /><Today st={q.data} /></div>
      <Disk st={q.data} />
    </div>
  );
}
