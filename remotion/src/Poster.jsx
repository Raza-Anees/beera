// Thumbnail (wide) and cover (tall): a still from the 3D scene with big words on top.
// Five designs, so a channel's thumbnails don't all look the same; the thumbnail stage picks one per video
// (a different one from the last videos) and a colour for it. The cover keeps its words inside the safe zone.
//
//   classic  white words with the last line in colour, tilted, on a dark side
//   sticker  each line on its own tilted card, like stickers
//   giant    one huge last word, the rest small above it
//   ring     a ring around the subject and an arrow from the words to it
//   frame    a coloured border and the words on a dark strip at the bottom
//   split    before | after: the same camera early in the video and at the hero moment, a label on each
//            half and an arrow between them; no other words (the most-viewed Minecraft thumbnails do this)
import React from "react";
import { AbsoluteFill, Img, staticFile, useVideoConfig } from "remotion";
import { FONT, YELLOW, INK } from "./Short.jsx";
import { layout } from "./layout.js";

export const DESIGNS = ["classic", "sticker", "giant", "ring", "frame", "split"];
export const ACCENTS = { yellow: YELLOW, red: "#FF3B30", diamond: "#45E3FF", lime: "#8CFF3A", orange: "#FF9F1C" };
const HEAVY = '"Impact", "Haettenschweiler", "Arial Black", sans-serif';

const stroke = (size, f = 0.16) => ({ WebkitTextStroke: `${Math.max(2, Math.round(size * f))}px ${INK}`, paintOrder: "stroke fill" });
const fit = (lines, width, max, per = 0.62) => Math.min(max, width / (per * Math.max(...lines.map((l) => l.length))));

