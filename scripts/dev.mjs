// npm run dev: fetches what's missing on the first run, builds the desktop app, then opens it.

import path from "node:path";

import { buildDesktop } from "./build-desktop.mjs";
import { ROOT, setup, start } from "./setup.mjs";

setup();
buildDesktop();

const electron = path.join(ROOT, "node_modules", ".bin", process.platform === "win32" ? "electron.cmd" : "electron");
const app = start(electron, ["."], { shell: process.platform === "win32" });
app.on("exit", (code) => process.exit(code ?? 0));
// Ctrl+C reaches every process in the window on Mac and Linux. Pass a signal sent to this one alone on.
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => app.kill(signal));
}
