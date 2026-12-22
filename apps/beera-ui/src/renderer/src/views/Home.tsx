// Home: Beera in the middle, two wings of modules joined to her like a butterfly.
// Left wing "Make" (new video, ideas, plan, games); right wing "Grow" (approve, analytics, proposals, settings).
// Live: the job being made right now, the videos waiting for a yes, the games, the work pools.
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import type { LucideIcon } from "lucide-react";
import { BadgeCheck, CalendarClock, Clapperboard, Gamepad2, LineChart, Plus, Settings2, Sparkles, Wand2 } from "lucide-react";
import type { Job } from "@beera/shared";
import { api, statusQuery, useLink } from "../lib/api";
import { Orb, cn, buttonLook } from "../components/ui";
import { ButterflyScene } from "../components/Scenes";

type Mod = { href: string; label: string; line: string; icon: LucideIcon; badge?: string };

function Module({ m, small, violet }: { m: Mod; small?: boolean; violet?: boolean }) {
  return (
    <a
      href={m.href}
      className={cn(
        "group relative flex flex-col no-underline text-ink rounded-[18px] border border-line-2 bg-[rgb(11_6_16/0.55)]",
        "transition duration-200 hover:-translate-y-0.5 hover:border-accent hover:bg-accent/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-soft",
        small ? "gap-2 p-3.5" : "gap-2.5 p-4",
      )}
    >
      <m.icon size={small ? 22 : 24} className={violet ? "text-[#c9a0ff]" : "text-accent-soft"} aria-hidden="true" />
      <span className={cn("font-semibold", small ? "text-[15px]" : "text-[16px]")}>{m.label}</span>
      <span className="text-[13px] leading-snug text-muted">{m.line}</span>
      {m.badge && (
        <span className="absolute right-3 top-3 grid h-6 min-w-6 place-items-center rounded-full bg-brand px-1.5 text-[11px] font-bold text-accent-ink">{m.badge}</span>
      )}
    </a>
  );
}

type Pt = { x: number; y: number };
type Geo = { w: number; h: number; c: Pt; top: number; ends: Pt[] };

