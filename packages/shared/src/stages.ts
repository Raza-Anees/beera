// The pipeline's stages in run order (docs/ARCHITECTURE.md section 4: voice comes before the scene,
// so the animation can be timed to the spoken words). Phase 1 runs practice versions of these.
import type { Pool } from "./jobs.ts";

export type StageDef = {
  name: string;
  title: string;
  pool: Pool;
  weight: number;        // share of the job's practice time
  max_attempts: number;
  timeout_s?: number;     // time limit for one try (practice stages work it out from their length)
};

export const PIPELINE: StageDef[] = [
  { name: "ideation", title: "Ideas", pool: "net", weight: 1, max_attempts: 3 },
  { name: "uniqueness", title: "Uniqueness check", pool: "cpu", weight: 1, max_attempts: 2 },
  { name: "script", title: "Script and shot list", pool: "net", weight: 1, max_attempts: 3 },
  { name: "voice", title: "Voice and word timing", pool: "cpu", weight: 2, max_attempts: 3 },
  { name: "scene", title: "Scene build", pool: "cpu", weight: 1, max_attempts: 2 },
  { name: "render", title: "Render", pool: "gpu", weight: 6, max_attempts: 2 },
  { name: "look", title: "Look", pool: "cpu", weight: 1, max_attempts: 2 },
  { name: "edit", title: "Edit", pool: "cpu", weight: 2, max_attempts: 2 },
  { name: "qc", title: "Quality checks", pool: "cpu", weight: 1, max_attempts: 3 },
  { name: "thumbnail", title: "Thumbnail", pool: "cpu", weight: 1, max_attempts: 2 },
  { name: "metadata", title: "Titles and tags", pool: "net", weight: 1, max_attempts: 3 },
  { name: "package", title: "Package", pool: "cpu", weight: 1, max_attempts: 2 },
];

// A real short from a typed idea. Phase 3 adds the quality checks after the edit; ideas, uniqueness
// and titles come in Phase 4. Blender stages share the gpu pool so only one Blender runs at a time.
export const VIDEO_PIPELINE: StageDef[] = [
  // a typed idea takes a second; an approved idea is written into a shot list by the language model
  { name: "script", title: "Script and shot list", pool: "net", weight: 1, max_attempts: 2, timeout_s: 1800 },
  { name: "voice", title: "Voice and word timing", pool: "cpu", weight: 3, max_attempts: 2, timeout_s: 1800 },
  { name: "sound", title: "Music and sound effects", pool: "cpu", weight: 1, max_attempts: 2, timeout_s: 600 },
  { name: "scene", title: "Scene build", pool: "gpu", weight: 2, max_attempts: 2, timeout_s: 1200 },
  { name: "render", title: "Render", pool: "gpu", weight: 20, max_attempts: 3, timeout_s: 6 * 3600 },
  { name: "look", title: "Look", pool: "cpu", weight: 1, max_attempts: 2, timeout_s: 900 },
  { name: "edit", title: "Edit", pool: "cpu", weight: 4, max_attempts: 2, timeout_s: 3600 },
  { name: "qc", title: "Quality checks", pool: "cpu", weight: 2, max_attempts: 2, timeout_s: 1800 },
  { name: "thumbnail", title: "Thumbnail", pool: "gpu", weight: 2, max_attempts: 2, timeout_s: 1800 },
  // Phase 4: titles, description, tags per platform (the model writes them for an approved idea), and
  // the title and thumbnail compared with earlier videos
  { name: "metadata", title: "Titles and tags", pool: "net", weight: 1, max_attempts: 2, timeout_s: 1800 },
  { name: "package", title: "Package", pool: "cpu", weight: 1, max_attempts: 2, timeout_s: 900 },
];

// Phase 4: the language model writes a batch of ideas; the gate turns away the ones too close to earlier work
export const IDEAS_PIPELINE: StageDef[] = [
  { name: "ideation", title: "Write ideas", pool: "net", weight: 4, max_attempts: 2, timeout_s: 3600 },
  // it may ask the writer twice more for ideas in place of copies, so it gets the writer's time too
  { name: "uniqueness", title: "Uniqueness check", pool: "cpu", weight: 2, max_attempts: 2, timeout_s: 3 * 3600 },
];

export const pipelineFor = (kind: string): StageDef[] =>
  kind === "video" ? VIDEO_PIPELINE : kind === "ideas" ? IDEAS_PIPELINE : PIPELINE;
