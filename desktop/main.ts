import { app, BrowserWindow, dialog, Menu, protocol, session } from "electron";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { answerApi } from "./api.js";
import { startBackend } from "./backend/start.js";
import { createDataActions } from "./data.js";
import { openOutside } from "./links.js";
import { buildMenu } from "./menu.js";

const SCHEME = "app";
const HOST = "accountable";
const here = path.dirname(fileURLToPath(import.meta.url));
const frontend = path.resolve(here, "../../../frontend/dist");

// The app opens its own pages and answers its own API on this address, so no network port is open.
protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

/** The built frontend's file for a path, or its index.html for a page the router handles. */
function fileFor(pathname: string): string {
  const wanted = path.join(frontend, path.normalize(decodeURIComponent(pathname)));
  const inside = wanted.startsWith(frontend + path.sep);
  return inside && existsSync(wanted) && !wanted.endsWith(path.sep) ? wanted : path.join(frontend, "index.html");
}

const TYPES: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".json": "application/json",
};

async function serve(file: string): Promise<Response> {
  const type = TYPES[path.extname(file)] ?? "application/octet-stream";
  return new Response(await readFile(file), { headers: { "content-type": type } });
}

let backend: ReturnType<typeof startBackend>;

function handle(request: Request): Response | Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname.startsWith("/api/")) return answerApi(backend.app, request);
  return serve(fileFor(pathname));
}

function openWindow() {
  const window = new BrowserWindow({
    width: 1280,
    height: 860,
    title: "Accountable",
    // No spell checker: it would fetch its dictionary from Google.
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  // Links go to the system's browser or mail app, never into the app's own window.
  window.webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (url.startsWith(`${SCHEME}://${HOST}/`)) return;
    event.preventDefault();
    openOutside(url);
  });
  // A page with changes not saved asks before it goes, on a reload or when the window is closed, which Electron would otherwise refuse without a word.
  window.webContents.on("will-prevent-unload", (event) => {
    const choice = dialog.showMessageBoxSync(window, {
      type: "question",
      message: "Leave this page?",
      detail: "Changes you made may not be saved.",
      buttons: ["Leave", "Stay"],
      defaultId: 1,
      cancelId: 1,
    });
    if (choice === 0) event.preventDefault();
  });
  void window.loadURL(`${SCHEME}://${HOST}/`);
}

// Chromium's own background services, such as its component updater, would call out to Google. The app stays offline.
for (const name of ["disable-component-update", "disable-background-networking", "disable-sync", "no-pings"]) {
  app.commandLine.appendSwitch(name);
}

void app.whenReady().then(() => {
  // The data file is in the usual folder for app data, and a new one starts with the sample data.
  backend = startBackend(path.join(app.getPath("userData"), "accountable.db"));
  protocol.handle(SCHEME, handle);
  session.defaultSession.setSpellCheckerEnabled(false);
  session.defaultSession.setSpellCheckerLanguages([]);
  // Offline for good: anything that isn't the app's own address is refused.
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !/^(app|devtools|data|blob):/.test(details.url) });
  });
  // PDFs and other files the app makes are saved through the system's Save dialog.
  session.defaultSession.on("will-download", (_event, item) => {
    item.setSaveDialogOptions({ defaultPath: path.join(app.getPath("downloads"), item.getFilename()) });
  });
  Menu.setApplicationMenu(buildMenu(createDataActions(() => backend.database)));
  openWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) openWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
