import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, launchApp, restartApp, test } from "./fixtures";
import { addLinkedDeal, addOrganization, onDatabase, resetToSampleData } from "./helpers";

// A start allows for the app opening its window on a busy machine, and a test that starts one itself needs that and time for its own work.
const ONE_START_MS = 120_000;
test.describe.configure({ timeout: ONE_START_MS });

test("the top bar links to the nine sections and the app opens on the dashboard", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();

  const sections = page.getByRole("navigation", { name: "Sections" });
  await expect(sections.getByRole("link")).toHaveCount(9);
  for (const name of [
    "Organizations",
    "Contacts",
    "Deals",
    "Pipeline",
    "Products",
    "Quotes",
    "Invoices",
    "Bills",
    "Dashboard",
  ]) {
    await sections.getByRole("link", { name }).click();
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    await expect(sections.getByRole("link", { name })).toHaveAttribute("aria-current", "page");
  }
});

test("refresh, back and forward work on sections and records", async ({ page }) => {
  resetToSampleData();
  await page.goto("/");
  const sections = page.getByRole("navigation", { name: "Sections" });

  await sections.getByRole("link", { name: "Deals" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Deals" })).toBeVisible();
  await page.locator("tbody tr").first().getByRole("link").click();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  const record = page.url();
  const name = await page.getByRole("heading", { level: 1 }).innerText();

  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();

  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Deals" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();

  await page.goForward();
  await expect(page.getByRole("heading", { level: 1, name: "Deals" })).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(record);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
});

test("opening a deleted record says so, with a link back", async ({ page, request, expectConsoleError }) => {
  expectConsoleError(/404 \(Not Found\).*\/api\/(deals|contacts|organizations)\/\d+/);
  const { deal, contact, organization } = await addLinkedDeal(request, "Vanished");
  await request.delete(`/api/deals/${deal.id}`);
  await request.delete(`/api/contacts/${contact.id}`);
  await request.delete(`/api/organizations/${organization.id}`);

  for (const [path, word, section] of [
    [`/deals/${deal.id}`, "deal", "Deals"],
    [`/contacts/${contact.id}`, "contact", "Contacts"],
    [`/organizations/${organization.id}`, "organization", "Organizations"],
  ]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1, name: `This ${word} no longer exists` })).toBeVisible();
    await page.getByRole("link", { name: `Back to ${section}` }).click();
    await expect(page.getByRole("heading", { level: 1, name: section })).toBeVisible();
  }
});

test.describe("a copy of the app of its own", () => {
  test("it opens on the dashboard with no sign-in, and has the sample data on every section", async () => {
    const copy = await launchApp();
    try {
      const { page } = copy;
      await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Sign in" })).toHaveCount(0);
      await expect(page.getByRole("navigation", { name: "Sections" })).toBeVisible();
      await expect(page.getByTestId("follow-up").first()).toBeVisible();
      await expect(page.getByTestId("recent-entry").first()).toBeVisible();

      for (const section of ["organizations", "contacts", "deals"]) {
        await page.goto(`/${section}`);
        await expect(page.locator("tbody tr").first()).toBeVisible();
      }
      await page.goto("/pipeline");
      await expect(page.locator("[data-deal]").first()).toBeVisible();
    } finally {
      await copy.close();
      copy.remove();
    }
  });

  test("its data is a SQLite file in the folder for app data, and a new folder starts with the sample data", async ({
    app,
  }) => {
    expect(app.database).toBe(path.join(app.folder, "accountable.db"));
    expect(readFileSync(app.database).subarray(0, 15).toString()).toBe("SQLite format 3");
    const folder = await app.electron.evaluate(({ app: electronApp }) => electronApp.getPath("userData"));
    expect(folder).toBe(app.folder);
    const tables = onDatabase((database) => database.prepare("SELECT COUNT(*) AS rows FROM deals").get());
    expect(Number((tables as { rows: number }).rows)).toBeGreaterThan(0);
  });

  test("after a restart with every network route pointed at a dead port, the app still opens with its data and nothing loads from outside", async ({
    app,
    request,
  }) => {
    // Two starts.
    test.setTimeout(ONE_START_MS + 60_000);
    await addOrganization(request, "Kept offline");

    const deadPort = "http://127.0.0.1:9";
    for (const name of ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"]) {
      process.env[name] = deadPort;
    }
    process.env.NO_PROXY = "";
    process.env.no_proxy = "";
    try {
      const again = await restartApp(app);
      await expect(again.page.getByTestId("follow-up").first()).toBeVisible();
      // Every request is checked by the base test. These confirm the fonts came too.
      const loaded = await again.page.evaluate(async () => {
        await document.fonts.ready;
        return [...document.fonts]
          .filter((font) => font.status === "loaded")
          .map((font) => font.family.replaceAll('"', ""));
      });
      expect(loaded).toContain("Instrument Sans Variable");
      expect(loaded).toContain("Instrument Serif");
      expect(loaded).toContain("JetBrains Mono Variable");

      await again.page.goto("/organizations?q=kept offline");
      await expect(again.page.locator("tbody tr")).toHaveCount(1);
    } finally {
      for (const name of ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"]) {
        delete process.env[name];
      }
      delete process.env.NO_PROXY;
      delete process.env.no_proxy;
    }
  });

  test("closing the window ends the app, apart from on a Mac, where it stays in the dock", async () => {
    const copy = await launchApp();
    try {
      const ended = new Promise<number | null>((resolve) => copy.electron.process().once("exit", resolve));
      await copy.electron.evaluate(({ BrowserWindow }) => {
        for (const window of BrowserWindow.getAllWindows()) window.close();
      });
      if (process.platform === "darwin") {
        expect(await copy.electron.evaluate(({ app }) => app.isReady())).toBe(true);
      } else {
        expect(await ended).toBe(0);
      }
    } finally {
      await copy.close();
      copy.remove();
    }
  });

  test("an API that doesn't answer shows the connection message, not a blank screen", async ({
    page,
    expectConsoleError,
  }) => {
    expectConsoleError(/ERR_CONNECTION_REFUSED|ERR_UNEXPECTED|Failed to load resource|Failed to fetch/);
    await page.goto("/");
    await expect(page.getByTestId("follow-up").first()).toBeVisible();

    await page.route("**/api/**", (route) => route.abort("connectionrefused"));

    await page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name: "Organizations" }).click();
    await expect(page.getByRole("alert")).toHaveText("Can't reach Accountable. Check that it's still running.");
    await expect(page.getByRole("heading", { level: 1, name: "Organizations" })).toBeVisible();
  });
});
