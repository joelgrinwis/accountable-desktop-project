// Builds the desktop app the end-to-end tests drive: the frontend, the compiled app, and the
// files the compiled backend reads at run time. npm run desktop builds the same way.

import path from "node:path";

import { ROOT, runSync, stop } from "./setup.mjs";

const frontendRequire = (await import("node:module")).createRequire(path.join(ROOT, "frontend", "package.json"));
const tsc = path.join(path.dirname(frontendRequire.resolve("typescript/package.json")), "bin", "tsc");

/** Runs each step in turn and stops at the first that fails. */
export function buildDesktop() {
  const steps = [
    ["the frontend", "npm", ["run", "build", "--workspace", "frontend", "--silent"]],
    ["the app", process.execPath, [tsc, "-p", "desktop"]],
    ["the app's files", process.execPath, [path.join(ROOT, "scripts", "copy-desktop-files.mjs")]],
  ];
  for (const [name, command, args] of steps) {
    if (runSync(command, args).status !== 0) stop(`Couldn't build ${name}.`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) buildDesktop();
