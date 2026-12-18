// Thumbnail (wide) and cover (tall): a still from the 3D scene with big words on top.
// Ported from mc-shorts src/Thumb.jsx; the cover keeps its words inside the safe zone.
import React from "react";
import { AbsoluteFill, Img, staticFile, useVideoConfig } from "remotion";
import { FONT, YELLOW, INK } from "./Short.jsx";
import { layout } from "./layout.js";

export const Poster = ({ timeline, files, tall, safe }) => {
  const { width, height } = useVideoConfig();
  if (!timeline) return <AbsoluteFill style={{ backgroundColor: "#0c1220" }} />;
  const lines = timeline.thumb;
  const longest = Math.max(...lines.map((l) => l.length));
  const L = layout(width, height, safe);
  const size = tall ? Math.min(150, (L.zone.right - L.zone.left) * 1.5 / longest) : Math.min(118, 1050 / longest);
  return (
    <AbsoluteFill style={{ backgroundColor: "#0c1220" }}>
      <Img src={staticFile(tall ? files.cover_bg : files.thumb_bg)} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
      <AbsoluteFill style={{ background: tall
        ? "linear-gradient(rgba(6,10,22,0.7), rgba(6,10,22,0) 42%, rgba(6,10,22,0) 78%, rgba(6,10,22,0.55))"
        : "linear-gradient(90deg, rgba(6,10,22,0.8), rgba(6,10,22,0.35) 46%, rgba(6,10,22,0) 68%)" }} />
      <div style={{ position: "absolute",
        left: tall ? L.zone.left : 50, width: tall ? L.zone.right - L.zone.left : "auto",
        top: tall ? 170 : 0, bottom: tall ? "auto" : 0,
        display: "flex", flexDirection: "column", justifyContent: "center", textAlign: tall ? "center" : "left",
        transform: "rotate(-3deg)" }}>
        {lines.map((line, i) => (
          <div key={i} style={{ fontFamily: FONT, fontWeight: 900, fontSize: size, lineHeight: 1.04, letterSpacing: 1,
            color: i === lines.length - 1 ? YELLOW : "#fff",
            WebkitTextStroke: `${Math.round(size * 0.16)}px ${INK}`, paintOrder: "stroke fill",
            textShadow: "0 10px 0 rgba(0,0,0,0.4)" }}>{line}</div>))}
      </div>
    </AbsoluteFill>
  );
};
