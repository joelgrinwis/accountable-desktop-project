import path from "node:path";

import type { Page } from "@playwright/test";

import { ORIGIN } from "./app";
import { debuggingPorts, keepOpenedLinks, listeningPorts, openedLinks } from "./desktop";
import { expect, test } from "./fixtures";
import { ROOT, addLinkedDeal, currentApp } from "./helpers";

// The desktop app keeps customer data on this computer by having nothing to reach it with: no network
// port, no outside request, and no file but its own pages. These checks stand where the web app's
// sign-in, token and server checks stood.

/** What the page gets from an address of the app, read from inside the page as the app's own code would. */
async function read(page: Page, target: string) {
  return page.evaluate(async (address) => {
    const reply = await fetch(address);
    return { status: reply.status, type: reply.headers.get("content-type") ?? "", text: await reply.text() };
  }, `${ORIGIN}${target}`);
}

test("the app has no network port open", async ({ app }) => {
  // Playwright's own way into the app, the debugging ports it asks Electron for, are all that's open here.
  const debugging = await debuggingPorts(app);
  const open = (await listeningPorts(app)).filter(
    (port) => !debugging.some((each) => port.toUpperCase().endsWith(each)),
  );
  expect(open).toEqual([]);
});

test("the API calls carry no cookie and no real token, and the page keeps none", async ({ page }) => {
  const sending: Promise<{ url: string; headers: Record<string, string> }>[] = [];
  page.on("request", (request) => {
    if (!new URL(request.url()).pathname.startsWith("/api/")) return;
    sending.push(request.allHeaders().then((headers) => ({ url: request.url(), headers })));
  });

  await page.goto("/organizations");
  await expect(page.getByRole("heading", { level: 1, name: "Organizations" })).toBeVisible();

  const reads = await Promise.all(sending);
  expect(reads.length).toBeGreaterThan(0);
  for (const { url, headers } of reads) {
    // The page sends a fixed word where the web app sent a token; nothing reads it.
    expect(headers.authorization ?? "Bearer desktop", url).toBe("Bearer desktop");
    expect(headers.cookie, url).toBeUndefined();
  }
  expect(await page.evaluate(() => document.cookie)).toBe("");
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => /session|token/i.test(key)))).toEqual([]);
});

test("the app can't reach another address: a read, a write and a file from another address all fail", async ({
  page,
  request,
  expectConsoleError,
  expectOutsideRequest,
}) => {
  expectConsoleError(/Failed to load resource|ERR_|Failed to fetch|Not allowed to load local resource/);
  expectOutsideRequest(/^(https?|ftp|ws|file):/);
  const { contact } = await addLinkedDeal(request, "Guarded");
  const before = (await (await request.get("/api/organizations")).json()).length;

  const outcomes = await page.evaluate(
    async ({ contactId, repoFile }) => {
      const attempt = async (url: string, init?: RequestInit) => {
        try {
          return (await fetch(url, init)).status;
        } catch {
          return "blocked";
        }
      };
      const planted = JSON.stringify({ name: "Planted" });
      return {
        read: await attempt("http://localhost:3999/api/contacts"),
        readLoopback: await attempt("http://127.0.0.1:8765/api/contacts"),
        remove: await attempt(`http://localhost:3999/api/contacts/${contactId}`, { method: "DELETE" }),
        add: await attempt("http://localhost:3999/api/organizations", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: planted,
        }),
        outside: await attempt("https://evil.example/"),
        file: await attempt(`file://${repoFile}`),
      };
    },
    { contactId: contact.id, repoFile: path.join(ROOT, "package.json") },
  );

  expect(outcomes).toEqual({
    read: "blocked",
    readLoopback: "blocked",
    remove: "blocked",
    add: "blocked",
    outside: "blocked",
    file: "blocked",
  });
  expect((await request.get(`/api/contacts/${contact.id}`)).status()).toBe(200);
  expect((await (await request.get("/api/organizations")).json()).length).toBe(before);
});

