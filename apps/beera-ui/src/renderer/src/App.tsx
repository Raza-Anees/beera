import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Clapperboard, Gamepad2, Settings2, Power, BadgeCheck, Sparkles, LineChart, Wand2, CalendarClock, House, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import type { Job } from "@beera/shared";
import { api, statusQuery, useLink } from "./lib/api";
import { HelpCircle } from "lucide-react";
import { Button, Orb, PAGE, cn } from "./components/ui";
import { Home } from "./views/Home";
import { AmbientScene, Intro } from "./components/Scenes";
import { Jobs } from "./views/Jobs";
import { Approvals } from "./views/Approvals";
import { Ideas } from "./views/Ideas";
import { Analytics } from "./views/Analytics";
import { Proposals } from "./views/Proposals";
import { Plan } from "./views/Plan";
import { Games } from "./views/Games";
import { SettingsView } from "./views/Settings";

const VIEWS = [
  { id: "home", label: "Home", icon: House, say: "", steps: [] as string[] },
  { id: "jobs", label: "Videos", icon: Clapperboard, say: "Tell me a story and I'll make the video.", steps: ["Pick Story or Gameplay, then the game and the format.","Write each beat: what the voice says and what we see.","Press Make. Watch each stage below; the finished video goes to Approve."] },
  { id: "ideas", label: "Ideas", icon: Sparkles, say: "New ideas, never too close to what we made.", steps: ["Pick a game and press the button to write new ideas.","Read each idea. Approve the good ones, say why for the rest.","Approved ideas wait for the daily plan, or you make one now."] },
  { id: "approve", label: "Approve", icon: BadgeCheck, say: "Finished videos wait here for your yes. I never post without it.", steps: ["Watch the video and look at its thumbnail.","Approve it, or send it back with a note on what to fix.","Nothing is ever posted until you approve it."] },
  { id: "analytics", label: "Analytics", icon: LineChart, say: "Where viewers stayed, where they left, and what I learn from it.", steps: ["Pick a finished video on the left.","Paste or upload its numbers from YouTube Studio (CSV).","I score it and use what worked in the next ideas."] },
  { id: "plan", label: "Plan", icon: CalendarClock, say: "Every game's videos for today, the night renders, the disk and the backups.", steps: ["Turn on the daily plan to have videos made every day.","Choose the night hours when the heavy renders run.","Keep the disk tidy and the database backed up."] },
  { id: "proposals", label: "Proposals", icon: Wand2, say: "What I would change in myself, from last week's numbers. You decide.", steps: ["Read the daily note, or press the button to review the week.","Each proposal says what I would change and why.","You decide. Nothing changes until you say yes."] },
  { id: "games", label: "Games", icon: Gamepad2, say: "The games I make videos for, and their rules.", steps: ["Pick a game on the left.","Set its rules: what it may show, its look, its formats.","Every video for that game follows these rules."] },
  { id: "settings", label: "Settings", icon: Settings2, say: "My tools, my work pools and the core.", steps: ["Check that every tool has a tick.","Set how many jobs may run at once.","Choose the models that write the ideas and scripts."] },
] as const;
type View = (typeof VIEWS)[number]["id"];

const fromHash = (): View => {
  const h = location.hash.replace("#", "");
  return (VIEWS.find((v) => v.id === h)?.id ?? "home") as View;
};

