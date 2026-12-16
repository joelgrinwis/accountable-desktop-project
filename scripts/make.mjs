// npm run make: builds the frontend and the desktop backend, then the installer for this system.

import { spawnSync } from "node:child_process";
import path from "node:path";

import { ROOT } from "./setup.mjs";

function run(file, args) {
  const result = spawnSync(file, args, { cwd: ROOT, stdio: "inherit", shell: process.platform === "win32" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const bin = (name) => path.join(ROOT, "node_modules", ".bin", name);
run(bin("tsc"), ["-p", "desktop"]);
run(process.execPath, [path.join(ROOT, "scripts", "copy-desktop-files.mjs")]);
run(process.execPath, [path.join(ROOT, "node_modules", "vite", "bin", "vite.js"), "build", "frontend"]);
run(bin("electron-forge"), ["make"]);
