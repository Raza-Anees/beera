// The pipeline's stages in run order (docs/ARCHITECTURE.md section 4: voice comes before the scene,
// so the animation can be timed to the spoken words). Phase 1 runs practice versions of these.
import type { Pool } from "./jobs.ts";

export type StageDef = {
  name: string;
  title: string;
  pool: Pool;
  weight: number;        // share of the job's practice time
  max_attempts: number;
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
