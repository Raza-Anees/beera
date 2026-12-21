import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Clapperboard, Gamepad2, Settings2, Power, BadgeCheck, Sparkles, LineChart, Wand2, CalendarClock } from "lucide-react";
import type { Job } from "@beera/shared";
import { api, statusQuery, useLink } from "./lib/api";
import { Button, Orb, cn } from "./components/ui";
import { Jobs } from "./views/Jobs";
import { Approvals } from "./views/Approvals";
import { Ideas } from "./views/Ideas";
import { Analytics } from "./views/Analytics";
import { Proposals } from "./views/Proposals";
import { Plan } from "./views/Plan";
import { Games } from "./views/Games";
import { SettingsView } from "./views/Settings";

const VIEWS = [
  { id: "jobs", label: "Videos", icon: Clapperboard, say: "Tell me a story and I'll make the video." },
  { id: "ideas", label: "Ideas", icon: Sparkles, say: "New ideas, never too close to what we made." },
  { id: "approve", label: "Approve", icon: BadgeCheck, say: "Finished videos wait here for your yes. I never post without it." },
  { id: "analytics", label: "Analytics", icon: LineChart, say: "Where viewers stayed, where they left, and what I learn from it." },
  { id: "plan", label: "Plan", icon: CalendarClock, say: "Every game's videos for today, the night renders, the disk and the backups." },
  { id: "proposals", label: "Proposals", icon: Wand2, say: "What I would change in myself, from last week's numbers. You decide." },
  { id: "games", label: "Games", icon: Gamepad2, say: "The games I make videos for, and their rules." },
  { id: "settings", label: "Settings", icon: Settings2, say: "My tools, my work pools and the core." },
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
  const dot = link === "online" ? "bg-accent shadow-[0_0_10px_#ff4d9d]" : link === "connecting" ? "bg-run" : "bg-bad";
  const pill = "inline-flex h-8 items-center gap-2 rounded-full border border-line bg-panel px-3 tabular-nums";
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 text-[12px] text-muted">
      <span className={pill} title={s?.pid ? `process ${s.pid}` : undefined}>
        <span className={cn("h-2 w-2 rounded-full", dot)} />
        {link === "online" ? `Core ${s?.version ?? ""}` : link === "connecting" ? "Connecting to the core..." : "Core not running"}
      </span>
      {s && link === "online" && (
        <>
          <span className={pill} title="Work pools: busy / size">
            {s.pools.map((p, i) => (
              <span key={p.pool}>
                {i > 0 && <span className="text-dim mr-2">·</span>}
                <span className="uppercase">{p.pool}</span> {p.busy}/{p.size}
                {p.queued > 0 && <span className="text-dim"> +{p.queued}</span>}
              </span>
            ))}
          </span>
          <span className={pill}>
            {s.jobs.running} running · {s.jobs.queued} queued · {s.jobs.done} done{s.jobs.failed ? ` · ${s.jobs.failed} failed` : ""}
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

  const link = useLink((s) => s.state);
  const current = VIEWS.find((v) => v.id === view)!;
  const waiting = useQuery({ queryKey: ["reviews", "pending"], queryFn: () => api<Job[]>("GET", "/api/reviews?status=pending"), enabled: link === "online" }).data?.length ?? 0;
  return (
    <div className="flex h-full">
      <nav className="w-[232px] shrink-0 border-r border-[#22121f] bg-[#0f0812] flex flex-col px-4 py-6">
        <div className="flex items-center gap-3 px-2 pb-7">
          <Orb size={38} />
          <div>
            <div className="font-display text-[22px] font-bold leading-none tracking-[-0.02em]">Beera</div>
            <div className="text-[12px] text-dim mt-1">your video agent</div>
          </div>
        </div>
        {VIEWS.map((v) => (
          <a
            key={v.id}
            href={`#${v.id}`}
            aria-current={view === v.id ? "page" : undefined}
            className={cn(
              "mb-1 flex items-center gap-3 rounded-2xl px-4 h-11 text-[14px] no-underline transition-colors",
              view === v.id ? "bg-brand-soft text-ink font-semibold shadow-[inset_0_0_0_1px_rgb(255_140_198/0.28)]" : "text-muted hover:text-ink hover:bg-accent/8",
            )}
          >
            <v.icon size={18} className={view === v.id ? "text-accent-soft" : ""} />
            {v.label}
            {v.id === "approve" && waiting > 0 && <span className="ml-auto grid h-6 min-w-6 place-items-center rounded-full bg-brand px-1.5 text-[11px] font-bold text-accent-ink">{waiting}</span>}
          </a>
        ))}
        <div className="mt-auto rounded-2xl border border-line bg-panel p-4 flex items-center gap-3">
          <span className={cn("breathe h-3 w-3 shrink-0 rounded-full", link === "online" ? "bg-accent shadow-[0_0_14px_#ff4d9d]" : "bg-bad")} />
          <div className="text-[12px] leading-snug text-muted">
            <div className="font-semibold text-ink">{link === "online" ? "Beera is online" : link === "connecting" ? "Waking up..." : "Beera is resting"}</div>
            Closing this window keeps me working in the tray.
          </div>
        </div>
      </nav>
      <main className="relative flex-1 min-w-0 flex flex-col">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="ambient absolute -top-64 -right-40 h-[720px] w-[720px] rounded-full" />
        </div>
        <header className="relative shrink-0 px-8 pt-7 pb-5 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-[28px] font-semibold leading-tight tracking-[-0.02em]">{current.label}</h1>
            <div className="text-[14px] text-muted mt-1">{current.say}</div>
          </div>
          <StatusBar />
        </header>
        <div key={view} className="relative flex-1 overflow-auto">
          {view === "jobs" && <Jobs />}
          {view === "ideas" && <Ideas />}
        {view === "approve" && <Approvals />}
          {view === "analytics" && <Analytics />}
        {view === "plan" && <Plan />}
        {view === "proposals" && <Proposals />}
        {view === "games" && <Games />}
          {view === "settings" && <SettingsView />}
        </div>
      </main>
    </div>
  );
}
