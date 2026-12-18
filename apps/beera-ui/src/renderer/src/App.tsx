import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Clapperboard, Gamepad2, Settings2, Power } from "lucide-react";
import { statusQuery, useLink } from "./lib/api";
import { Button, cn } from "./components/ui";
import { Jobs } from "./views/Jobs";
import { Games } from "./views/Games";
import { SettingsView } from "./views/Settings";

const VIEWS = [
  { id: "jobs", label: "Jobs", icon: Clapperboard },
  { id: "games", label: "Games", icon: Gamepad2 },
  { id: "settings", label: "Settings", icon: Settings2 },
] as const;
type View = (typeof VIEWS)[number]["id"];

const fromHash = (): View => {
  const h = location.hash.replace("#", "");
  return (VIEWS.find((v) => v.id === h)?.id ?? "jobs") as View;
};

function StatusBar() {
  const link = useLink((s) => s.state);
  const live = useLink((s) => s.status);
  const q = useQuery(statusQuery);
  const s = q.data ?? live;
  const dot = link === "online" ? "bg-ok" : link === "connecting" ? "bg-accent" : "bg-bad";
  return (
    <div className="flex items-center gap-5 text-[12px] text-dim">
      <span className="flex items-center gap-2">
        <span className={cn("h-2 w-2 rounded-full", dot)} />
        {link === "online" ? `Core ${s?.version ?? ""} · process ${s?.pid ?? "?"}` : link === "connecting" ? "Connecting to core..." : "Core not running"}
      </span>
      {s && link === "online" && (
        <>
          {s.pools.map((p) => (
            <span key={p.pool} className="tabular-nums">
              <span className="uppercase">{p.pool}</span> {p.busy}/{p.size}
              {p.queued > 0 && <span className="text-dim/70"> +{p.queued} waiting</span>}
            </span>
          ))}
          <span className="tabular-nums">
            jobs: {s.jobs.running} running · {s.jobs.queued} queued · {s.jobs.done} done{s.jobs.failed ? ` · ${s.jobs.failed} failed` : ""}
          </span>
        </>
      )}
      {link === "offline" && (
        <Button size="sm" variant="primary" onClick={() => void window.beera?.startCore()}>
          <Power size={13} /> Start core
        </Button>
      )}
    </div>
  );
}

export function App() {
  const [view, setView] = useState<View>(fromHash);
  useEffect(() => {
    const on = () => setView(fromHash());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  return (
    <div className="flex h-full">
      <nav className="w-[200px] shrink-0 border-r border-line bg-panel flex flex-col">
        <div className="px-5 pt-5 pb-6">
          <div className="text-[22px] font-black tracking-tight leading-none">
            BEER<span className="text-accent">A</span>
          </div>
          <div className="text-[11px] text-dim mt-1.5">game-video control centre</div>
        </div>
        {VIEWS.map((v) => (
          <a
            key={v.id}
            href={`#${v.id}`}
            className={cn(
              "mx-2 mb-0.5 flex items-center gap-2.5 rounded-md px-3 h-9 text-[13px] no-underline",
              view === v.id ? "bg-panel-2 text-ink" : "text-dim hover:text-ink hover:bg-panel-2/60",
            )}
          >
            <v.icon size={16} className={view === v.id ? "text-accent" : ""} />
            {v.label}
          </a>
        ))}
        <div className="mt-auto p-4 text-[11px] leading-relaxed text-dim/70">
          Phase 2: real videos from a typed idea. Closing this window keeps the core running in the tray.
        </div>
      </nav>
      <main className="flex-1 min-w-0 flex flex-col">
        <header className="h-12 shrink-0 border-b border-line px-6 flex items-center justify-between">
          <h1 className="text-[15px] font-semibold">{VIEWS.find((v) => v.id === view)!.label}</h1>
          <StatusBar />
        </header>
        <div className="flex-1 overflow-auto">
          {view === "jobs" && <Jobs />}
          {view === "games" && <Games />}
          {view === "settings" && <SettingsView />}
        </div>
      </main>
    </div>
  );
}
