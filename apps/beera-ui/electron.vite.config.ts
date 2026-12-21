import { readFileSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "electron-vite";
import type { Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Dev only: lets the screens run in a plain browser tab (no Electron preload), by handing the page the core's
// address from data/core.json, the same file the Electron window reads. Only the dev server on this PC serves it.
const coreLink = (): Plugin => ({
  name: "beera-core-link",
  apply: "serve",
  configureServer(server) {
    const file = path.join(process.env.BEERA_HOME || path.resolve(__dirname, "../.."), "data", "core.json");
    server.middlewares.use("/__beera/connection", (_req, res) => {
      try {
        res.setHeader("content-type", "application/json");
        res.end(readFileSync(file, "utf8"));
      } catch {
        res.statusCode = 404;
        res.end("null");
      }
    });
  },
});

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    plugins: [react(), tailwindcss(), coreLink()],
  },
});