export const Poster = ({ timeline, files, tall, safe, design = "classic", accent = "yellow", at = null, before = null }) => {
  const { width, height } = useVideoConfig();
  if (!timeline) return <AbsoluteFill style={{ backgroundColor: "#0c1220" }} />;
  const lines = timeline.thumb;
  const L = layout(width, height, safe);
  const k = tall ? 1 : width / 1280;                       // the thumbnail was laid out at 1280 wide
  const colour = ACCENTS[accent] ?? YELLOW;
  const d = DESIGNS.includes(design) ? ((design === "ring" && !at) || (design === "split" && !before) ? "classic" : design) : "classic";
  if (d === "split") return <Split {...{ files, tall, before, colour, k, width, height, L, labels: timeline.split ?? ["BEFORE", "AFTER"] }} />;
  // where the words may go: the left part of the thumbnail, the top of the cover's safe zone
  const box = tall ? { left: L.zone.left, width: L.zone.right - L.zone.left, top: 170 } : { left: 50 * k, width: 700 * k, top: 0 };
  const size = tall ? fit(lines, box.width, 150, 0.66) : k * Math.min(118, 1050 / Math.max(...lines.map((l) => l.length)));

  const picture = (
    <>
      {/* a light grade: a little more contrast and colour, so it stands out among other thumbnails */}
      <Img src={staticFile(tall ? files.cover_bg : files.thumb_bg)} style={{ width: "100%", height: "100%", objectFit: "cover",
        filter: d === "giant" ? "contrast(1.12) saturate(1.25)" : "contrast(1.08) saturate(1.18)" }} />
      {/* a soft vignette: the eye goes to the middle and the subject, not the edges */}
      <AbsoluteFill style={{ background: "radial-gradient(ellipse at 60% 50%, rgba(0,0,0,0) 55%, rgba(0,0,0,0.38) 100%)" }} />
    </>
  );
  const side = tall
    ? "linear-gradient(rgba(6,10,22,0.7), rgba(6,10,22,0) 42%, rgba(6,10,22,0) 78%, rgba(6,10,22,0.55))"
    : "linear-gradient(90deg, rgba(6,10,22,0.8), rgba(6,10,22,0.35) 46%, rgba(6,10,22,0) 68%)";

  let words;
  if (d === "sticker") {
    const s = size * 0.86;
    words = (
      <div style={{ position: "absolute", left: box.left, width: box.width, top: tall ? box.top : 70 * k,
        display: "flex", flexDirection: "column", alignItems: tall ? "center" : "flex-start", gap: 18 * k }}>
        {lines.map((line, i) => {
          const last = i === lines.length - 1;
          return (
            <div key={i} style={{ fontFamily: FONT, fontWeight: 900, fontSize: s, lineHeight: 1, letterSpacing: 1,
              color: INK, background: last ? colour : "#fff", padding: `${0.14 * s}px ${0.3 * s}px ${0.2 * s}px`,
              border: `${Math.round(7 * k)}px solid ${INK}`, borderRadius: 14 * k,
              transform: `rotate(${i % 2 ? 2.5 : -4}deg)`, boxShadow: `0 ${10 * k}px 0 rgba(0,0,0,0.45)` }}>{line}</div>);
        })}
      </div>);
  } else if (d === "giant") {
    const head = lines.slice(0, -1), big = lines[lines.length - 1];
    // the huge word stops before the subject, so it never covers it
    const room = at && !tall ? Math.max(520 * k, at[0] * width - 190 * k - box.left) : 980 * k;
    const bigSize = fit([big], tall ? box.width : Math.min(980 * k, room), tall ? 260 : 300 * k, 0.5);
    words = (
      <div style={{ position: "absolute", left: box.left, width: tall ? box.width : "auto",
        top: tall ? box.top : "auto", bottom: tall ? "auto" : 60 * k, textAlign: tall ? "center" : "left", transform: "rotate(-2deg)" }}>
        {head.map((line, i) => (
          <div key={i} style={{ fontFamily: FONT, fontWeight: 900, fontSize: size * 0.62, lineHeight: 1.05, color: "#fff", ...stroke(size * 0.62) }}>{line}</div>))}
        <div style={{ fontFamily: HEAVY, fontSize: bigSize, lineHeight: 0.95, color: colour, letterSpacing: 2, ...stroke(bigSize, 0.09),
          textShadow: `0 0 ${40 * k}px ${colour}88, 0 ${12 * k}px 0 rgba(0,0,0,0.5)` }}>{big}</div>
      </div>);
  } else if (d === "frame") {
    words = (
      <div style={{ position: "absolute", left: 0, right: 0, ...(tall ? { top: 120 } : { bottom: 0 }),
        padding: tall ? `40px ${L.zone.left}px` : `${34 * k}px ${60 * k}px ${44 * k}px`,
        background: tall ? "linear-gradient(rgba(10,12,20,0.9), rgba(10,12,20,0.75))" : "linear-gradient(rgba(10,12,20,0.55), rgba(10,12,20,0.92))",
        textAlign: tall ? "center" : "left" }}>
        {lines.map((line, i) => (
          <span key={i} style={{ fontFamily: FONT, fontWeight: 900, fontSize: size * 0.8, lineHeight: 1.1, letterSpacing: 1,
            color: i === lines.length - 1 ? colour : "#fff", marginRight: tall ? 0 : 0.3 * size, display: tall ? "block" : "inline" }}>{line}</span>))}
      </div>);
  } else {
    // classic, and the words of the ring design
    const s = d === "ring" ? size * 0.85 : size;
    words = (
      <div style={{ position: "absolute", left: box.left, width: tall ? box.width : "auto",
        top: tall ? box.top : 0, bottom: tall ? "auto" : 0,
        display: "flex", flexDirection: "column", justifyContent: d === "ring" && !tall ? "flex-start" : "center",
        paddingTop: d === "ring" && !tall ? 80 * k : 0, textAlign: tall ? "center" : "left", transform: "rotate(-3deg)" }}>
        {lines.map((line, i) => (
          <div key={i} style={{ fontFamily: FONT, fontWeight: 900, fontSize: s, lineHeight: 1.04, letterSpacing: 1,
            color: i === lines.length - 1 ? colour : "#fff", ...stroke(s), textShadow: `0 ${Math.round(10 * k)}px 0 rgba(0,0,0,0.4)` }}>{line}</div>))}
      </div>);
  }

  let ring = null;
  if (d === "ring") {
    const cx = at[0] * width, cy = at[1] * height, r = (tall ? 190 : 175 * k);
    // the arrow starts under the words and ends at the ring's edge
    const sx = tall ? width * 0.5 : box.left + 380 * k, sy = tall ? box.top + size * lines.length * 1.1 + 40 : 80 * k + size * lines.length * 0.9 + 40 * k;
    const ang = Math.atan2(cy - sy, cx - sx), ex = cx - Math.cos(ang) * (r + 18 * k), ey = cy - Math.sin(ang) * (r + 18 * k);
    const mx = (sx + ex) / 2 - Math.sin(ang) * 60 * k, my = (sy + ey) / 2 + Math.cos(ang) * 60 * k;
    const head = 34 * k, a1 = ang + Math.PI * 0.82, a2 = ang - Math.PI * 0.82;
    const w = Math.round(14 * k);
    ring = (
      <svg width={width} height={height} style={{ position: "absolute", left: 0, top: 0 }}>
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          {[[INK, w + 10], [colour, w]].map(([c, sw], i) => (
            <g key={i} stroke={c} strokeWidth={sw}>
              <circle cx={cx} cy={cy} r={r} />
              <path d={`M ${sx} ${sy} Q ${mx} ${my} ${ex} ${ey}`} />
              <path d={`M ${ex + Math.cos(a1) * head} ${ey + Math.sin(a1) * head} L ${ex} ${ey} L ${ex + Math.cos(a2) * head} ${ey + Math.sin(a2) * head}`} />
            </g>))}
        </g>
      </svg>);
  }

  return (
    <AbsoluteFill style={{ backgroundColor: "#0c1220" }}>
      {picture}
      {d === "frame" ? null : <AbsoluteFill style={{ background: d === "sticker" ? side.replace(/0\.8\)/, "0.45)").replace(/0\.7\)/, "0.45)") : side }} />}
      {ring}
      {words}
      {d === "frame" ? <AbsoluteFill style={{ border: `${Math.round(18 * k)}px solid ${colour}`, boxShadow: `inset 0 0 0 ${Math.round(24 * k)}px ${INK}` }} /> : null}
    </AbsoluteFill>
  );
};

