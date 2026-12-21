// Phase 7: what the weekly review suggests changing in Beera herself. Each proposal carries its numbers.
// Approving one gives it its own git branch and worktree with the brief in it; the change is made there
// (by you in Claude Code, or by a coding agent if you set one); Check runs the tests and a smoke video and
// shows the diff. Merging stays with you: Beera never merges, pushes or deploys a proposal.
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { GitBranch, FlaskConical, FileText, Check, X, RefreshCw, FolderOpen } from "lucide-react";
import { api, ApiError, queryClient } from "../lib/api";
import { Button, Card, Empty, ErrorBox, Input, SectionTitle, cn } from "../components/ui";

type Check = {
  at: string; tests: { ok: boolean; passed: number; failed: number; tail: string } | null;
  smoke: { ok: boolean; seconds: number; tail: string } | null; diff: { files: number; added: number; removed: number; stat: string };
};
type Proposal = {
  id: string; report: string; kind: string; title: string; why: string; evidence: string[]; impact: number; effort: number; files: string[];
  status: string; created_at: string; notes: string; branch: string | null; worktree: string | null; check: Check | null;
};
type List = { proposals: Proposal[]; reports: { report: string; at: string; n: number; exists: boolean }[]; coder: string };

const STATUS: Record<string, { label: string; tone: string }> = {
  proposed: { label: "proposed", tone: "bg-chip text-muted" },
  approved: { label: "branch made", tone: "bg-brand-soft text-soft" },
  waiting: { label: "waiting for the change", tone: "bg-warn/15 text-warn" },
  coding: { label: "coding agent at work", tone: "bg-brand-soft text-soft" },
  checking: { label: "checking", tone: "bg-brand-soft text-soft" },
  ready: { label: "ready for you to merge", tone: "bg-ok/15 text-accent-soft" },
  failed: { label: "check failed", tone: "bg-bad/15 text-bad" },
  rejected: { label: "rejected", tone: "bg-chip text-dim" },
  closed: { label: "closed", tone: "bg-chip text-dim" },
};
const kind = (k: string) => k.replace(/_/g, " ");
const invalidate = () => void queryClient.invalidateQueries({ queryKey: ["proposals"] });

function Diff({ id }: { id: string }) {
  const q = useQuery({ queryKey: ["proposals", "diff", id], queryFn: () => api<{ patch: string }>("GET", `/api/proposals/${id}/diff`) });
  if (!q.data) return <div className="text-dim text-[12px]">Loading the diff...</div>;
  return (
    <pre className="mt-2 max-h-[420px] overflow-auto rounded-2xl bg-[#0d070d] p-3 text-[11.5px] leading-[1.45] font-mono">
      {q.data.patch.split("\n").map((l, i) => (
        <div key={i} className={cn(l.startsWith("+") && !l.startsWith("+++") ? "text-[#8ef0b4]" : l.startsWith("-") && !l.startsWith("---") ? "text-[#ff8fa3]" : l.startsWith("@@") ? "text-[#c9a2ff]" : "text-muted")}>{l || " "}</div>
      ))}
    </pre>
  );
}

