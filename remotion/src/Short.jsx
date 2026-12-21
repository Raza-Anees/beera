// The short: the graded 3D render with word-timed captions, beat labels, the title and the end card.
// Ported from mc-shorts src/Short.jsx. The story-specific counters are gone, and every piece of
// text sits inside the safe zone from layout.js.
import React from "react";
import {
  AbsoluteFill, Audio, Img, OffthreadVideo, interpolate, spring, staticFile,
  useCurrentFrame, useVideoConfig,
} from "remotion";
import { layout } from "./layout.js";

export const FONT = '"Segoe UI Black", "Arial Black", "Segoe UI", Arial, sans-serif';
export const YELLOW = "#FFD92E";
export const INK = "#10131C";
const RED = "#FF3B3B";

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" };
const rand = (n) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
export const outline = (px) => ({ WebkitTextStroke: `${px}px ${INK}`, paintOrder: "stroke fill" });

// ---------------------------------------------------------------- captions
export const makeChunks = (words) => {
  const out = [];
  let cur = [];
  const flush = () => { if (cur.length) { out.push(cur); cur = []; } };
  words.forEach((w, i) => {
    const prev = cur[cur.length - 1];
    if (prev && prev.si !== w.si) flush();
    cur.push({ ...w, i });
    const letters = cur.reduce((n, x) => n + x.text.length, 0);
    if (/[.,:;!?]$/.test(w.text) || cur.length >= 3 || letters >= 15) flush();
  });
  flush();
  return out.map((ws, k, all) => {
    const start = ws[0].start;
    const end = ws[ws.length - 1].end;
    const next = all[k + 1] ? all[k + 1][0].start : Infinity;
    return { words: ws, start: start - 0.04, end: next - end < 0.7 ? next - 0.04 : end + 0.3 };
  });
};

const Captions = ({ t, chunks, box }) => {
  const { fps } = useVideoConfig();
  const chunk = chunks.find((c) => t >= c.start && t < c.end);
  if (!chunk) return null;
  const pop = spring({ frame: (t - chunk.start) * fps, fps, config: { damping: 14, stiffness: 240, mass: 0.5 } });
  return (
    <div style={{
      position: "absolute", left: box.left, width: box.width, top: box.top, height: box.height,
      display: "flex", flexWrap: "wrap", justifyContent: "center", alignContent: "center",
      columnGap: 30, rowGap: 0, transform: `scale(${0.86 + 0.14 * pop})`, opacity: Math.min(1, pop * 1.6),
    }}>
      {chunk.words.map((w, k) => {
        const nextStart = chunk.words[k + 1] ? chunk.words[k + 1].start : chunk.end;
        const active = t >= w.start - 0.02 && t < nextStart - 0.02;
        const text = w.text.replace(/[.,:;]+$/, "").toUpperCase();
        return (
          <span key={w.i} style={{
            fontFamily: FONT, fontWeight: 900, fontSize: box.fontSize, lineHeight: 1.12, letterSpacing: 1,
            color: active ? YELLOW : "#FFFFFF", ...outline(Math.round(box.fontSize * 0.19)),
            textShadow: "0 8px 0 rgba(0,0,0,0.35)",
            transform: `scale(${active ? 1.08 : 1}) rotate(${active ? -1.5 : 0}deg)`,
            display: "inline-block",
          }}>{text}</span>
        );
      })}
    </div>
  );
};

// ---------------------------------------------------------------- beat labels (top left, clear of the buttons)
const Labels = ({ t, sentences, box }) => {
  const { fps } = useVideoConfig();
  const beat = [...sentences].reverse().find((s) => s.label && t >= s.start - 0.1 && t < s.start + 2.6);
  if (!beat) return null;
  const age = t - (beat.start - 0.1);
  const pop = spring({ frame: age * fps, fps, config: { damping: 11, stiffness: 200, mass: 0.6 } });
  const out = interpolate(age, [2.3, 2.7], [1, 0], clamp);
  const bad = /PROBLEM|UH OH|NO!|RUN|DANGER|ALONE/.test(beat.label);
  return (
    <div style={{ position: "absolute", left: box.left, top: box.top, maxWidth: box.maxWidth, opacity: out,
      transform: `translateX(${(pop - 1) * 420}px) rotate(${bad ? -4 : -2}deg)`, transformOrigin: "left center" }}>
      <div style={{ fontFamily: FONT, fontWeight: 900, fontSize: beat.label.length > 13 ? 40 : 52, letterSpacing: 2,
        padding: "12px 26px 16px", borderRadius: 18, color: bad ? "#fff" : INK,
        background: bad ? RED : YELLOW, border: `6px solid ${INK}`,
        boxShadow: "0 10px 0 rgba(16,19,28,0.55)", whiteSpace: "nowrap" }}>{beat.label}</div>
    </div>
  );
};

const Rain = ({ frame, strength }) => {
  const { width, height } = useVideoConfig();
  if (strength <= 0.02) return null;
  const n = Math.round(70 * Math.max(1, width / 1080));
  const drops = [];
  for (let i = 0; i < n; i++) {
    const speed = 46 + rand(i) * 30;
    const x = rand(i + 100) * (width + 100) - 50 + ((frame * 5) % 60);
    const y = ((rand(i + 200) * (height + 180) + frame * speed) % (height + 180)) - 120;
    drops.push(<div key={i} style={{ position: "absolute", left: x, top: y, width: 4, height: 70 + rand(i + 300) * 60,
      borderRadius: 2, background: "rgba(205,225,255,0.9)", opacity: (0.25 + rand(i + 400) * 0.35) * strength,
      transform: "rotate(7deg)" }} />);
  }
  return <AbsoluteFill>{drops}</AbsoluteFill>;
};

