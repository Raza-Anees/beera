// Writes apps/beera-ui/build/icon.png (512 px): Beera's orb, the same drawing as the window and tray icon.
// electron-builder turns it into the .exe and installer icon. Run: node scripts/make-icon.mjs
import { writeFileSync } from "node:fs";
import { orbPng } from "../apps/beera-ui/src/main/orb.ts";
const out = new URL("../apps/beera-ui/build/icon.png", import.meta.url);
writeFileSync(out, orbPng(512));
console.log("wrote", out.pathname);