function Item({ p, coder }: { p: Proposal; coder: string }) {
  const [reason, setReason] = useState("");
  const [showDiff, setShowDiff] = useState(false);
  const [smoke, setSmoke] = useState(true);
  const act = useMutation({
    mutationFn: (a: { what: string; body?: unknown }) => api<Proposal>("POST", `/api/proposals/${p.id}/${a.what}`, a.body ?? {}),
    onSuccess: invalidate,
  });
  const st = STATUS[p.status] ?? { label: p.status, tone: "bg-chip text-muted" };
  const open = !["rejected", "closed"].includes(p.status);
  return (
    <Card className={cn("p-5", !open && "opacity-70")}>
      <div className="flex flex-wrap items-start gap-2">
        <div className="mr-auto min-w-0">
          <div className="text-[15px] font-semibold">{p.title}</div>
          <div className="mt-1 flex flex-wrap gap-1.5 text-[11.5px]">
            <span className="rounded-full bg-chip px-2 py-0.5 text-muted">{kind(p.kind)}</span>
            <span className="rounded-full bg-chip px-2 py-0.5 text-muted">impact {p.impact}/5</span>
            <span className="rounded-full bg-chip px-2 py-0.5 text-muted">effort {p.effort}/5</span>
          </div>
        </div>
        <span className={cn("rounded-full px-3 py-1 text-[12px] font-semibold", st.tone)}>{st.label}</span>
      </div>
      <div className="mt-3 text-[13px]">{p.why}</div>
      <div className="mt-2 space-y-0.5">{p.evidence.map((e, i) => <div key={i} className="text-[12px] text-muted">· {e}</div>)}</div>
      {p.files.length > 0 && <div className="mt-2 text-[11.5px] text-dim">Where to look: {p.files.join(", ")}</div>}
      {p.branch && (
        <div className="mt-3 space-y-1 rounded-2xl bg-panel/60 p-3 text-[12px]">
          <div className="flex items-center gap-2"><GitBranch size={13} className="text-accent-soft" /> <span className="font-mono">{p.branch}</span></div>
          {p.worktree && <div className="flex items-start gap-2 text-dim"><FolderOpen size={13} className="mt-0.5 shrink-0" /> <span className="break-all">{p.worktree}</span></div>}
        </div>
      )}
      {p.notes && <div className="mt-2 text-[12.5px] text-muted">{p.notes}</div>}
      {p.check && (
        <div className="mt-3 space-y-2 text-[12.5px]">
          <div className="flex flex-wrap gap-2">
            {p.check.tests && <span className={cn("rounded-full px-2.5 py-1", p.check.tests.ok ? "bg-ok/15 text-accent-soft" : "bg-bad/15 text-bad")}>tests: {p.check.tests.passed} passed, {p.check.tests.failed} failed</span>}
            {p.check.smoke ? <span className={cn("rounded-full px-2.5 py-1", p.check.smoke.ok ? "bg-ok/15 text-accent-soft" : "bg-bad/15 text-bad")}>smoke video: {p.check.smoke.ok ? "made" : "failed"} in {p.check.smoke.seconds}s</span>
              : <span className="rounded-full bg-chip px-2.5 py-1 text-dim">no smoke video</span>}
            <span className="rounded-full bg-chip px-2.5 py-1 text-muted">{p.check.diff.files} file{p.check.diff.files === 1 ? "" : "s"}, +{p.check.diff.added} −{p.check.diff.removed}</span>
          </div>
          {p.check.tests && !p.check.tests.ok && <pre className="max-h-48 overflow-auto rounded-2xl bg-[#0d070d] p-3 text-[11px] text-muted whitespace-pre-wrap">{p.check.tests.tail}</pre>}
          {p.check.smoke && !p.check.smoke.ok && <pre className="max-h-48 overflow-auto rounded-2xl bg-[#0d070d] p-3 text-[11px] text-muted whitespace-pre-wrap">{p.check.smoke.tail}</pre>}
          {p.check.diff.files > 0 && <Button size="sm" variant="ghost" onClick={() => setShowDiff(!showDiff)}>{showDiff ? "Hide the diff" : "Show the diff"}</Button>}
          {showDiff && <Diff id={p.id} />}
        </div>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {p.status === "proposed" && (
          <>
            <Button variant="primary" size="sm" disabled={act.isPending} onClick={() => act.mutate({ what: "approve" })}><Check size={14} /> Approve: make its branch</Button>
            <Input className="w-64" placeholder="Why not (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
            <Button variant="secondary" size="sm" disabled={act.isPending} onClick={() => act.mutate({ what: "reject", body: { reason } })}><X size={14} /> Reject</Button>
          </>
        )}
        {["waiting", "approved", "failed", "ready"].includes(p.status) && p.worktree && (
          <>
            <Button variant="primary" size="sm" disabled={act.isPending} onClick={() => act.mutate({ what: "check", body: { smoke } })}><FlaskConical size={14} /> {p.check ? "Check again" : "Check"}</Button>
            <label className="flex items-center gap-1.5 text-[12px] text-muted"><input type="checkbox" checked={smoke} onChange={(e) => setSmoke(e.target.checked)} /> with a smoke video</label>
            <Button variant="ghost" size="sm" disabled={act.isPending} onClick={() => act.mutate({ what: "close" })}>Close (keeps the branch)</Button>
          </>
        )}
        {p.status === "checking" && <span className="flex items-center gap-2 text-[12.5px] text-muted"><RefreshCw size={13} className="animate-spin" /> Running the tests{smoke ? " and a smoke video" : ""} in its worktree...</span>}
      </div>
      {p.status === "waiting" && !coder && <div className="mt-2 text-[11.5px] text-dim">Open the worktree folder in Claude Code (or your editor), follow .beera-proposal.md, commit on the branch, then press Check.</div>}
      {p.status === "ready" && <div className="mt-2 text-[11.5px] text-dim">To merge: <span className="font-mono">git merge {p.branch}</span> on your branch, when you are happy with the diff. Then Close.</div>}
      {act.error && <div className="mt-2"><ErrorBox error={(act.error as ApiError).error ?? act.error} /></div>}
    </Card>
  );
}

export function Proposals() {
  const q = useQuery({
    queryKey: ["proposals"], queryFn: () => api<List>("GET", "/api/proposals"),
    refetchInterval: (s) => (s.state.data?.proposals.some((p) => p.status === "checking" || p.status === "coding") ? 3000 : false),
  });
  const [pick, setPick] = useState("");
  const [showReport, setShowReport] = useState(false);
  const reports = q.data?.reports ?? [];
  const report = pick || reports[0]?.report || "";
  const text = useQuery({ queryKey: ["proposals", "report", report], enabled: !!report && showReport,
    queryFn: () => api<{ text: string; file: string }>("GET", `/api/reports/${report}`) });
  const review = useMutation({ mutationFn: () => api<{ report: string; proposals: number }>("POST", "/api/proposals/review"), onSuccess: (r) => { setPick(r.report); invalidate(); } });
  const note = useMutation({ mutationFn: () => api<{ report: string }>("POST", "/api/reports/daily"), onSuccess: (r) => { setPick(r.report); setShowReport(true); invalidate(); } });
  const isDaily = report.startsWith("daily-");
  const list = (q.data?.proposals ?? []).filter((p) => p.report === report);
  return (
    <div className="px-4 sm:px-8 pb-10 pt-1 max-w-[1100px] space-y-5">
      <Card className="p-5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="mr-auto text-[12.5px] text-muted max-w-[640px]">
            Every morning from 09:00 I write a short note on yesterday, and every Monday I look back at the whole week: quality-check failures, re-runs,
            render times, errors, your rejections and the viewer numbers. Each fix comes with an instruction you can paste to Claude. You approve; I never merge.
          </div>
          <Button variant="ghost" disabled={note.isPending} onClick={() => note.mutate()}><FileText size={14} /> Yesterday's note</Button>
          <Button variant="secondary" disabled={review.isPending} onClick={() => review.mutate()}><RefreshCw size={14} className={review.isPending ? "animate-spin" : ""} /> Review last week now</Button>
        </div>
        {reports.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap gap-1 rounded-full border border-line bg-panel/70 p-1">
              {reports.map((r) => (
                <button key={r.report} onClick={() => setPick(r.report)} className={cn("rounded-full px-3 py-1 text-[12px] cursor-pointer", r.report === report ? "bg-brand text-accent-ink font-semibold" : "text-muted hover:text-ink")}>
                  {r.report.startsWith("daily-") ? `day ${r.report.slice(6, 16)}` : `week of ${r.report.slice(7, 17)} · ${r.n}`}
                </button>
              ))}
            </div>
            <Button size="sm" variant="ghost" onClick={() => setShowReport(!showReport)}><FileText size={14} /> {showReport ? "Hide the report" : "Read the report"}</Button>
          </div>
        )}
        {showReport && text.data && (
          <div className="mt-3">
            <div className="text-[11.5px] text-dim break-all mb-1">{text.data.file}</div>
            <pre className="max-h-[460px] overflow-auto rounded-2xl bg-[#0d070d] p-4 text-[12px] leading-[1.5] text-muted whitespace-pre-wrap">{text.data.text}</pre>
          </div>
        )}
        <div className="mt-3 text-[11.5px] text-dim">
          Who makes the change: {q.data?.coder ? <span className="font-mono">{q.data.coder}</span> : "you, on the proposal's branch (no coding agent is set, so nothing here costs money)"}.
        </div>
        {review.error && <div className="mt-2"><ErrorBox error={(review.error as ApiError).error ?? review.error} /></div>}
      </Card>
      {q.error && <ErrorBox error={(q.error as ApiError).error ?? q.error} />}
      {reports.length === 0 && q.data && <Empty>No notes yet. The first daily note comes tomorrow from 09:00 and the weekly review on Monday, or press a button above.</Empty>}
      {isDaily && <Card className="p-5 text-[13px] text-muted">A daily note has no proposals of its own: read it above. What keeps happening becomes a proposal in Monday's review.</Card>}
      {report && !isDaily && list.length === 0 && reports.length > 0 && <Card className="p-5 text-[13px] text-muted">That week went smoothly: nothing happened often enough to be worth a change.</Card>}
      {list.length > 0 && <SectionTitle>Proposals, best value first</SectionTitle>}
      {list.map((p) => <Item key={p.id} p={p} coder={q.data?.coder ?? ""} />)}
    </div>
  );
}
