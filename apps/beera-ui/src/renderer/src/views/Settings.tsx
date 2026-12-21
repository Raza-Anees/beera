import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { RefreshCw, Save, CheckCircle2, XCircle, MinusCircle } from "lucide-react";
import type { LlmStatus, Settings, ToolInfo } from "@beera/shared";
import { api, ApiError, queryClient, statusQuery } from "../lib/api";
import { Button, Card, ErrorBox, Field, Input, SectionTitle } from "../components/ui";

const SOURCE = { setting: "set here", env: "environment variable", path: "system PATH", search: "found automatically", none: "" } as const;

function Tools({ settings }: { settings: Settings }) {
  const tools = useQuery({ queryKey: ["tools"], queryFn: () => api<ToolInfo[]>("GET", "/api/tools") });
  const detect = useMutation({ mutationFn: () => api<ToolInfo[]>("POST", "/api/tools/detect"), onSuccess: (d) => queryClient.setQueryData(["tools"], d) });
  const [paths, setPaths] = useState<Record<string, string>>(settings.tool_paths);
  const save = useMutation({
    mutationFn: () => api<Settings>("PUT", "/api/settings", { tool_paths: paths }),
    onSuccess: (s) => { queryClient.setQueryData(["settings"], s); detect.mutate(); },
  });
  return (
    <Card className="p-6">
      <SectionTitle right={<Button size="sm" onClick={() => detect.mutate()} disabled={detect.isPending}><RefreshCw size={13} className={detect.isPending ? "animate-spin" : ""} /> Find again</Button>}>
        Tools
      </SectionTitle>
      <div className="divide-y divide-line">
        {(tools.data ?? []).map((t) => (
          <div key={t.id} className="grid grid-cols-[22px_minmax(0,1fr)_auto] sm:grid-cols-[22px_160px_70px_minmax(0,1fr)] items-center gap-x-3 gap-y-1 py-2.5 [&>*:nth-child(4)]:max-sm:col-span-3">
            {t.path && t.version ? <CheckCircle2 size={16} className="text-ok" /> : t.required ? <XCircle size={16} className="text-bad" /> : <MinusCircle size={16} className="text-dim" />}
            <div>
              <div className="text-[13px] font-medium">{t.label}</div>
              <div className="text-[11px] text-dim">{t.version ? SOURCE[t.source] : t.required ? "not found" : "optional, not found"}</div>
            </div>
            <div className="font-mono text-[12px] tabular-nums">{t.version ?? "-"}</div>
            <div className="min-w-0">
              <Input className="font-mono text-[12px]" placeholder={t.path ?? "auto-detect"} value={paths[t.id] ?? ""} onChange={(e) => setPaths({ ...paths, [t.id]: e.target.value })} />
              {(!t.version || t.source === "setting") && <div className="text-[11px] text-dim mt-1">{t.hint}</div>}
            </div>
          </div>
        ))}
        {tools.isLoading && <div className="py-6 text-dim">Looking for tools (Blender takes a few seconds)...</div>}
      </div>
      <div className="flex items-center gap-3 mt-3">
        <Button onClick={() => save.mutate()} disabled={save.isPending}><Save size={13} /> Save tool paths</Button>
        <span className="text-[12px] text-dim">Leave a path empty to find it automatically.</span>
      </div>
      {save.error && <div className="mt-2"><ErrorBox error={(save.error as ApiError).error} /></div>}
    </Card>
  );
}

function Pools({ settings }: { settings: Settings }) {
  const [s, setS] = useState(settings);
  useEffect(() => setS(settings), [settings]);
  const save = useMutation({
    mutationFn: () => api<Settings>("PUT", "/api/settings", { pools: s.pools, python_venv: s.python_venv, remotion_project: s.remotion_project }),
    onSuccess: (d) => { queryClient.setQueryData(["settings"], d); void queryClient.invalidateQueries({ queryKey: ["status"] }); void queryClient.invalidateQueries({ queryKey: ["tools"] }); },
  });
  const pool = (k: keyof Settings["pools"], v: number) => setS({ ...s, pools: { ...s.pools, [k]: v } });
  return (
    <Card className="p-6">
      <SectionTitle>Work pools and folders</SectionTitle>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Field label="GPU jobs at once" hint="Blender renders. Keep at 1: a second render on the same card is slower, not faster.">
          <Input type="number" min={1} max={4} value={s.pools.gpu} onChange={(e) => pool("gpu", Number(e.target.value))} />
        </Field>
        <Field label="CPU jobs at once" hint="Voice, word timing, ffmpeg, Remotion.">
          <Input type="number" min={1} max={32} value={s.pools.cpu} onChange={(e) => pool("cpu", Number(e.target.value))} />
        </Field>
        <Field label="Network jobs at once" hint="Language-model calls, uploads.">
          <Input type="number" min={1} max={8} value={s.pools.net} onChange={(e) => pool("net", Number(e.target.value))} />
        </Field>
        <Field label="Python venv folder" className="col-span-3" hint="Leave empty to find it (python/.venv, or the climb-short venv).">
          <Input className="font-mono text-[12px]" value={s.python_venv} onChange={(e) => setS({ ...s, python_venv: e.target.value })} />
        </Field>
        <Field label="Remotion project folder" className="col-span-3" hint="Leave empty to find it (remotion/, or the mc-shorts project).">
          <Input className="font-mono text-[12px]" value={s.remotion_project} onChange={(e) => setS({ ...s, remotion_project: e.target.value })} />
        </Field>
      </div>
      <Button className="mt-3" variant="primary" onClick={() => save.mutate()} disabled={save.isPending}><Save size={13} /> Save</Button>
      {save.error && <div className="mt-2"><ErrorBox error={(save.error as ApiError).error} /></div>}
    </Card>
  );
}