/** Before | after. Wide: left and right halves, each showing the middle of its picture; tall: top and bottom. */
const Split = ({ files, tall, before, colour, k, width, height, L, labels }) => {
  const grade = "contrast(1.1) saturate(1.22)";
  const half = (src, i) => {
    const box = tall ? { left: 0, right: 0, top: i ? height / 2 : 0, height: height / 2 } : { top: 0, bottom: 0, left: i ? width / 2 : 0, width: width / 2 };
    return (
      <div key={i} style={{ position: "absolute", overflow: "hidden", ...box }}>
        {/* the after picture frames its subject right of centre: that part is kept */}
        <Img src={staticFile(src)} style={{ position: "absolute", width: tall ? "100%" : width, height: tall ? height : "100%",
          left: tall ? 0 : i ? -width * 0.42 : -width * 0.25, top: tall ? (i ? -height * 0.38 : -height * 0.25) : 0, objectFit: "cover", filter: grade }} />
        <AbsoluteFill style={{ background: "radial-gradient(ellipse at 50% 55%, rgba(0,0,0,0) 55%, rgba(0,0,0,0.35) 100%)" }} />
      </div>);
  };
  const s = tall ? 118 : 92 * k;
  const label = (text, i) => (
    <div key={i} style={{ position: "absolute", fontFamily: FONT, fontWeight: 900, fontSize: s, lineHeight: 1, letterSpacing: 2,
      color: i ? colour : "#fff", ...stroke(s, 0.14), textShadow: `0 ${10 * k}px 0 rgba(0,0,0,0.45)`,
      ...(tall ? { left: 0, right: 0, textAlign: "center", top: i ? height / 2 + 110 : L.zone.top + 40 }
               : { top: 44 * k, left: i ? width / 2 + 44 * k : 44 * k }), transform: `rotate(${i ? 2 : -3}deg)` }}>{text}</div>);
  const line = Math.round((tall ? 16 : 14) * k);
  const a = 70 * k;                                        // the arrow across the seam, from before to after
  const cx = width / 2, cy = height / 2;
  const arrow = tall
    ? `M ${cx - a * 0.55} ${cy - a * 0.35} L ${cx} ${cy + a * 0.35} L ${cx + a * 0.55} ${cy - a * 0.35}`
    : `M ${cx - a * 0.35} ${cy - a * 0.55} L ${cx + a * 0.35} ${cy} L ${cx - a * 0.35} ${cy + a * 0.55}`;
  return (
    <AbsoluteFill style={{ backgroundColor: "#0c1220" }}>
      {half(before, 0)}
      {half(tall ? files.cover_bg : files.thumb_bg, 1)}
      <div style={{ position: "absolute", background: INK, ...(tall ? { left: 0, right: 0, top: height / 2 - line / 2, height: line } : { top: 0, bottom: 0, left: width / 2 - line / 2, width: line }) }} />
      <svg width={width} height={height} style={{ position: "absolute", left: 0, top: 0 }}>
        <circle cx={cx} cy={cy} r={a * 0.95} fill={colour} stroke={INK} strokeWidth={line * 0.8} />
        <path d={arrow} fill="none" stroke={INK} strokeWidth={line * 1.1} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {labels.slice(0, 2).map(label)}
    </AbsoluteFill>
  );
};
