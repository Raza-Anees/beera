// Builds Beera's Windows installer: apps/beera-ui/release/Beera-Setup-<version>.exe
//   node scripts/package-app.mjs
// The installer holds the window and tray only (everything it runs is bundled into out/ by electron-vite).
// The core, the games and the tools stay in your Beera folder (the GitHub checkout); the app asks for it once.
// It is not code-signed, so Windows SmartScreen asks "Run anyway" the first time.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const ui = path.join(root, "apps", "beera-ui");
const stage = path.join(ui, "release", "stage");
const run = (cmd, cwd = root) => execSync(cmd, { cwd, stdio: "inherit", env: { ...process.env, ELECTRON_RENDERER_URL: "" } });

run("node scripts/make-icon.mjs");
run("npm run build -w @beera/ui");

const pkg = JSON.parse(readFileSync(path.join(ui, "package.json"), "utf8"));
const electron = JSON.parse(readFileSync(path.join(root, "node_modules", "electron", "package.json"), "utf8")).version;
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
cpSync(path.join(ui, "out"), path.join(stage, "out"), { recursive: true });
// a package with no dependencies: nothing from node_modules goes into the installer
writeFileSync(path.join(stage, "package.json"), JSON.stringify({
  name: "beera", productName: "Beera", version: pkg.version, main: "out/main/index.js",
  description: "Beera, your video agent", author: "Raza Anees",
}, null, 2));

const config = {
  appId: "app.beera.desktop", productName: "Beera", electronVersion: electron,
  electronDist: path.join(root, "node_modules", "electron", "dist"),      // the Electron already here: no download
  directories: { output: path.join(ui, "release"), buildResources: path.join(ui, "build") },
  files: ["out/**/*", "package.json"], npmRebuild: false, asar: true,
  win: { target: [{ target: "nsis", arch: ["x64"] }], icon: path.join(ui, "build", "icon.png") },
  nsis: {
    oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true, createStartMenuShortcut: true, shortcutName: "Beera",
    artifactName: "Beera-Setup-${version}.${ext}", runAfterFinish: true,
  },
};
const cfgFile = path.join(ui, "release", "builder.json");
writeFileSync(cfgFile, JSON.stringify(config, null, 2));
run(`npx electron-builder --win --projectDir "${stage}" --config "${cfgFile}" --publish never`, root);
console.log(`\nInstaller: ${path.join(ui, "release", `Beera-Setup-${pkg.version}.exe`)}`);