// Phase 4: the language model. Ollama is free and runs here; Claude costs money and is not set up.
function Models({ settings }: { settings: Settings }) {
  const [m, setM] = useState(settings.llm);
  useEffect(() => setM(settings.llm), [settings]);
  const status = useQuery({ queryKey: ["llm"], queryFn: () => api<LlmStatus>("GET", "/api/llm"), refetchInterval: 15000 });
  const save = useMutation({
    mutationFn: () => api<Settings>("PUT", "/api/settings", { llm: m }),
    onSuccess: (d) => { queryClient.setQueryData(["settings"], d); void queryClient.invalidateQueries({ queryKey: ["llm"] }); },
  });
  const s = status.data;
  return (
    <Card className="p-6">
      <SectionTitle>Models</SectionTitle>
      <div className="mb-3 text-[12.5px] text-muted">
        {!s ? "Checking..." : s.ready ? <><CheckCircle2 size={13} className="inline -mt-0.5 text-accent-soft" /> Ollama is running and both models are here.</>
          : !s.running ? <><XCircle size={13} className="inline -mt-0.5 text-warn" /> Ollama is not running at {s.url}.</>
          : <><MinusCircle size={13} className="inline -mt-0.5 text-warn" /> Not downloaded yet: {s.missing.join(", ")}</>}
        {s && <div className="mt-1 text-dim">{s.calls_this_month} model calls this month, ${s.spent_this_month_usd.toFixed(2)} spent.</div>}
      </div>
      <div className="space-y-3">
        <Field label="Writes ideas and scripts" hint="Free, runs on this PC. qwen2.5:7b fits in 8 GB; qwen2.5:14b writes better on the 6800 XT.">
          <Input value={m.model} onChange={(e) => setM({ ...m, model: e.target.value })} />
        </Field>
        <Field label="Compares meaning (similarity)">
          <Input value={m.embed_model} onChange={(e) => setM({ ...m, embed_model: e.target.value })} />
        </Field>
        <Field label="Ollama address">
          <Input value={m.ollama_url} onChange={(e) => setM({ ...m, ollama_url: e.target.value })} />
        </Field>
        <div className="text-[12px] text-dim">Claude is off: it costs money. Ask me if you ever want it, with a monthly budget.</div>
      </div>
      <Button className="mt-3" variant="primary" onClick={() => save.mutate()} disabled={save.isPending}><Save size={13} /> Save</Button>
      {save.error && <div className="mt-2"><ErrorBox error={(save.error as ApiError).error} /></div>}
    </Card>
  );
}

function Improve({ settings }: { settings: Settings }) {
  const [m, setM] = useState(settings.improve);
  useEffect(() => setM(settings.improve), [settings]);
  const save = useMutation({ mutationFn: () => api<Settings>("PUT", "/api/settings", { improve: m }), onSuccess: (d) => queryClient.setQueryData(["settings"], d) });
  return (
    <Card className="p-6">
      <SectionTitle>Improving Beera</SectionTitle>
      <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={m.weekly} onChange={(e) => setM({ ...m, weekly: e.target.checked })} /> Write the weekly review every Monday from 09:00</label>
      <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={m.daily} onChange={(e) => setM({ ...m, daily: e.target.checked })} /> Write a daily note on yesterday every morning from 09:00</label>
      <Field className="mt-3" label="Coding agent for approved proposals" hint="Leave empty to make the change yourself on the proposal's branch. A command such as: claude -p (Claude Code may cost money on your plan).">
        <Input value={m.coder} placeholder="empty: you do the change" onChange={(e) => setM({ ...m, coder: e.target.value })} />
      </Field>
      <Button className="mt-3" variant="primary" onClick={() => save.mutate()} disabled={save.isPending}><Save size={13} /> Save</Button>
      {save.error && <div className="mt-2"><ErrorBox error={(save.error as ApiError).error} /></div>}
    </Card>
  );
}

function CoreBox() {
  const st = useQuery(statusQuery);
  return (
    <Card className="p-6">
      <SectionTitle>Core</SectionTitle>
      {st.data && (
        <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-y-1.5 text-[13px]">
          <dt className="text-dim">Version</dt><dd>{st.data.version}</dd>
          <dt className="text-dim">Process</dt><dd>{st.data.pid}</dd>
          <dt className="text-dim">Running since</dt><dd>{new Date(st.data.started_at).toLocaleString()}</dd>
          <dt className="text-dim">Beera folder</dt><dd className="font-mono text-[12px] break-all">{st.data.home}</dd>
        </dl>
      )}
      <div className="flex gap-2 mt-3">
        <Button variant="danger" onClick={() => void window.beera?.stopCore()}>Stop core</Button>
        <Button onClick={() => void window.beera?.startCore()}>Start core</Button>
      </div>
      <p className="text-[12px] text-dim mt-2">Stopping the core pauses every job. Starting it again carries on from the last checkpoint.</p>
    </Card>
  );
}

export function SettingsView() {
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => api<Settings>("GET", "/api/settings") });
  if (settings.error) return <div className="p-6"><ErrorBox error={(settings.error as ApiError).error} /></div>;
  if (!settings.data) return <div className="p-6 text-dim">Loading...</div>;
  return (
    <div className="px-4 sm:px-8 pb-10 pt-1 grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_380px] gap-6 max-w-[1300px] items-start">
      <div className="space-y-5">
        <Tools settings={settings.data} />
      </div>
      <div className="space-y-5">
        <Pools settings={settings.data} />
        <Models settings={settings.data} />
        <Improve settings={settings.data} />
        <CoreBox />
      </div>
    </div>
  );
}
