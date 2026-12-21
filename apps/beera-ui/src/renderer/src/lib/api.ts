// Talks to beera-core: HTTP for requests, a WebSocket for live updates.
import { QueryClient } from "@tanstack/react-query";
import { create } from "zustand";
import type { CoreEvent, CoreStatus, Job, Stage, StageError } from "@beera/shared";

type Conn = { port: number; token: string; pid: number; started_at: string };

declare global {
  interface Window {
    beera?: {
      connection: () => Promise<Conn | null>;
      startCore: () => Promise<Conn>;
      stopCore: () => Promise<boolean>;
      openPath: (p: string) => Promise<string>;
    };
  }
}

export class ApiError extends Error {
  error: StageError;
  constructor(error: StageError) {
    super(error.message);
    this.error = error;
  }
}

type LinkState = { state: "connecting" | "online" | "offline"; status: CoreStatus | null; logs: Record<string, string[]> };
export const useLink = create<LinkState>(() => ({ state: "connecting", status: null, logs: {} }));

let conn: Conn | null = null;

// in a plain browser tab on the dev server (no Electron), the dev server tells the page where the core is
async function devConnection(): Promise<Conn | null> {
  if (window.beera || !(import.meta as { env?: { DEV?: boolean } }).env?.DEV) return null;
  try {
    const r = await fetch("/__beera/connection");
    return r.ok ? ((await r.json()) as Conn | null) : null;
  } catch {
    return null;
  }
}

async function connection(fresh = false) {
  if (!conn || fresh) conn = (await window.beera?.connection()) ?? (await devConnection());
  if (!conn) throw new ApiError({ kind: "tool_missing", message: "Beera core is not running.", hint: "Start it from the tray icon.", retryable: true });
  return conn;
}

export async function api<T>(method: string, url: string, body?: unknown): Promise<T> {
  for (let tryNo = 0; tryNo < 2; tryNo++) {
    const c = await connection(tryNo > 0);
    try {
      const r = await fetch(`http://127.0.0.1:${c.port}${url}`, {
        method,
        headers: { authorization: `Bearer ${c.token}`, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const data = await r.json();
      if (r.status === 401 && tryNo === 0) continue;       // the core restarted with a new token
      if (!r.ok) throw new ApiError(data.error);
      return data as T;
    } catch (e) {
      if (e instanceof ApiError || tryNo > 0) throw e;
    }
  }
  throw new ApiError({ kind: "internal", message: "Could not reach Beera core.", hint: "Start it from the tray icon.", retryable: true });
}

/** Address of a file a job made (a picture, the video), for <img> and <video>, which cannot send the token header. */
export async function fileUrl(jobId: string, rel: string) {
  const c = await connection();
  return `http://127.0.0.1:${c.port}/api/jobs/${jobId}/file?path=${encodeURIComponent(rel)}&token=${c.token}`;
}

export const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 2000 } },
});

function upsertJob(job: Job) {
  queryClient.setQueryData<Job[]>(["jobs"], (old) => {
    if (!old) return old;
    const i = old.findIndex((j) => j.id === job.id);
    if (i === -1) return [job, ...old];
    const next = old.slice();
    next[i] = job;
    return next;
  });
  queryClient.setQueryData(["job", job.id], job);
}

function upsertStage(stage: Stage) {
  const patch = (j: Job | undefined) =>
    j && j.id === stage.job_id ? { ...j, stages: j.stages.map((s) => (s.id === stage.id ? stage : s)) } : j;
  queryClient.setQueryData<Job[]>(["jobs"], (old) => old?.map((j) => patch(j)!));
  queryClient.setQueryData<Job>(["job", stage.job_id], (j) => patch(j));
}

function onEvent(ev: CoreEvent) {
  switch (ev.type) {
    case "hello":
    case "status":
      useLink.setState({ status: ev.status });
      break;
    case "job":
      upsertJob(ev.job);
      void queryClient.invalidateQueries({ queryKey: ["status"] });
      if (ev.job.status === "done" || ev.job.review.status !== "none") void queryClient.invalidateQueries({ queryKey: ["reviews"] });
      if (ev.job.kind === "ideas" || ev.job.kind === "video") void queryClient.invalidateQueries({ queryKey: ["ideas"] });
      break;
    case "stage":
      upsertStage(ev.stage);
      break;
    case "log": {
      const key = `${ev.job_id}:${ev.idx}`;
      useLink.setState((s) => ({ logs: { ...s.logs, [key]: [...(s.logs[key] ?? []).slice(-400), ev.line] } }));
      break;
    }
    case "games":
      void queryClient.invalidateQueries({ queryKey: ["games"] });
      break;
  }
}

let ws: WebSocket | null = null;
let retryMs = 500;

export async function connectLive() {
  try {
    const c = await connection(true);
    ws = new WebSocket(`ws://127.0.0.1:${c.port}/ws?token=${c.token}`);
    ws.onopen = () => {
      retryMs = 500;
      useLink.setState({ state: "online" });
      void queryClient.invalidateQueries();
    };
    ws.onmessage = (m) => onEvent(JSON.parse(String(m.data)) as CoreEvent);
    ws.onclose = () => {
      useLink.setState({ state: "offline" });
      setTimeout(connectLive, retryMs);
      retryMs = Math.min(retryMs * 2, 5000);
    };
  } catch {
    useLink.setState({ state: "offline" });
    setTimeout(connectLive, retryMs);
    retryMs = Math.min(retryMs * 2, 5000);
  }
}

// the status counts also come from a slower poll, in case an event is missed
export const statusQuery = { queryKey: ["status"], queryFn: () => api<CoreStatus>("GET", "/api/status"), refetchInterval: 5000 };