const rainAt = (t, spans) => {
  let v = 0;
  for (const s of spans || []) v = Math.max(v, interpolate(t, [s.start - 0.01, s.start + 0.3, s.end - 0.3, s.end], [0, 1, 1, 0], clamp));
  return v;
};

export const fitSize = (lines, width, max) => Math.min(max, (width * 1.55) / Math.max(...lines.map((l) => l.length)));

const Card = ({ lines, size, box, scale, opacity, rotate = 0, accent = YELLOW }) => (
  <div style={{ position: "absolute", left: box.left, width: box.width, top: box.top, textAlign: "center", opacity,
    transform: `scale(${scale}) rotate(${rotate}deg)` }}>
    <div style={{ fontFamily: FONT, fontWeight: 900, fontSize: size, lineHeight: 1.0, letterSpacing: 2, ...outline(Math.round(size * 0.15)) }}>
      {lines.map((line, i) => (
        <div key={i} style={{ color: i === lines.length - 1 ? accent : "#fff" }}>{line}</div>))}
    </div>
  </div>
);

// ---------------------------------------------------------------- the video
export const Short = ({ timeline, files, safe, preview }) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames, width, height } = useVideoConfig();
  const chunks = React.useMemo(() => (timeline ? makeChunks(timeline.words) : []), [timeline]);
  if (!timeline) return <AbsoluteFill style={{ backgroundColor: "#0c1220" }} />;
  const L = layout(width, height, safe);
  const t = frame / fps;
  const lead = timeline.leadInSeconds;
  const endAt = timeline.endCardAt;

  const titleSize = fitSize(timeline.title, L.title.width, 165);
  const titleIn = spring({ frame, fps, config: { damping: 13, stiffness: 120 } });
  const titleOut = interpolate(t, [lead + 0.45, lead + 1.0], [1, 0], clamp);
  const endIn = spring({ frame: (t - endAt) * fps, fps, config: { damping: 12, stiffness: 140 } });
  const musicVol = 0.15 + 0.2 * interpolate(t, [endAt - 0.4, endAt + 1.0], [0, 1], clamp);
  const last = interpolate(frame, [durationInFrames - 10, durationInFrames - 1], [1, 0], clamp);
  const tense = timeline.mood === "tense";

  return (
    <AbsoluteFill style={{ backgroundColor: "#0c1220" }}>
      {/* under the end card the camera pushes in slowly: the picture never stands still, even on a dark, quiet ending */}
      <AbsoluteFill style={{ transform: `scale(${1.02 + 0.06 * interpolate(t, [endAt, durationInFrames / fps], [0, 1], clamp)})` }}>
        {preview ? (
          <Img src={staticFile(files.preview)} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
        ) : (
          <OffthreadVideo src={staticFile(files.video)} muted style={{ width: "100%", height: "100%", objectFit: "cover" }} />
        )}
      </AbsoluteFill>

      <Rain frame={frame} strength={rainAt(t, timeline.rain)} />
      <AbsoluteFill style={{ background: "radial-gradient(ellipse at 50% 45%, rgba(0,0,0,0) 55%, rgba(6,10,22,0.45) 100%)" }} />
      <AbsoluteFill style={{ background: "linear-gradient(rgba(6,10,22,0.45), rgba(6,10,22,0) 22%, rgba(6,10,22,0) 52%, rgba(6,10,22,0.5) 80%)" }} />
      {tense ? <AbsoluteFill style={{ background: "radial-gradient(ellipse at 50% 50%, rgba(255,60,20,0) 55%, rgba(120,10,10,0.35) 100%)" }} /> : null}

      <Labels t={t} sentences={timeline.sentences} box={L.label} />
      <Captions t={t} chunks={chunks} box={L.caption} />

      <Card lines={timeline.title} size={titleSize} box={L.title} opacity={titleOut} scale={0.7 + 0.3 * titleIn} />
      {timeline.subtitle ? (
        <div style={{ position: "absolute", left: L.title.left, width: L.title.width, top: L.title.top + titleSize * timeline.title.length + 40,
          textAlign: "center", opacity: titleOut, fontFamily: FONT, fontSize: 44, color: "#fff", letterSpacing: 2,
          textShadow: "0 4px 14px rgba(0,0,0,0.85)" }}>{timeline.subtitle}</div>
      ) : null}

      <Card lines={timeline.endCard} size={fitSize(timeline.endCard, L.endCard.width, 118)} box={L.endCard}
        opacity={Math.min(1, Math.max(0, endIn))} scale={0.6 + 0.4 * endIn} rotate={-3} />

      <AbsoluteFill style={{ backgroundColor: "#0c1220", opacity: 1 - last }} />

      <Audio src={staticFile(files.narration)} volume={1} />
      <Audio src={staticFile(files.music)} volume={musicVol} />
      <Audio src={staticFile(files.sfx)} volume={0.5} />
    </AbsoluteFill>
  );
};