test("a link to a web address or an email opens in the system's browser or mail app, never in the app's window", async ({
  app,
  page,
  expectConsoleError,
}) => {
  expectConsoleError(/Not allowed to load local resource/);
  await keepOpenedLinks(app);
  const here = page.url();

  await page.evaluate(() => {
    for (const href of ["https://example.com/page", "mailto:someone@example.com"]) {
      const link = document.createElement("a");
      link.href = href;
      link.target = "_blank";
      link.id = href.slice(0, 5);
      link.textContent = href;
      document.body.append(link);
    }
  });
  await page.locator("#https").click();
  await page.locator("#mailt").click();
  await expect.poll(() => openedLinks(app)).toEqual(["https://example.com/page", "mailto:someone@example.com"]);

  // The same links without a new window, and an address of no other kind, which goes nowhere.
  await page.evaluate(() => {
    window.location.href = "https://example.com/same-window";
  });
  await expect.poll(() => openedLinks(app)).toContain("https://example.com/same-window");
  await page.evaluate(() => window.open("file:///etc/passwd"));
  await page.waitForTimeout(200);
  expect(await openedLinks(app)).not.toContain("file:///etc/passwd");
  expect(page.url()).toBe(here);
});

// A word from each file, so a reply can be checked for what's in it. A status alone
// wouldn't do: anything unknown gets the app's own page back, with a 200.
const OUTSIDE_FRONTEND = [
  ["package.json", '"workspaces"'],
  ["package-lock.json", "lockfileVersion"],
  ["desktop/main.ts", "registerSchemesAsPrivileged"],
  ["desktop/backend/schema.sql", "CREATE TABLE"],
  ["CLAUDE.md", "Accountable Desktop"],
  ["docs/spec.md", "Spec: Accountable"],
  ["e2e/security.spec.ts", "A word from each file"],
] as const;

// Ways around the app's file rules that have worked on web servers in the past.
const SUFFIXES = ["", "?raw", "?url", "?inline", "?import", "?import&raw", "?raw??", "?.svg?.wasm?init", "#"];

test("files outside the frontend aren't served, however the address is written", async ({ page }) => {
  for (const [file, word] of OUTSIDE_FRONTEND) {
    const paths = [
      `/${file}`,
      `/@fs${path.join(ROOT, file)}`,
      `/@fs${ROOT}/frontend/../${file}`,
      `/..%2f${file}`,
      `/..%2f..%2f..%2f${file}`,
      `/%2e%2e%2f${file}`,
      `/..%5c${file}`,
      `/frontend/dist/..%2f..%2f${file}`,
      `//${file}`,
      `/${file}%00.png`,
    ];
    for (const target of paths) {
      for (const suffix of SUFFIXES) {
        const reply = await read(page, `${target}${suffix}`);
        expect(reply.text.includes(word), `${target}${suffix} gave ${reply.status}`).toBe(false);
      }
    }
  }
});

test("a database file is never served, here or in the real data folder", async ({ app, page }) => {
  const databases = [
    `/@fs${app.database}`,
    `/accountable.db`,
    `/..%2faccountable.db`,
    `/@fs${path.join(ROOT, "data", "accountable.db")}`,
    "/data/accountable.db",
  ];
  for (const target of databases) {
    for (const suffix of SUFFIXES) {
      const reply = await read(page, `${target}${suffix}`);
      expect(reply.text.slice(0, 15), `${target}${suffix}`).not.toBe("SQLite format 3");
    }
  }
});

test("the app's own files are still served", async ({ page }) => {
  const home = await read(page, "/");
  expect(home.status).toBe(200);
  expect(home.type).toContain("text/html");
  const script = /src="([^"]+\.js)"/.exec(home.text)?.[1];
  expect(script).toBeTruthy();
  const bundle = await read(page, script!);
  expect(bundle.status).toBe(200);
  expect(bundle.type).toContain("javascript");
  // The data file the app made is in its own folder, which the app can't serve.
  expect(currentApp().database).toContain("accountable.db");
});
