import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, readlinkSync } from "node:fs";

import path from "node:path";

import type { RunningApp } from "./app";

// What a test does with the parts of a desktop app that a web page has none of:
// the menu, the system's dialogs, the system's browser and the network ports.

type Shown = { message: string; detail: string; buttons: string[] };

declare global {
  var __shownDialogs: Shown[] | undefined;
  var __openedLinks: string[] | undefined;
  var __saved: { name: string; path: string; state: string }[] | undefined;
}

/**
 * Answers the app's warning dialogs by pressing the named button, and keeps what each one said.
 * No window can be answered by a test, so the system's dialog is replaced for the length of the test.
 */
export async function answerDialogsWith(app: RunningApp, button: string) {
  await app.electron.evaluate(({ dialog }, label) => {
    globalThis.__shownDialogs = [];
    dialog.showMessageBox = (async (...given: unknown[]) => {
      const options = given.find((each) => typeof each === "object" && each !== null && "message" in each) as {
        message: string;
        detail: string;
        buttons: string[];
      };
      globalThis.__shownDialogs?.push({ message: options.message, detail: options.detail, buttons: options.buttons });
      return { response: options.buttons.indexOf(label), checkboxChecked: false };
    }) as typeof dialog.showMessageBox;
  }, button);
}

/** The warnings the app has shown since answerDialogsWith. */
export async function shownDialogs(app: RunningApp): Promise<Shown[]> {
  return app.electron.evaluate(() => globalThis.__shownDialogs ?? []);
}

/** Chooses a menu item by its labels, as File then Start empty…, the way a click on it would. */
export async function chooseFromMenu(app: RunningApp, ...labels: string[]) {
  await app.electron.evaluate(({ BrowserWindow, Menu }, path) => {
    const window = BrowserWindow.getAllWindows()[0]!;
    // With no window manager, as in the cloud, nothing has the focus, and the menu acts on the focused window.
    BrowserWindow.getFocusedWindow = () => window;
    let items = Menu.getApplicationMenu()?.items ?? [];
    let found: (typeof items)[number] | undefined;
    for (const label of path) {
      found = items.find((item) => item.label === label);
      items = found?.submenu?.items ?? [];
    }
    if (!found) throw new Error(`No menu item ${path.join(" > ")}`);
    found.click(undefined, window, undefined);
  }, labels);
}

/** The labels of the menu, one list for each of its menus, as a person sees them. */
export async function menuLabels(app: RunningApp): Promise<Record<string, string[]>> {
  return app.electron.evaluate(({ Menu }) =>
    Object.fromEntries(
      (Menu.getApplicationMenu()?.items ?? []).map((item) => [
        item.label,
        (item.submenu?.items ?? []).map((sub) => sub.label).filter(Boolean),
      ]),
    ),
  );
}

/** Keeps the links the app hands to the system's browser or mail app, instead of opening them. */
export async function keepOpenedLinks(app: RunningApp) {
  await app.electron.evaluate(({ shell }) => {
    globalThis.__openedLinks = [];
    shell.openExternal = (async (url: string) => {
      globalThis.__openedLinks?.push(url);
    }) as typeof shell.openExternal;
  });
}

export async function openedLinks(app: RunningApp): Promise<string[]> {
  return app.electron.evaluate(() => globalThis.__openedLinks ?? []);
}

/** The process ids of the app: its main process and the ones it started. */
async function appProcesses(app: RunningApp): Promise<number[]> {
  return app.electron.evaluate(({ app: electronApp }) => electronApp.getAppMetrics().map((metric) => metric.pid));
}

/** Every network port the app's processes listen on, whatever the system. */
export async function listeningPorts(app: RunningApp): Promise<string[]> {
  const pids = await appProcesses(app);
  if (process.platform === "linux") return listeningPortsOnLinux(pids);
  if (process.platform === "win32") return listeningPortsOnWindows(pids);
  return listeningPortsWithLsof(pids);
}

function listeningPortsOnLinux(pids: number[]): string[] {
  const owned = new Set<string>();
  for (const pid of pids) {
    for (const fd of readdirSync(`/proc/${pid}/fd`)) {
      const target = readlinkSync(`/proc/${pid}/fd/${fd}`);
      const socket = /^socket:\[(\d+)\]$/.exec(target);
      if (socket) owned.add(socket[1]!);
    }
  }
  const listening: string[] = [];
  // TCP sockets in the listening state, and any UDP socket bound to a port.
  for (const [file, state] of [
    ["tcp", "0A"],
    ["tcp6", "0A"],
    ["udp", null],
    ["udp6", null],
  ] as const) {
    // A system with no IPv6 has no table for it.
    if (!existsSync(`/proc/net/${file}`)) continue;
    for (const line of readFileSync(`/proc/net/${file}`, "utf8").split("\n").slice(1)) {
      const columns = line.trim().split(/\s+/);
      if (columns.length < 10 || !owned.has(columns[9]!)) continue;
      if (state === null || columns[3] === state) listening.push(`${file} ${columns[1]}`);
    }
  }
  return listening;
}

function listeningPortsWithLsof(pids: number[]): string[] {
  // lsof exits with 1 when it finds nothing, which is the answer wanted here.
  const names = (...filter: string[]) => {
    try {
      const output = execFileSync("lsof", ["-nP", "-a", "-p", pids.join(","), ...filter, "-F", "n"], {
        encoding: "utf8",
      });
      return output.split("\n").filter((line) => line.startsWith("n"));
    } catch {
      return [];
    }
  };
  return [...names("-iTCP", "-sTCP:LISTEN"), ...names("-iUDP")];
}

function listeningPortsOnWindows(pids: number[]): string[] {
  const output = execFileSync("netstat", ["-ano"], { encoding: "utf8" });
  return output
    .split("\n")
    .filter((line) => /LISTENING|UDP/.test(line) && pids.includes(Number(line.trim().split(/\s+/).at(-1))));
}

/** A file the app saved, as the system's Save dialog would have let it. */
export type SavedFile = { name: string; path: string };

/**
 * Does what makes the app save a file, such as pressing Download PDF, and waits until the file is
 * saved. The Save dialog has no one to answer it in a test, so the file goes to a folder of the test's.
 */
export async function saveFile(app: RunningApp, action: () => Promise<unknown>): Promise<SavedFile> {
  const saved = () => app.electron.evaluate(() => globalThis.__saved ?? []);
  const before = (await saved()).length;
  await action();
  const deadline = Date.now() + 15_000;
  for (;;) {
    const now = await saved();
    if (now.length > before) {
      const file = now[now.length - 1]!;
      if (file.state !== "completed") throw new Error(`Saving ${file.name} ${file.state}`);
      return { name: file.name, path: file.path };
    }
    if (Date.now() > deadline) throw new Error("The app saved no file");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** The ports the test launcher makes Electron open to drive it, as the end of a listening address: `:` and the port in hex and in decimal. */
export async function debuggingPorts(app: RunningApp): Promise<string[]> {
  const inspector = await app.electron.evaluate(() =>
    (globalThis as unknown as { __e2e: { inspectorUrl: () => string | undefined } }).__e2e.inspectorUrl(),
  );
  const ports = [Number(/:(\d+)\//.exec(inspector ?? "")?.[1])];
  const active = path.join(app.folder, "DevToolsActivePort");
  if (existsSync(active)) ports.push(Number(readFileSync(active, "utf8").split("\n")[0]));
  return ports.filter(Boolean).flatMap((port) => [`:${port.toString(16).toUpperCase().padStart(4, "0")}`, `:${port}`]);
}
