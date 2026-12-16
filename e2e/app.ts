import { _electron as electron, type ElectronApplication, type Page } from "@playwright/test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Where the built app opens its own pages and answers its own API. Nothing listens on a network port. */
export const ORIGIN = "app://accountable";

const LAUNCHER = path.join(ROOT, "e2e", "app-main.mjs");

/** A running copy of the built desktop app, with a data folder of its own. */
export type RunningApp = {
  electron: ElectronApplication;
  page: Page;
  /** The app's data folder, as the system's folder for app data would be. */
  folder: string;
  /** The SQLite file the app keeps its records in. */
  database: string;
  /** Where the app logs every request its own processes make, for outsideAddresses. */
  netLog: string;
  /** Closes the app. The folder stays until remove, so a test can start the app again on the same data. */
  close: () => Promise<void>;
  remove: () => void;
};

/** Where tests keep what they make, apart from the user's own data. Not inside the repository's data folder. */
export function makeDataFolder() {
  return mkdtempSync(path.join(tmpdir(), "accountable-app-"));
}

/** Chromium's sandbox can't start as root, as in the cloud. Only this launcher turns it off, never the app. */
function sandboxFlags() {
  return process.getuid?.() === 0 ? ["--no-sandbox"] : [];
}

/**
 * Starts the built app on a data folder. Without a folder, it makes a new one, so the app fills it with
 * the sample data. Playwright's own Electron support drives the window the app opens.
 */
export async function startApp(
  viewport: { width: number; height: number },
  existingFolder?: string,
): Promise<RunningApp> {
  const folder = existingFolder ?? makeDataFolder();
  const netLog = path.join(mkdtempSync(path.join(tmpdir(), "accountable-net-")), "net-log.json");
  const electronApp = await electron.launch({
    args: [LAUNCHER, `--user-data-dir=${folder}`, `--log-net-log=${netLog}`, "--disable-gpu", ...sandboxFlags()],
    cwd: ROOT,
    env: { ...process.env, ELECTRON_ENABLE_LOGGING: "0" } as Record<string, string>,
  });
  const page = await electronApp.firstWindow();
  await page.setViewportSize(viewport);
  // The app's own files come from the app, so a copy kept from the last load would only hide a request from a route a test sets.
  const session = await page.context().newCDPSession(page);
  await session.send("Network.enable");
  await session.send("Network.setCacheDisabled", { cacheDisabled: true });
  await page.waitForLoadState("domcontentloaded");
  return {
    electron: electronApp,
    page,
    folder,
    database: path.join(folder, "accountable.db"),
    netLog,
    close: async () => {
      await electronApp.close().catch(() => undefined);
    },
    remove: () => rmSync(folder, { recursive: true, force: true }),
  };
}

/** Where a test's downloads go: a folder in the app's own data folder, so it goes with it. */
export function downloadsFolder(folder: string) {
  const downloads = path.join(folder, "test-downloads");
  mkdirSync(downloads, { recursive: true });
  return downloads;
}

/**
 * The addresses outside the app that the app, and not just its page, asked for: Chromium's own services
 * such as spell checking or updates count too. Read once the app has closed and written its log.
 */
export function outsideAddresses(netLog: string): string[] {
  if (!existsSync(netLog)) return [];
  const found = new Set<string>();
  for (const [address] of readFileSync(netLog, "utf8").matchAll(/"url":"((?:https?|wss?|ftp):[^"]*)"/g)) {
    found.add(address.slice(7, -1));
  }
  rmSync(path.dirname(netLog), { recursive: true, force: true });
  return [...found];
}
