// Where the text goes. One plain function, used by the composition and written to layout.json
// by render.mjs, so the package stage can check the safe zones against the same numbers.
//
// safe: fractions of the frame kept free of text, because the platform draws its own buttons,
// title and description there (bottom ~25%, right ~15% on Shorts, Reels and TikTok).
export const DEFAULT_SAFE = { top: 0.06, bottom: 0.25, right: 0.15, left: 0.04 };
// a long landscape video (Phase 8) has no buttons drawn over it, only the player's progress bar
export const WIDE_SAFE = { top: 0.05, bottom: 0.07, right: 0.05, left: 0.05 };

export function layout(width, height, safe = DEFAULT_SAFE) {
  if (width > height) return wideLayout(width, height);
  const s = { ...DEFAULT_SAFE, ...(safe || {}) };
  const left = Math.round(width * s.left);
  const right = Math.round(width * (1 - s.right));         // nothing to the right of this x
  const bottom = Math.round(height * (1 - s.bottom));      // nothing below this y
  const top = Math.round(height * s.top);
  const w = right - left;
  const capH = Math.round(height * 0.12);
  return {
    width, height, safe: s,
    zone: { left, right, top, bottom },
    caption: { left, top: bottom - 30 - capH, width: w, height: capH, fontSize: Math.round(width * 0.074) },
    label: { left: left + 16, top: top + Math.round(height * 0.05), maxWidth: Math.round(w * 0.8) },
    title: { left, top: Math.round(height * 0.25), width: w },
    endCard: { left, top: Math.round(height * 0.17), width: w },
  };
}

function wideLayout(width, height) {
  const s = WIDE_SAFE;
  const left = Math.round(width * s.left);
  const right = Math.round(width * (1 - s.right));
  const bottom = Math.round(height * (1 - s.bottom));
  const top = Math.round(height * s.top);
  const capW = Math.round(width * 0.7);
  const capH = Math.round(height * 0.17);
  const mid = Math.round((width - capW) / 2);
  const cardW = Math.round(width * 0.8);
  return {
    width, height, safe: s, wide: true,
    zone: { left, right, top, bottom },
    caption: { left: mid, top: bottom - 10 - capH, width: capW, height: capH, fontSize: Math.round(height * 0.07) },
    label: { left: left + 16, top: top + Math.round(height * 0.03), maxWidth: Math.round((right - left) * 0.6) },
    title: { left: Math.round((width - cardW) / 2), top: Math.round(height * 0.26), width: cardW },
    endCard: { left: Math.round((width - cardW) / 2), top: Math.round(height * 0.2), width: cardW },
  };
}

/** The boxes that hold text, as [name, x0, y0, x1, y1], for the safe-zone check. */
export function textBoxes(L) {
  return [
    ["caption", L.caption.left, L.caption.top, L.caption.left + L.caption.width, L.caption.top + L.caption.height],
    ["label", L.label.left, L.label.top, L.label.left + L.label.maxWidth, L.label.top + 90],
    ["title", L.title.left, L.title.top, L.title.left + L.title.width, L.title.top + 600],
    ["endCard", L.endCard.left, L.endCard.top, L.endCard.left + L.endCard.width, L.endCard.top + 520],
  ];
}
