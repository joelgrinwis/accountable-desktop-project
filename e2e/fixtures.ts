import { expect, test as base, type APIRequestContext, type Page } from "@playwright/test";
import { copyFileSync, existsSync, readdirSync } from "node:fs";
import path from "node:path";

import { ApiClient, addRouting } from "./api";
import { ORIGIN, downloadsFolder, makeDataFolder, outsideAddresses, startApp, type RunningApp } from "./app";
import { limitsFolder } from "./limits";
import { currentApp, useApp } from "./helpers";

type Fixtures = {
  /** What the app's data file starts from: the sample data, or the Q1 limits for the speed tests. */
  startFrom: "sample" | "limits";
  /** The built desktop app, started on a data folder of its own that begins with the sample data. */
  app: RunningApp;
  /** Names a console error this test expects. Anything else fails it. */
  expectConsoleError: (pattern: RegExp) => void;
  /** Names an address this test makes the page try to reach, to see the app refuse it. Any other fails the test. */
  expectOutsideRequest: (pattern: RegExp) => void;
  appChecks: void;
};

type WatchState = { allowed: RegExp[]; allowedOutside: RegExp[]; problems: string[] };

// Each test gets a new page, so keeping the state with the page keeps it to one test.
const watchStates = new WeakMap<Page, WatchState>();

function watchStateOf(page: Page): WatchState {
  let watchState = watchStates.get(page);
  if (!watchState) {
    watchState = { allowed: [], allowedOutside: [], problems: [] };
    watchStates.set(page, watchState);
  }
  return watchState;
}

/** Addresses the app itself makes: its own pages and API, and the page's inline data and blobs. */
const OWN_SCHEMES = new Set(["app:", "data:", "blob:", "devtools:", "about:"]);

/** Collects what a page does that no test should let pass: console errors, and requests that leave the app. */
function watchPage(page: Page) {
  const watchState = watchStateOf(page);
  const isAllowed = (text: string) => watchState.allowed.some((pattern) => pattern.test(text));

  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = `${message.text()} ${message.location().url}`;
    if (!isAllowed(text)) watchState.problems.push(`Console error: ${text}`);
  });
  page.on("pageerror", (error) => {
    if (!isAllowed(error.message)) watchState.problems.push(`Page error: ${error.message}`);
  });
  // The app makes no request outside itself. It refuses one, and the test fails that it tried.
  page.on("request", (request) => {
    const { href, protocol } = new URL(request.url());
    if (OWN_SCHEMES.has(protocol) || watchState.allowedOutside.some((pattern) => pattern.test(href))) return;
    watchState.problems.push(`Left the computer: ${request.url()}`);
  });
}

/** Fails the test for any address outside the app that the closed app asked for. */
function noteOutsideRequests(watchState: WatchState, running: RunningApp) {
  for (const address of outsideAddresses(running.netLog)) {
    if (!watchState.allowedOutside.some((pattern) => pattern.test(address))) {
      watchState.problems.push(`The app asked for ${address}`);
    }
  }
}

/** Makes page.goto take the app's own paths, as it would with a base address. */
function goToPaths(page: Page) {
  const goto = page.goto.bind(page);
  page.goto = async (url, options) => {
    const address = url.startsWith("/") ? `${ORIGIN}${url}` : url;
    // A navigation to the address the page is on already is aborted by Chromium for a custom address, as a reload would be.
    if (address === page.url()) return page.reload(options);
    return goto(address, options);
  };
}

/** Every file the app saves goes to the test's folder, with no Save dialog to answer. */
async function saveDownloadsInTheFolder(running: RunningApp) {
  // Nobody answers the question a page with unsaved changes asks on a reload, so a test leaves the page, as Playwright does on a web page.
  await running.electron.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = (() => 0) as typeof dialog.showMessageBoxSync;
  });
  await running.electron.evaluate(({ session }, folder) => {
    globalThis.__saved = [];
    session.defaultSession.on("will-download", (_event, item) => {
      const saved = `${folder}/${item.getFilename()}`;
      item.setSavePath(saved);
      item.once("done", (_done, state) => globalThis.__saved?.push({ name: item.getFilename(), path: saved, state }));
    });
  }, downloadsFolder(running.folder));
}

const DEFAULT_VIEWPORT = { width: 1440, height: 900 };

/** Starts the built app, on a new data folder or one an earlier start used, with everything a test needs set up. */
export async function launchApp(viewport = DEFAULT_VIEWPORT, folder?: string) {
  const running = await startApp(viewport, folder);
  addRouting(running.page, running.electron);
  goToPaths(running.page);
  await saveDownloadsInTheFolder(running);
  await running.page.getByRole("heading", { level: 1 }).first().waitFor();
  return running;
}

/**
 * Quits the app and starts it again on the same data folder, as when a person closes it and opens it later.
 * What the new window does is checked with the first one's, so a test can't miss a problem after the restart.
 */
export async function restartApp(running: RunningApp) {
  const viewport = running.page.viewportSize() ?? DEFAULT_VIEWPORT;
  const previous = watchStateOf(running.page);
  await running.close();
  noteOutsideRequests(previous, running);
  const again = await launchApp(viewport, running.folder);
  watchStates.set(again.page, previous);
  watchPage(again.page);
  useApp(again);
  return again;
}

// Made once for the worker, the first time a test needs it, and copied for each test.
let limits: Promise<string> | undefined;

export const test = base.extend<Fixtures>({
  startFrom: ["sample", { option: true }],

  // Started before every hook, so a hook that changes the data finds the app's data file.
  app: [
    async ({ viewport, startFrom }, use, testInfo) => {
      let folder: string | undefined;
      if (startFrom === "limits") {
        folder = makeDataFolder();
        copyFileSync(
          path.join(await (limits ??= limitsFolder()), "accountable.db"),
          path.join(folder, "accountable.db"),
        );
      }
      const running = await launchApp(viewport ?? DEFAULT_VIEWPORT, folder);
      useApp(running);
      await use(running);
      if (testInfo.status !== testInfo.expectedStatus) {
        await testInfo.attach("screenshot", {
          body: await currentApp()
            .page.screenshot()
            .catch(() => Buffer.alloc(0)),
          contentType: "image/png",
        });
      }
      // A test may have restarted the app, so the one to close is the latest.
      const latest = currentApp();
      useApp(undefined);
      await latest.close();
      latest.remove();
      noteOutsideRequests(watchStateOf(latest.page), latest);
      expect(watchStateOf(latest.page).problems.filter((problem) => problem.startsWith("The app asked for"))).toEqual(
        [],
      );
    },
    { auto: true },
  ],

  page: async ({ app }, use) => {
    await app.page.getByRole("heading", { level: 1 }).first().waitFor();
    await use(app.page);
  },

  request: async ({ app }, use) => {
    await use(new ApiClient(app.electron) as unknown as APIRequestContext);
  },

  expectConsoleError: async ({ page }, use) => {
    await use((pattern) => watchStateOf(page).allowed.push(pattern));
  },

  expectOutsideRequest: async ({ page }, use) => {
    await use((pattern) => watchStateOf(page).allowedOutside.push(pattern));
  },

  appChecks: [
    async ({ page }, use) => {
      watchPage(page);
      await use();
      expect(watchStateOf(page).problems, "Console errors or outside requests").toEqual([]);
    },
    { auto: true },
  ],
});

/** The files the app has saved in this test, by name. */
export function savedFiles(app: RunningApp) {
  const folder = downloadsFolder(app.folder);
  return existsSync(folder) ? readdirSync(folder).map((name) => path.join(folder, name)) : [];
}

export { expect };
