// Phase 4: the uniqueness gate (BUILD_SPEC.md section 7, stage 2). An idea is turned away when
//   - its meaning is too close to any earlier idea, script or title of the same game (embeddings), or
//   - its recipe changes fewer than 3 things against any of the channel's last 20 videos, or
//   - it uses the same hook type as either of the last 2 videos, or
//   - its title leans on a word already used in 3 of the last 15 titles (one motif, again and again).
// Thumbnails get a perceptual-hash check against earlier thumbnails.
import { RECIPE_KEYS, type IdeaDraft, type Recipe } from "@beera/shared";
import { cosine } from "./llm.ts";

// similarity was 0.85 until 2026-12-22: ideas that close still read as the same video
export const GATE = { similarity: 0.8, min_recipe_changes: 3, recipe_window: 20, hook_window: 2, thumb_distance: 10, title_similarity: 0.8,
  motif_window: 15, motif_repeats: 3 };

// words every title may use: they say nothing about what the video is
const COMMON = new Set(["the", "and", "with", "from", "that", "this", "what", "when", "your", "into", "just", "only", "every", "never",
  "first", "last", "night", "day", "minecraft", "steve", "inside", "outside", "before", "after", "over", "under", "have", "will",
  "dont", "cant", "wont", "isnt", "here", "there", "they", "them", "were", "been", "about", "again"]);

/** Title words already used in at least `repeats` of the newest `window` titles (a motif worn out). */
export function wornMotifs(title: string, past: Past[], window = GATE.motif_window, repeats = GATE.motif_repeats) {
  const words = (t: string) => new Set(norm(t).split(" ").map((w) => w.replace(/(ch|sh|x|ss)es$/, "$1").replace(/([^s])s$/, "$1")).filter((w) => w.length >= 4 && !COMMON.has(w)));
  const newest = [...past].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, window).map((p) => words(p.title));
  return [...words(title)].filter((w) => newest.filter((ws) => ws.has(w)).length >= repeats);
}

export type Past = { id: string; title: string; text: string; recipe: Recipe | null; created_at: string; vec?: number[] };

export const ideaText = (d: IdeaDraft) =>
  [d.title_lines.join(" "), d.hook.text, d.premise, ...d.beats.map((b) => b.text)].join("\n");

export function recipeChanges(a: Recipe, b: Recipe) {
  // recipes from before gameplay have no kind: they were stories
  const val = (r: Recipe, k: keyof Recipe) => String(r[k] ?? (k === "kind" ? "story" : ""));
  return RECIPE_KEYS.filter((k) => k !== "caption_style" && norm(val(a, k)) !== norm(val(b, k)));
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Every reason the gate has to turn this idea away (empty: it may go on). */
export function gateReasons(draft: IdeaDraft, vec: number[] | null, past: Past[], opts = GATE) {
  const reasons: string[] = [];
  let top = { score: 0, title: "" };
  if (vec) {
    for (const p of past) {
      if (!p.vec) continue;
      const s = cosine(vec, p.vec);
      if (s > top.score) top = { score: s, title: p.title };
    }
    if (top.score > opts.similarity) {
      reasons.push(`Too close to "${top.title}" (similarity ${top.score.toFixed(2)}, the limit is ${opts.similarity}).`);
    }
  }
  const newest = [...past].filter((p) => p.recipe).sort((a, b) => b.created_at.localeCompare(a.created_at));
  for (const p of newest.slice(0, opts.recipe_window)) {
    const changed = recipeChanges(draft.recipe, p.recipe!);
    if (changed.length < opts.min_recipe_changes) {
      reasons.push(`Its recipe changes only ${changed.length} thing(s) against "${p.title}" (${changed.join(", ") || "nothing"}); at least ${opts.min_recipe_changes} must change.`);
      break;
    }
  }
  const lastHooks = newest.slice(0, opts.hook_window);
  const same = lastHooks.find((p) => p.recipe!.hook_type === draft.recipe.hook_type);
  if (same) reasons.push(`Same hook type (${draft.recipe.hook_type}) as "${same.title}", one of the last ${opts.hook_window} videos.`);
  const worn = wornMotifs(draft.title_lines.join(" "), past, opts.motif_window, opts.motif_repeats);
  if (worn.length) reasons.push(`Its title leans on "${worn.join('", "')}", already in ${opts.motif_repeats} or more of the last ${opts.motif_window} titles; find a new subject.`);
  if (draft.hook.hook_type !== draft.recipe.hook_type) reasons.push(`The hook says ${draft.hook.hook_type} but the recipe says ${draft.recipe.hook_type}.`);
  return { reasons, similarity: vec ? Number(top.score.toFixed(4)) : null, closest: top.title || null };
}

// ---------------------------------------------------------------- titles
/** Word-set similarity of two titles, 0..1 (Dice coefficient over words and word pairs). */
export function titleSimilarity(a: string, b: string) {
  const grams = (s: string) => {
    const w = norm(s).split(" ").filter(Boolean);
    return new Set([...w, ...w.slice(1).map((x, i) => `${w[i]} ${x}`)]);
  };
  const A = grams(a), B = grams(b);
  if (!A.size || !B.size) return 0;
  let both = 0;
  for (const g of A) if (B.has(g)) both++;
  return (2 * both) / (A.size + B.size);
}

export function closestTitle(title: string, used: string[]) {
  let best = { score: 0, title: "" };
  for (const u of used) {
    const s = titleSimilarity(title, u);
    if (s > best.score) best = { score: s, title: u };
  }
  return best;
}

// ---------------------------------------------------------------- thumbnails
/** 64-bit perceptual hash (DCT of a 32x32 grey picture, top-left 8x8, above or below the median). */
export function phash(gray32: Uint8Array): bigint {
  if (gray32.length !== 1024) throw new Error("phash needs a 32x32 grey picture (1024 bytes)");
  const N = 32;
  const c = (k: number) => (k === 0 ? Math.SQRT1_2 : 1);
  const coef: number[] = [];
  for (let u = 0; u < 8; u++) {
    for (let v = 0; v < 8; v++) {
      let s = 0;
      for (let x = 0; x < N; x++) {
        const cx = Math.cos(((2 * x + 1) * u * Math.PI) / (2 * N));
        for (let y = 0; y < N; y++) s += gray32[y * N + x]! * cx * Math.cos(((2 * y + 1) * v * Math.PI) / (2 * N));
      }
      coef.push(c(u) * c(v) * s);
    }
  }
  const ac = coef.slice(1);
  const median = [...ac].sort((a, b) => a - b)[Math.floor(ac.length / 2)]!;
  let h = 0n;
  for (let i = 0; i < 64; i++) if (coef[i]! > median) h |= 1n << BigInt(i);
  return h;
}

export function hamming(a: bigint, b: bigint) {
  let x = a ^ b, n = 0;
  while (x) { n += Number(x & 1n); x >>= 1n; }
  return n;
}