/** Three plain steps under a screen's title: where to start and what happens next. Hidden per screen once read. */
function HowItWorks({ id, steps }: { id: string; steps: readonly string[] }) {
  const key = `beera.tips.${id}`;
  const [hidden, setHidden] = useState(() => localStorage.getItem(key) === "hidden");
  useEffect(() => setHidden(localStorage.getItem(key) === "hidden"), [key]);
  const toggle = (h: boolean) => { localStorage.setItem(key, h ? "hidden" : "shown"); setHidden(h); };
  if (!steps.length) return null;
  if (hidden) return (
    <div className="-mt-1 mb-2">
      <Button size="sm" variant="quiet" className="-ml-3.5" onClick={() => toggle(false)}><HelpCircle size={14} /> How this screen works</Button>
    </div>
  );
  return (
    <div className="mb-5">
    <section aria-label="How this screen works" className="flex flex-col gap-3 rounded-2xl border border-accent/20 bg-[linear-gradient(120deg,rgb(255_77_157/0.08),rgb(184_102_255/0.05))] p-3.5 md:flex-row md:items-center">
      <ol className="m-0 grid flex-1 list-none gap-2.5 p-0 md:grid-cols-3">
        {steps.map((t, i) => (
          <li key={i} className="flex items-start gap-2.5 text-[13px] leading-snug text-soft">
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand text-[12px] font-bold text-accent-ink">{i + 1}</span>
            <span className="pt-0.5">{t}</span>
          </li>
        ))}
      </ol>
      <Button size="sm" variant="quiet" className="self-end shrink-0 md:self-center" onClick={() => toggle(true)}>Got it, hide</Button>
    </section>
    </div>
  );
}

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
          <span className={cn(pill, "max-sm:hidden")} title="Work pools: busy / size">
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
  // the side menu folds to icons on wide screens; remembered between visits
  const [slim, setSlim] = useState(() => localStorage.getItem("beera.nav") === "slim");
  const fold = () => { localStorage.setItem("beera.nav", slim ? "wide" : "slim"); setSlim(!slim); };
  const current = VIEWS.find((v) => v.id === view)!;
  const waiting = useQuery({ queryKey: ["reviews", "pending"], queryFn: () => api<Job[]>("GET", "/api/reviews?status=pending"), enabled: link === "online" }).data?.length ?? 0;
  return (
    <div className="flex h-full flex-col lg:flex-row">
      <Intro />
      <nav aria-label="Main" className={cn("relative shrink-0 border-[#22121f] bg-[#0f0812] flex items-center justify-between gap-0.5 overflow-x-auto border-b px-2 py-1.5 sm:justify-start sm:gap-1 sm:px-3 sm:py-2 lg:flex-col lg:items-stretch lg:gap-0 lg:overflow-visible lg:border-b-0 lg:border-r lg:py-6 lg:transition-[width] lg:duration-200 motion-reduce:transition-none",
        slim ? "lg:w-[84px] lg:px-3" : "lg:w-[232px] lg:px-4")}>
        <div className={cn("flex shrink-0 items-center lg:pb-7", slim ? "lg:flex-col lg:gap-4" : "lg:justify-between")}>
        <a href="#home" title={slim ? "Beera, home" : undefined} className="flex shrink-0 items-center gap-3 px-2 no-underline text-ink max-sm:hidden lg:px-1">
          <Orb size={38} className="max-lg:!h-8 max-lg:!w-8" />
          <div className={cn("max-sm:hidden", slim && "lg:hidden")}>
            <div className="font-display text-[22px] font-bold leading-none tracking-[-0.02em]">Beera</div>
            <div className="text-[12px] text-dim mt-1 max-lg:hidden">your video agent</div>
          </div>
        </a>
        <button type="button" onClick={fold} aria-label={slim ? "Open the side menu" : "Fold the side menu"} title={slim ? "Open the side menu" : "Fold the side menu"}
          aria-expanded={!slim} className="hidden lg:grid h-9 w-9 shrink-0 cursor-pointer place-items-center rounded-xl text-dim transition-colors hover:bg-accent/8 hover:text-ink">
          {slim ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
        </button>
        </div>
        {VIEWS.map((v) => (
          <a
            key={v.id}
            href={`#${v.id}`}
            aria-current={view === v.id ? "page" : undefined}
            title={slim ? v.label : undefined}
            className={cn(slim && "lg:justify-center lg:!px-0",
              "relative flex shrink-0 items-center gap-2 rounded-2xl px-2 h-10 sm:px-3 sm:h-11 text-[14px] no-underline transition-colors lg:mb-1 lg:gap-3 lg:px-4",
              view === v.id ? "bg-brand-soft text-ink font-semibold shadow-[inset_0_0_0_1px_rgb(255_140_198/0.28)]" : "text-muted hover:text-ink hover:bg-accent/8",
            )}
          >
            <v.icon size={18} className={view === v.id ? "text-accent-soft" : ""} />
            <span className={cn("max-md:sr-only", slim && "lg:sr-only")}>{v.label}</span>
            {v.id === "approve" && waiting > 0 && <span className={cn(slim && "lg:absolute lg:right-1 lg:top-0.5 lg:!ml-0 lg:h-[18px] lg:min-w-[18px] lg:text-[10px]", "max-md:absolute max-md:-right-0.5 max-md:-top-0.5 max-md:h-4 max-md:min-w-4 max-md:text-[9.5px] lg:ml-auto grid h-6 min-w-6 place-items-center rounded-full bg-brand px-1.5 text-[11px] font-bold text-accent-ink")}>{waiting}</span>}
          </a>
        ))}
        <div title={slim ? (link === "online" ? "Beera is online" : "Beera is resting") : undefined}
          className={cn("mt-auto rounded-2xl border border-line bg-panel items-center gap-3 hidden lg:flex", slim ? "justify-center p-3" : "p-4")}>
          <span className={cn("breathe h-3 w-3 shrink-0 rounded-full", link === "online" ? "bg-accent shadow-[0_0_14px_#ff4d9d]" : "bg-bad")} />
          <div className={cn("text-[12px] leading-snug text-muted", slim && "hidden")}>
            <div className="font-semibold text-ink">{link === "online" ? "Beera is online" : link === "connecting" ? "Waking up..." : "Beera is resting"}</div>
            Closing this window keeps me working in the tray.
          </div>
        </div>
      </nav>
      <main className="relative flex-1 min-w-0 min-h-0 flex flex-col">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="ambient absolute -top-64 -right-40 h-[720px] w-[720px] rounded-full" />
          {view !== "home" && <AmbientScene />}
          {/* Home draws its butterfly here, so the dust can spread behind the status bar too */}
          <div id="scene-layer" className="absolute inset-0" />
        </div>
        <header className={cn(PAGE, "relative shrink-0 pt-5 sm:pt-7 pb-4 sm:pb-5 flex flex-wrap items-end justify-between gap-4")}>
          {current.say ? (
            <div key={view} className="page-in flex items-center gap-4">
              {/* like Home: Beera's orb, here with the screen's own icon in it */}
              <div className="relative grid h-14 w-14 shrink-0 place-items-center">
                <div aria-hidden="true" className="spin absolute -inset-1.5 rounded-full border border-dashed border-accent-soft/40" />
                <Orb size={48} className="!shadow-[0_0_26px_rgb(255_77_157/0.55),0_0_60px_rgb(166_107_255/0.25)]" />
                <current.icon size={20} strokeWidth={2.2} aria-hidden="true" className="absolute text-white drop-shadow-[0_1px_6px_rgb(26_6_18/0.7)]" />
              </div>
              <div>
                <h1 className="font-display text-[24px] sm:text-[30px] font-bold leading-tight tracking-[-0.02em] text-brand-grad">{current.label}</h1>
                <div className="text-[14px] text-muted mt-1">{current.say}</div>
              </div>
            </div>
          ) : <span />}
          <StatusBar />
        </header>
        <div key={view} className="page-in relative flex-1 overflow-auto">
          <div className={cn(PAGE, "pb-10 pt-1", view === "home" && "flex min-h-full flex-col justify-center")}>
            <HowItWorks id={current.id} steps={current.steps} />
            {view === "home" && <Home />}
            {view === "jobs" && <Jobs />}
            {view === "ideas" && <Ideas />}
            {view === "approve" && <Approvals />}
            {view === "analytics" && <Analytics />}
            {view === "plan" && <Plan />}
            {view === "proposals" && <Proposals />}
            {view === "games" && <Games />}
            {view === "settings" && <SettingsView />}
          </div>
        </div>
      </main>
    </div>
  );
}
