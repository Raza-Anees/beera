// Type an idea and start a real video job (Phase 2). The same rules the core uses check it as you type.
import { useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Clapperboard, Plus, Trash2, Braces, RotateCcw } from "lucide-react";
import {
  ACTIONS, CAMERAS, WORLD_CAMERAS, CAMERA_LABEL, EXAMPLE_IDEA, FORMAT_TIMING, Idea, LOOKS, MOODS, PART_LABEL, SFX, SITE_PARTS,
  SITES, SUBJECTS, TIMES, VOICES, WEATHER, maxWords, minWords, wordCount, type IdeaInput, type Job,
} from "@beera/shared";
import houseIdea from "../../../../../../scripts/ideas/one-day-house.json";
import mineIdea from "../../../../../../scripts/ideas/down-to-diamonds.json";
import { api, ApiError, queryClient } from "../lib/api";
import type { GameEntry } from "./Games";
import { Button, ErrorBox, Field, Input, Select, Textarea, cn } from "../components/ui";

type Beat = NonNullable<IdeaInput["beats"]>[number];
type Shot = NonNullable<Beat["shots"]>[number];
type Cue = NonNullable<Beat["sfx"]>[number];

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
type Site = (typeof SITES)[number];
const PLAY_EXAMPLE: Record<Site, IdeaInput> = { house: houseIdea as IdeaInput, mine: mineIdea as IdeaInput };
const SITE_LABEL: Record<Site, string> = { house: "Build a house (survival)", mine: "Mine down to diamonds" };

/** Story -> gameplay: the site's parts go on the first beats in order, the player's view, no rain (not drawn yet). */
function toGameplay(idea: IdeaInput, site: Site): IdeaInput {
  const order = SITE_PARTS[site];
  return {
    ...idea, template: "mc_play", site,
    beats: (idea.beats ?? []).map((b, i) => ({
      ...b,
      shots: (b.shots ?? [{}]).map((s, k) => ({
        ...s, weather: "clear", lapse: false, part: k === 0 ? order[i] : undefined,
        camera: k === 0 ? "first_person" : s.camera,
        subject: site === "mine" && (s.subject === "zombie" || s.subject === "creeper") ? "steve" : s.subject,
      })),
    })),
  };
}

/** Gameplay -> story: no parts, and no player's view (mc_world has no player). */
function toStory(idea: IdeaInput): IdeaInput {
  const { site: _site, ...rest } = idea;
  return {
    ...rest, template: "mc_world",
    beats: (idea.beats ?? []).map((b) => ({
      ...b, shots: (b.shots ?? [{}]).map(({ part: _p, ...s }) => ({ ...s, camera: s.camera === "first_person" ? "orbit" : s.camera })),
    })),
  };
}
const lines = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean);
const PROFILE_HELP: Record<string, string> = {
  test: "EEVEE 720x1280, works on any graphics chip (about 30 min of rendering on this PC)",
  final: "Cycles on the GPU, 1080x1920 (for the gaming PC)",
  smoke: "tiny and fast, to check the whole pipeline in a few minutes; not for posting",
};

function Opts({ values, label }: { values: readonly string[]; label?: Record<string, string> }) {
  return <>{values.map((v) => <option key={v} value={v}>{label?.[v] ?? v.replace(/_/g, " ")}</option>)}</>;
}