/** Curved wires from Beera's orb to the inner edge of each wing, measured from the page as it is laid out. */
function Wires({ box, orb, wings, flowLeft, flowRight }: {
  box: RefObject<HTMLDivElement | null>; orb: RefObject<HTMLDivElement | null>; wings: RefObject<HTMLElement | null>[]; flowLeft: boolean; flowRight: boolean;
}) {
  const [g, setG] = useState<Geo | null>(null);
  useEffect(() => {                                                 // after commit: the wings that follow in the markup have their refs by now
    const measure = () => {
      const b = box.current?.getBoundingClientRect(), o = orb.current?.getBoundingClientRect();
      if (!b || !o) return;
      const ws = wings.map((w) => w.current?.getBoundingClientRect());
      if (ws.some((w) => !w)) return;
      const c = { x: o.left + o.width / 2 - b.left, y: o.top + o.height / 2 - b.top };
      const ends = ws.map((w, i) => ({ x: (i < 2 ? w!.right : w!.left) - b.left, y: w!.top + w!.height / 2 - b.top }));
      setG({ w: b.width, h: b.height, c, top: o.top - b.top, ends });
    };
    measure();
    const ro = new ResizeObserver(measure);
    [box, orb, ...wings].forEach((r) => r.current && ro.observe(r.current));
    return () => ro.disconnect();
  }, [box, orb, wings]);
  if (!g) return null;
  const r = 110;                                                    // the orb's radius: wires leave from its edge
  const path = (e: Pt, i: number) => {
    const s = e.x < g.c.x ? -1 : 1, from = { x: g.c.x + s * r * 0.92, y: g.c.y + (i % 2 ? 40 : -40) };
    const mid = (from.x + e.x) / 2;
    return `M${from.x} ${from.y} C ${mid} ${from.y}, ${mid} ${e.y}, ${e.x} ${e.y}`;
  };
  const t = g.c.y - r, top = Math.max(10, t - 62);                  // the top of the orb, and where the antennae end (kept on screen)
  return (
    <svg className="wires pointer-events-none absolute inset-0 overflow-visible" width={g.w} height={g.h} aria-hidden="true">
      <defs>
        <linearGradient id="wire-l" x1="1" y1="0" x2="0" y2="0"><stop offset="0" stopColor="#ff4d9d" stopOpacity="0.9" /><stop offset="1" stopColor="#b866ff" stopOpacity="0.2" /></linearGradient>
        <linearGradient id="wire-r" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#ff4d9d" stopOpacity="0.9" /><stop offset="1" stopColor="#b866ff" stopOpacity="0.2" /></linearGradient>
      </defs>
      {g.ends.map((e, i) => <path key={i} d={path(e, i)} fill="none" stroke={`url(#wire-${i < 2 ? "l" : "r"})`} strokeWidth="2" />)}
      {flowLeft && <path className="flow" d={path(g.ends[0]!, 0)} fill="none" stroke="#ffd1e8" strokeWidth="2" strokeOpacity="0.75" />}
      {flowRight && <path className="flow" d={path(g.ends[2]!, 2)} fill="none" stroke="#ffd1e8" strokeWidth="2" strokeOpacity="0.75" />}
      {[-1, 1].map((s) => (
        <g key={s}>
          <path d={`M${g.c.x + s * 16} ${t + 6} C ${g.c.x + s * 24} ${t - 36}, ${g.c.x + s * 56} ${top - 2}, ${g.c.x + s * 88} ${top + 4}`} fill="none" stroke="#ff8cc6" strokeWidth="2.5" strokeLinecap="round" strokeOpacity="0.85" />
          <circle cx={g.c.x + s * 88} cy={top + 4} r="6" fill="#ff8cc6" />
        </g>
      ))}
    </svg>
  );
}

const lobe = "relative flex flex-col gap-3.5 border";
const pink = "border-accent/35 shadow-[0_30px_80px_-40px_rgb(255_77_157/0.6)]";
const violet = "border-accent-2/35";

