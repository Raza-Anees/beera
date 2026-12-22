// Turns the typed idea and the voice's word timings into exact times: when each shot starts, when
// each sound cue plays, when it rains, when the end card comes. Pure functions, so they are tested.
import type { Idea } from "@beera/shared";
import { FORMAT_TIMING } from "@beera/shared";

export type Word = { text: string; start: number; end: number; si: number };
export type Sentence = { i: number; text: string; start: number; end: number; label?: string | null };
export type VoiceResult = { sentences: Sentence[]; words: Word[]; check: { matchRatio: number; problems: unknown[] } };

export type TimedShot = {
  start: number; end: number; beat: number;
  camera: string; subject: string; action: string; time: string; lapse: boolean; weather: string;
  part: string | null;
  moment: string | null;
};

export const norm = (w: string) => w.toLowerCase().replace(/’/g, "'").replace(/[^a-z0-9']/g, "");

/** Start of the first word in beat `si` that matches the first word of `phrase`. */
export function wordTime(words: Word[], si: number, phrase: string): number | null {
  const want = norm(phrase.trim().split(/\s+/)[0] ?? "");
  if (!want) return null;
  const w = words.find((x) => x.si === si && norm(x.text) === want) ?? words.find((x) => x.si === si && norm(x.text).startsWith(want));
  return w ? w.start : null;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const MIN_SHOT = 0.6;

export function buildTimeline(idea: Idea, format: keyof typeof FORMAT_TIMING, voice: VoiceResult, fps = 30) {
  const ft = FORMAT_TIMING[format];
  if (!ft) throw new Error(`format ${format} is not supported yet`);
  const sent = voice.sentences;
  const words = voice.words;
  if (!sent.length) throw new Error("the voice has no sentences");
  const S = (i: number) => sent[Math.min(i, sent.length - 1)]!;
  const lastEnd = S(sent.length - 1).end;
  const raw = Math.max(ft.min, Math.min(ft.max, lastEnd + ft.tail));
  const frames = Math.round(raw * fps);
  const duration = frames / fps;

  // shots: a beat's first shot cuts in just before its first word; later shots cut on their word
  const cuts: { t: number; beat: number; shot: Idea["beats"][number]["shots"][number] }[] = [];
  idea.beats.forEach((b, i) => {
    b.shots.forEach((s, k) => {
      let t: number;
      if (k === 0) t = i === 0 ? 0 : Math.max(0, S(i).start - 0.12);
      else t = (wordTime(words, i, s.at ?? "") ?? S(i).start + 0.5 * (S(i).end - S(i).start)) - 0.05;
      cuts.push({ t, beat: i, shot: s });
    });
  });
  cuts.sort((a, b) => a.t - b.t);
  const kept: typeof cuts = [];
  for (const c of cuts) {
    const prev = kept[kept.length - 1];
    if (prev && c.t - prev.t < MIN_SHOT) kept[kept.length - 1] = { ...c, t: prev.t };   // too short: the later shot wins
    else kept.push(c);
  }
  const shots: TimedShot[] = kept.map((c, k) => ({
    start: r3(c.t), end: r3(k + 1 < kept.length ? kept[k + 1]!.t : duration), beat: c.beat,
    camera: c.shot.camera, subject: c.shot.subject, action: c.shot.action, time: c.shot.time,
    lapse: c.shot.lapse, weather: c.shot.weather, part: c.shot.part ?? null, moment: c.shot.moment ?? null,
  }));
  shots[0]!.start = 0;

  const events = idea.beats.flatMap((b, i) => b.sfx.map((c) => ({
    t: r3(c.word ? (wordTime(words, i, c.word) ?? S(i).start) : S(i).start), type: c.type, pitch: 0.5, beat: i,
  }))).filter((e) => e.t < duration).sort((a, b) => a.t - b.t);

  const rain: { start: number; end: number }[] = [];
  for (const s of shots) {
    if (s.weather !== "rain") continue;
    const last = rain[rain.length - 1];
    if (last && Math.abs(last.end - s.start) < 1e-3) last.end = s.end;
    else rain.push({ start: s.start, end: s.end });
  }

  const endCardAt = r3(Math.min(duration - 1.2, lastEnd + 0.35));
  const hb = Math.min(idea.thumb_beat, sent.length - 1);
  const heroT = r3(S(hb).start + 0.6 * (S(hb).end - S(hb).start));

  return {
    template: idea.template, site: idea.site, built: idea.built, seed: idea.seed,
    title: idea.title, subtitle: idea.subtitle, endCard: idea.end_card, thumb: idea.thumb,
    mood: idea.mood, look: idea.look,
    fps, durationSeconds: r3(duration), frames, leadInSeconds: ft.lead,
    sentences: sent, words, check: voice.check,
    shots, events, rain, endCardAt, musicLift: r3(Math.max(1, endCardAt - 0.4)),
    hero: { t: heroT, beat: hb },
  };
}
export type Timeline = ReturnType<typeof buildTimeline>;

// ---------------------------------------------------------------- captions file
const stamp = (s: number) => {
  const ms = Math.max(0, Math.round(s * 1000));
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};

/** SubRip captions from the word timings: one line per short phrase, never across two beats. */
export function toSrt(words: Word[], maxWords = 6, maxChars = 32) {
  const cues: Word[][] = [];
  let cur: Word[] = [];
  for (const w of words) {
    const len = cur.reduce((n, x) => n + x.text.length + 1, 0) + w.text.length;
    if (cur.length && (cur[0]!.si !== w.si || cur.length >= maxWords || len > maxChars)) { cues.push(cur); cur = []; }
    cur.push(w);
    if (/[.!?]$/.test(w.text)) { cues.push(cur); cur = []; }
  }
  if (cur.length) cues.push(cur);
  return cues.map((c, k) => {
    const next = cues[k + 1]?.[0]?.start ?? Infinity;
    const end = Math.min(c[c.length - 1]!.end + 0.25, next - 0.02);
    return `${k + 1}\n${stamp(c[0]!.start)} --> ${stamp(end)}\n${c.map((w) => w.text).join(" ")}\n`;
  }).join("\n");
}

/** Text boxes from the edit's layout that cross into the safe zone (should be none). */
export function safeZoneProblems(layout: { zone: { left: number; right: number; top: number; bottom: number } },
  boxes: [string, number, number, number, number][]) {
  const z = layout.zone;
  return boxes.filter(([, x0, y0, x1, y1]) => x0 < z.left - 1 || x1 > z.right + 1 || y0 < z.top - 1 || y1 > z.bottom + 1)
    .map(([name, x0, y0, x1, y1]) => `${name} box ${x0},${y0}-${x1},${y1} is outside ${z.left},${z.top}-${z.right},${z.bottom}`);
}