function ShotRow({ shot, first, site, onChange, onRemove }: { shot: Shot; first: boolean; site?: Site; onChange: (s: Shot) => void; onRemove?: () => void }) {
  const set = (k: keyof Shot, v: unknown) => onChange({ ...shot, [k]: v });
  const play = !!site;
  return (
    <div className={cn("grid gap-2 items-end", play ? "grid-cols-2 sm:grid-cols-3 xl:grid-cols-[1.3fr_1.5fr_1fr_1fr_1fr_1.1fr_auto]" : "grid-cols-2 sm:grid-cols-4 xl:grid-cols-[1.3fr_1fr_1fr_1fr_0.9fr_auto_1.1fr_auto]")}>
      <Field label={first ? "Camera" : "Then camera"}>
        <Select value={shot.camera ?? "orbit"} onChange={(e) => set("camera", e.target.value)}><Opts values={play ? CAMERAS : WORLD_CAMERAS} label={CAMERA_LABEL} /></Select>
      </Field>
      {play && (
        <Field label="The player">
          <Select value={shot.part ?? ""} onChange={(e) => set("part", e.target.value || undefined)}>
            <option value="">waits, looks round</option>
            <Opts values={SITE_PARTS[site]} label={PART_LABEL} />
          </Select>
        </Field>
      )}
      <Field label="Who">
        <Select value={shot.subject ?? "steve"} onChange={(e) => set("subject", e.target.value)}><Opts values={SUBJECTS} /></Select>
      </Field>
      <Field label="Doing">
        <Select value={shot.action ?? "idle"} onChange={(e) => set("action", e.target.value)}><Opts values={ACTIONS} /></Select>
      </Field>
      <Field label="Time">
        <Select value={shot.time ?? "day"} onChange={(e) => set("time", e.target.value)}><Opts values={TIMES} /></Select>
      </Field>
      {!play && (
        <>
          <Field label="Weather">
            <Select value={shot.weather ?? "clear"} onChange={(e) => set("weather", e.target.value)}><Opts values={WEATHER} /></Select>
          </Field>
          <label className="flex items-center gap-1.5 text-[12px] text-dim pb-2" title="Time passes quickly during this shot to reach its time of day">
            <input type="checkbox" checked={!!shot.lapse} onChange={(e) => set("lapse", e.target.checked)} /> time-lapse
          </label>
        </>
      )}
      {first ? <span /> : (
        <Field label="Starts on the word">
          <Input value={shot.at ?? ""} placeholder="a word from the line" onChange={(e) => set("at", e.target.value || undefined)} />
        </Field>
      )}
      {onRemove ? <Button size="sm" variant="ghost" title="Remove this shot" onClick={onRemove}><Trash2 size={13} /></Button> : <span />}
    </div>
  );
}

function BeatCard({ i, beat, site, onChange, onRemove, problems }: { i: number; beat: Beat; site?: Site; onChange: (b: Beat) => void; onRemove: () => void; problems: string[] }) {
  const shots = beat.shots ?? [{}];
  const sfx = beat.sfx ?? [];
  const setShot = (k: number, s: Shot) => onChange({ ...beat, shots: shots.map((x, j) => (j === k ? s : x)) });
  const setCue = (k: number, c: Cue) => onChange({ ...beat, sfx: sfx.map((x, j) => (j === k ? c : x)) });
  return (
    <div className={cn("rounded-2xl border bg-panel-2/60 p-4 space-y-3", problems.length ? "border-bad/60" : "border-line")}>
      <div className="flex items-center gap-2.5">
        <span className="grid h-8 w-8 place-items-center rounded-full bg-brand font-display text-[13px] font-bold text-accent-ink">{i + 1}</span>
        <span className="font-display text-[14px] font-semibold">Beat {i + 1}</span>
        <span className="rounded-full bg-chip px-2.5 py-0.5 text-[11px] text-muted">{beat.text.split(/\s+/).filter(Boolean).length} words</span>
        <span className="ml-auto" />
        <Button size="sm" variant="ghost" title="Remove this beat" onClick={onRemove}><Trash2 size={13} /></Button>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_200px] gap-2">
        <Field label="Narration (what the voice says)">
          <Textarea rows={2} value={beat.text} onChange={(e) => onChange({ ...beat, text: e.target.value })} />
        </Field>
        <Field label="Label on screen (optional)">
          <Input value={beat.label ?? ""} maxLength={24} placeholder="e.g. UH OH" onChange={(e) => onChange({ ...beat, label: e.target.value.toUpperCase() || undefined })} />
        </Field>
      </div>
      {shots.map((s, k) => (
        <ShotRow key={k} shot={s} first={k === 0} site={site} onChange={(x) => setShot(k, x)}
          onRemove={k > 0 ? () => onChange({ ...beat, shots: shots.filter((_, j) => j !== k) }) : undefined} />
      ))}
      <div className="flex flex-wrap items-center gap-2">
        {shots.length < 3 && (
          <Button size="sm" variant="ghost" onClick={() => onChange({ ...beat, shots: [...shots, { ...shots[shots.length - 1], part: undefined, at: "" }] })}>
            <Plus size={13} /> Cut to another shot
          </Button>
        )}
        {sfx.map((c, k) => (
          <span key={k} className="flex items-center gap-1.5 rounded-full border border-line-2 bg-bg px-2 py-1">
            <Select className="h-7 w-24 rounded-full text-[12px]" value={c.type} onChange={(e) => setCue(k, { ...c, type: e.target.value as Cue["type"] })}><Opts values={SFX} /></Select>
            <span className="text-[11px] text-dim">on</span>
            <Input className="h-7 w-24 rounded-full text-[12px]" value={c.word ?? ""} placeholder="word" onChange={(e) => setCue(k, { ...c, word: e.target.value || undefined })} />
            <button className="text-dim hover:text-bad" title="Remove" onClick={() => onChange({ ...beat, sfx: sfx.filter((_, j) => j !== k) })}><Trash2 size={12} /></button>
          </span>
        ))}
        {sfx.length < 6 && (
          <Button size="sm" variant="ghost" onClick={() => onChange({ ...beat, sfx: [...sfx, { type: "chime" }] })}>
            <Plus size={13} /> Sound effect
          </Button>
        )}
      </div>
      {problems.map((p, k) => <div key={k} className="text-[12px] text-bad">{p}</div>)}
    </div>
  );
}