export function Home() {
  const link = useLink((s) => s.state);
  const live = useLink((s) => s.status);
  const status = useQuery(statusQuery).data ?? live;
  const online = link === "online";
  const jobs = useQuery({ queryKey: ["jobs"], queryFn: () => api<Job[]>("GET", "/api/jobs?limit=1000"), enabled: online }).data ?? [];
  const waiting = useQuery({ queryKey: ["reviews", "pending"], queryFn: () => api<Job[]>("GET", "/api/reviews?status=pending"), enabled: online }).data?.length ?? 0;
  const games = useQuery({ queryKey: ["games"], queryFn: () => api<unknown[]>("GET", "/api/games"), enabled: online }).data?.length ?? 0;

  const box = useRef<HTMLDivElement>(null), orb = useRef<HTMLDivElement>(null);
  const l1 = useRef<HTMLElement>(null), l2 = useRef<HTMLElement>(null), r1 = useRef<HTMLElement>(null), r2 = useRef<HTMLElement>(null);
  const wingRefs = useMemo(() => [l1, l2, r1, r2], []);
  const [threeD, setThreeD] = useState(false);                     // the 3D orb and wings draw; the CSS orb steps aside
  // the screen's background layer (App), found after the first draw
  const [layer, setLayer] = useState<HTMLElement | null>(null);
  useEffect(() => setLayer(document.getElementById("scene-layer")), []);
  const onScene = useMemo(() => (ok: boolean) => setThreeD(ok), []);
  const busy = jobs.find((j) => j.status === "running") ?? jobs.find((j) => j.status === "queued");
  const stage = busy?.stages.find((s) => s.status === "running") ?? busy?.stages.find((s) => s.status !== "done");
  const doneStages = busy?.stages.filter((s) => s.status === "done").length ?? 0;
  const share = busy?.stages.length ? (doneStages + (stage?.status === "running" ? stage.progress : 0)) / busy.stages.length : 0;

  const make: Mod[] = [
    { href: "#jobs", label: "New video", line: "Write the beats, I do the rest", icon: Clapperboard },
    { href: "#ideas", label: "Ideas", line: "Stories I wrote for you to pick", icon: Sparkles },
  ];
  const makeLow: Mod[] = [
    { href: "#plan", label: "Plan", line: "The week's videos", icon: CalendarClock },
    { href: "#games", label: "Games", line: games ? `${games} game${games > 1 ? "s" : ""} set up` : "The games I know", icon: Gamepad2 },
  ];
  const grow: Mod[] = [
    { href: "#approve", label: "Approve", line: waiting ? `${waiting} video${waiting > 1 ? "s" : ""} wait for your OK` : "Nothing waiting right now", icon: BadgeCheck, badge: waiting ? String(waiting) : undefined },
    { href: "#analytics", label: "Analytics", line: "What people watch, and for how long", icon: LineChart },
  ];
  const growLow: Mod[] = [
    { href: "#proposals", label: "Proposals", line: "How I can get better", icon: Wand2 },
    { href: "#settings", label: "Settings", line: "Tools, pools and the core", icon: Settings2 },
  ];

  return (
    <div className="mx-auto flex max-w-[1360px] flex-col gap-8 overflow-x-clip pt-2">
      <div ref={box} className="butterfly relative grid items-center gap-x-14 gap-y-7">
        {/* the wires from Beera to each wing, and her two antennae, drawn where they really are */}
        {layer && createPortal(<ButterflyScene box={box} orb={orb} onReady={onScene} />, layer)}
        <Wires box={box} orb={orb} wings={wingRefs} flowLeft={!!busy} flowRight={waiting > 0} />

        <section ref={l1} aria-labelledby="wing-make" className={cn(lobe, pink, "wing-l1 rounded-[160px_28px_36px_28px] bg-[linear-gradient(150deg,rgb(255_77_157/0.16)_0%,rgb(30_16_32/0.92)_55%)] px-7 pb-6 pt-7")}>
          <div className="flex flex-col gap-1 pl-16">
            <span className="text-[12px] uppercase tracking-[2px] text-accent-soft">Left wing</span>
            <h2 id="wing-make" className="m-0 font-display text-[26px] font-bold">Make</h2>
          </div>
          <div className="grid grid-cols-2 gap-3">{make.map((m) => <Module key={m.href} m={m} />)}</div>
        </section>

        <section ref={l2} aria-label="Plan and games" className={cn(lobe, violet, "wing-l2 w-[86%] justify-self-end rounded-[28px_28px_28px_120px] bg-[linear-gradient(210deg,rgb(184_102_255/0.14)_0%,rgb(30_16_32/0.92)_60%)] pb-8 pl-11 pr-5 pt-5")}>
          <div className="grid grid-cols-2 gap-3">{makeLow.map((m) => <Module key={m.href} m={m} small violet />)}</div>
        </section>

        <div className="core relative z-[1] flex flex-col items-center justify-center gap-5 py-5">
          <div ref={orb} className="relative grid h-[340px] w-[340px] place-items-center">
            {!threeD && (
              <>
                <div aria-hidden="true" className="ambient absolute -inset-10 rounded-full" />
                <div aria-hidden="true" className="spin absolute inset-0 rounded-full border border-dashed border-accent-soft/45" />
                <div aria-hidden="true" className="spin-back absolute inset-[30px] rounded-full border border-accent-2/35 border-t-accent border-b-accent-2" />
                <Orb size={220} className="!shadow-[0_0_60px_rgb(255_77_157/0.65),0_0_140px_rgb(166_107_255/0.35)]" />
              </>
            )}
            {threeD && <div aria-hidden="true" className="spin absolute inset-2 rounded-full border border-dashed border-accent-soft/25" />}
            <span className="pointer-events-none absolute font-display text-[40px] font-extrabold tracking-[1px] text-white [text-shadow:0_2px_18px_rgb(26_6_18/0.6)]">Beera</span>
          </div>
          <div className="flex flex-col items-center gap-2 text-center">
            <h1 className="m-0 font-display text-[30px] sm:text-[34px] font-bold leading-tight">Hi, I'm Beera.</h1>
            <p className="m-0 max-w-[340px] text-[17px] leading-normal text-soft">
              {!online ? "I'm resting. Start the core and I'll get to work." : busy ? "I'm making a video. Want to start another?" : "What should we make today?"}
            </p>
          </div>
          <a href="#jobs" className={buttonLook({ variant: "primary" }, "h-12 px-7 text-[15px]")}>
            <Plus size={18} strokeWidth={2.4} aria-hidden="true" /> Make a video
          </a>
        </div>

        <section ref={r1} aria-labelledby="wing-grow" className={cn(lobe, pink, "wing-r1 rounded-[28px_160px_28px_36px] bg-[linear-gradient(210deg,rgb(255_77_157/0.16)_0%,rgb(30_16_32/0.92)_55%)] px-7 pb-6 pt-7")}>
          <div className="flex flex-col items-end gap-1 pr-16 text-right">
            <span className="text-[12px] uppercase tracking-[2px] text-accent-soft">Right wing</span>
            <h2 id="wing-grow" className="m-0 font-display text-[26px] font-bold">Grow</h2>
          </div>
          <div className="grid grid-cols-2 gap-3">{grow.map((m) => <Module key={m.href} m={m} />)}</div>
        </section>

        <section ref={r2} aria-label="Proposals and settings" className={cn(lobe, violet, "wing-r2 w-[86%] justify-self-start rounded-[28px_28px_120px_28px] bg-[linear-gradient(150deg,rgb(184_102_255/0.14)_0%,rgb(30_16_32/0.92)_60%)] pb-8 pl-5 pr-11 pt-5")}>
          <div className="grid grid-cols-2 gap-3">{growLow.map((m) => <Module key={m.href} m={m} small violet />)}</div>
        </section>
      </div>

      <section aria-label="Right now" className="flex flex-wrap items-center gap-4 rounded-[22px] border border-line bg-[rgb(22_12_22/0.85)] px-5 py-4">
        <div className="flex min-w-0 flex-[1_1_420px] items-center gap-3.5">
          <Orb size={44} />
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-[12px] uppercase tracking-[2px] text-run">{busy ? "Working on" : "Right now"}</span>
            <span className="truncate text-[16px] font-semibold">{busy ? busy.title : online ? "Nothing in the queue" : "The core is not running"}</span>
            <span className="text-[13px] text-muted">
              {busy ? `${stage ? stage.title : "Waiting for its turn"} · stage ${Math.min(doneStages + 1, busy.stages.length)} of ${busy.stages.length}` : `${status?.jobs.done ?? 0} video${status?.jobs.done === 1 ? "" : "s"} made so far`}
            </span>
            {busy && (
              <div className="mt-1 h-1.5 w-full max-w-[420px] overflow-hidden rounded-full bg-chip" role="progressbar" aria-label="Progress of this video" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}>
                <div className="h-full rounded-full bg-brand transition-[width] duration-700" style={{ width: `${Math.round(share * 100)}%` }} />
              </div>
            )}
          </div>
        </div>
        {status && (
          <div className="flex flex-wrap gap-2.5 text-[13px] tabular-nums">
            {status.pools.map((p) => (
              <span key={p.pool} className="rounded-xl border border-line-2 bg-panel-2 px-3 py-2 text-soft">
                <span className="uppercase">{p.pool}</span> {p.busy}/{p.size}
              </span>
            ))}
          </div>
        )}
        <a href="#jobs" className={buttonLook()}>
          {busy ? "Watch it build" : "See all videos"}
        </a>
      </section>
    </div>
  );
}