export function NewVideo({ games }: { games: GameEntry[] }) {
  const usable = games.filter((g) => g.profile);
  const [game, setGame] = useState("");
  const chosen = game || usable.find((g) => /minecraft/i.test(g.slug))?.slug || usable[0]?.slug || "";
  const profileFormats = usable.find((g) => g.slug === chosen)?.profile?.formats_enabled ?? [];
  const formats = (["short_30", "short_60", "long"] as const).filter((f) => profileFormats.includes(f));
  const [format, setFormat] = useState<"short_30" | "short_60" | "long">("short_30");
  const fmt = formats.includes(format) ? format : formats[0] ?? "short_30";
  const [profile, setProfile] = useState<"test" | "final" | "smoke">("test");
  const [spoil, setSpoil] = useState(false);
  const [idea, setIdea] = useState<IdeaInput>(() => clone(EXAMPLE_IDEA));
  const [json, setJson] = useState<string | null>(null);
  const [jsonError, setJsonError] = useState("");
  const beats = idea.beats ?? [];
  const set = (patch: Partial<IdeaInput>) => setIdea({ ...idea, ...patch });
  const play = idea.template === "mc_play";
  const site: Site = (idea.site as Site | undefined) ?? "house";
  // an example nobody has changed is swapped for the other kind's example; your own idea is converted
  const same = (a: IdeaInput, b: IdeaInput) => JSON.stringify(a) === JSON.stringify(b);
  const untouched = same(idea, EXAMPLE_IDEA) || SITES.some((s) => same(idea, PLAY_EXAMPLE[s]));
  const choose = (kind: "story" | "play", where: Site = site) => {
    if (untouched) {
      setIdea(clone(kind === "play" ? PLAY_EXAMPLE[where] : EXAMPLE_IDEA));
      if (kind === "play" && formats.includes("short_60")) setFormat("short_60");
    } else setIdea(kind === "play" ? toGameplay(idea, where) : toStory(idea));
  };

  const check = useMemo(() => Idea.safeParse(idea), [idea]);
  const issues = check.success ? [] : check.error.issues;
  const beatProblems = (i: number) => issues.filter((x) => x.path[0] === "beats" && x.path[1] === i).map((x) => x.message);
  const otherProblems = issues.filter((x) => x.path[0] !== "beats" || x.path.length < 2).map((x) => `${x.path.join(".") || "idea"}: ${x.message}`);
  const words = wordCount({ beats: beats.map((b) => ({ text: b.text })) as never });
  const fit = maxWords(fmt, Math.max(1, beats.length), idea.voice_speed ?? 1);
  const tooLong = words > fit;
  const least = minWords(fmt, idea.voice_speed ?? 1);

  const start = useMutation({
    mutationFn: () => api<Job>("POST", "/api/jobs", {
      game: chosen, kind: "video", format: fmt, title: (idea.title ?? []).join(" ") || "Video",
      options: { profile, break: spoil ? ["silence", "freeze", "loudness"] : [] }, idea,
    }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["jobs"] }),
  });

  if (usable.length === 0) return <div className="text-[13px] text-dim">Add a game first, in <a href="#games" className="text-accent">Games</a>.</div>;

  return (
    <div className="space-y-3">
      <div className="flex gap-2" role="tablist" aria-label="Kind of video">
        {([["story", "Story", "Steve in a story the narrator tells"], ["play", "Gameplay", "First person: building, mining, by the game's rules"]] as const).map(([k, name, help]) => {
          const on = (k === "play") === play;
          return (
            <button key={k} role="tab" aria-selected={on} title={help}
              className={cn("rounded-full border px-4 py-1.5 text-[13px] transition-colors", on ? "border-accent bg-brand text-accent-ink font-semibold" : "border-line-2 text-muted hover:text-text")}
              onClick={() => { if (!on) choose(k); }}>
              {name}
            </button>
          );
        })}
        {play && (
          <span className="self-center text-[12px] text-dim">
            Parts go in the game's order. If one can't be done in its beat, the scene stage stops and says which beat needs more words.
          </span>
        )}
      </div>
      <div className={cn("grid gap-3", play ? "grid-cols-2 lg:grid-cols-[1.2fr_1.2fr_1fr_1.4fr_0.7fr]" : "grid-cols-2 lg:grid-cols-[1.2fr_1fr_1.4fr_0.7fr]")}>
        <Field label="Game">
          <Select value={chosen} onChange={(e) => setGame(e.target.value)}>
            {usable.map((g) => <option key={g.slug} value={g.slug}>{g.profile!.name}</option>)}
          </Select>
        </Field>
        {play && (
          <Field label="Where" hint={SITE_PARTS[site].join(" → ")}>
            <Select value={site} onChange={(e) => choose("play", e.target.value as Site)}><Opts values={SITES} label={SITE_LABEL} /></Select>
          </Field>
        )}
        <Field label="Format">
          <Select value={fmt} onChange={(e) => setFormat(e.target.value as typeof format)}>
            {formats.map((f) => <option key={f} value={f}>{f === "short_30" ? "Short, 25-35 s" : f === "short_60" ? "Short, 45-60 s" : "Long, 5-10 min (wide)"}</option>)}
            {formats.length === 0 && <option value="short_30">turn on a format in the game profile</option>}
          </Select>
        </Field>
        <Field label="Quality" hint={PROFILE_HELP[profile]}>
          <Select value={profile} onChange={(e) => setProfile(e.target.value as typeof profile)}>
            <option value="test">Test (EEVEE)</option>
            <option value="final">Final (Cycles GPU)</option>
            <option value="smoke">Smoke check (tiny)</option>
          </Select>
        </Field>
        <Field label="World seed">
          <Input type="number" min={0} value={idea.seed ?? 1} onChange={(e) => set({ seed: Number(e.target.value) })} />
        </Field>
      </div>

      {json !== null ? (
        <div className="space-y-2">
          <Textarea rows={22} className="font-mono text-[12px]" value={json} onChange={(e) => setJson(e.target.value)} />
          {jsonError && <div className="text-[12px] text-bad">{jsonError}</div>}
          <div className="flex gap-2">
            <Button size="sm" variant="primary" onClick={() => {
              try { setIdea(JSON.parse(json)); setJson(null); setJsonError(""); } catch (e) { setJsonError(`Not valid JSON: ${(e as Error).message}`); }
            }}>Use this</Button>
            <Button size="sm" variant="ghost" onClick={() => { setJson(null); setJsonError(""); }}>Back to the form</Button>
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-[1fr_1fr_0.8fr_0.8fr_0.8fr_0.6fr] gap-3">
            <Field label="Title card (one line each)">
              <Textarea rows={2} value={(idea.title ?? []).join("\n")} onChange={(e) => set({ title: lines(e.target.value.toUpperCase()) })} />
            </Field>
            <Field label="Under the title">
              <Input value={idea.subtitle ?? ""} onChange={(e) => set({ subtitle: e.target.value })} />
            </Field>
            <Field label="Music mood">
              <Select value={idea.mood ?? "warm"} onChange={(e) => set({ mood: e.target.value as never })}><Opts values={MOODS} /></Select>
            </Field>
            <Field label="Colour look">
              <Select value={idea.look ?? "vivid"} onChange={(e) => set({ look: e.target.value as never })}><Opts values={LOOKS} /></Select>
            </Field>
            <Field label="Voice">
              <Select value={idea.voice ?? "auto"} onChange={(e) => set({ voice: e.target.value })}>
                <option value="auto">Auto: I pick one for the mood</option>
                {VOICES.map((v) => <option key={v.id} value={v.id}>{v.name}, {v.who}</option>)}
              </Select>
            </Field>
            <Field label="Speed">
              <Input type="number" step={0.05} min={0.7} max={1.3} value={idea.voice_speed ?? 1} onChange={(e) => set({ voice_speed: Number(e.target.value) })} />
            </Field>
          </div>

          <div className="space-y-2">
            {beats.map((b, i) => (
              <BeatCard key={i} i={i} beat={b} site={play ? site : undefined} problems={beatProblems(i)}
                onChange={(nb) => set({ beats: beats.map((x, j) => (j === i ? nb : x)) })}
                onRemove={() => set({ beats: beats.filter((_, j) => j !== i) })} />
            ))}
            {beats.length < 16 && (
              <Button size="sm" variant="ghost" onClick={() => set({ beats: [...beats, { text: "", shots: [{ ...clone(beats[beats.length - 1]?.shots?.[0] ?? {}), part: undefined }] }] })}>
                <Plus size={13} /> Add a beat
              </Button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-[1fr_1fr_0.5fr] gap-3">
            <Field label="End card (one line each)">
              <Textarea rows={2} value={(idea.end_card ?? []).join("\n")} onChange={(e) => set({ end_card: lines(e.target.value.toUpperCase()) })} />
            </Field>
            <Field label="Thumbnail words (one line each)">
              <Textarea rows={2} value={(idea.thumb ?? []).join("\n")} onChange={(e) => set({ thumb: lines(e.target.value.toUpperCase()) })} />
            </Field>
            <Field label="Thumbnail from beat">
              <Select value={String(idea.thumb_beat ?? 0)} onChange={(e) => set({ thumb_beat: Number(e.target.value) })}>
                {beats.map((_, i) => <option key={i} value={i}>{i + 1}</option>)}
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3">
            <Field label="Description">
              <Textarea rows={2} value={idea.description ?? ""} onChange={(e) => set({ description: e.target.value })} />
            </Field>
            <Field label="Tags (comma between)">
              <Input value={(idea.tags ?? []).join(", ")} onChange={(e) => set({ tags: e.target.value.split(",").map((t) => t.trim()).filter(Boolean) })} />
            </Field>
          </div>
        </>
      )}

      {otherProblems.length > 0 && json === null && (
        <div className="rounded-2xl border border-bad/50 bg-bad/10 px-4 py-3 text-[12.5px] text-bad space-y-0.5">
          {otherProblems.map((p, k) => <div key={k}>{p}</div>)}
        </div>
      )}
      <div className="flex items-center gap-4 flex-wrap pt-1">
        <Button size="lg" variant="primary" onClick={() => start.mutate()} disabled={start.isPending || !check.success || tooLong || words < least || !chosen}>
          <Clapperboard size={17} /> Make the video
        </Button>
        <div className="min-w-0 sm:min-w-[220px]">
          <div className={cn("text-[12.5px] tabular-nums mb-1.5", tooLong ? "text-bad" : "text-muted")}>
            {words} words · about {fit} fit in {FORMAT_TIMING[fmt]?.duration ?? 30} s{tooLong ? ` · cut ${words - fit}` : ""}{words < least ? ` · a long video needs at least ${least}` : ""}
          </div>
          <div className="h-1.5 rounded-full bg-chip overflow-hidden">
            <div className={cn("h-full rounded-full", tooLong ? "bg-bad" : "bg-brand")} style={{ width: `${Math.min(100, (words / Math.max(1, fit)) * 100)}%` }} />
          </div>
        </div>
        <label className="flex items-center gap-2 text-[12.5px] text-muted cursor-pointer" title="The first edit gets silence, a frozen picture and the wrong loudness on purpose, to show the checks catching them">
          <input type="checkbox" checked={spoil} onChange={(e) => setSpoil(e.target.checked)} /> Test the checks (spoil the first edit)
        </label>
        <span className="ml-auto" />
        <Button size="sm" variant="ghost" onClick={() => setJson(JSON.stringify(idea, null, 2))}><Braces size={13} /> Edit as JSON</Button>
        <Button size="sm" variant="ghost" onClick={() => setIdea(clone(play ? PLAY_EXAMPLE[site] : EXAMPLE_IDEA))}><RotateCcw size={13} /> Example idea</Button>
      </div>
      {start.error && <ErrorBox error={(start.error as ApiError).error ?? start.error} />}
      {start.isSuccess && <div className="text-[13px] text-accent-soft">On it. The job is in Recent videos below; the render is the long part.</div>}
    </div>
  );
}
