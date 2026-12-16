import type { Page } from "@playwright/test";

import { expect, test } from "./fixtures";
import { SIGNED_IN, addLinkedDeal, addOrganization } from "./helpers";

// The desktop app has no sign-in: it opens on the record's own page as the one person who uses it.

function pageHeading(page: Page) {
  return page.getByRole("heading", { level: 1 });
}

function topBar(page: Page) {
  return page.getByRole("navigation", { name: "Sections" });
}

function menuButton(page: Page) {
  return page.getByRole("button", { name: /^Menu for / });
}

async function expectNoSignIn(page: Page) {
  await expect(page.getByRole("heading", { name: "Sign in" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Sign (in|out)/ })).toHaveCount(0);
  await expect(topBar(page)).toBeVisible();
}

for (const [where, address, opens] of [
  ["the Dashboard", "/", "Dashboard"],
  ["an unknown address", "/no/such/page", "This page no longer exists"],
]) {
  test(`${where} opens straight away, with no sign-in screen`, async ({ page }) => {
    await page.goto(address);

    await expect(pageHeading(page)).toHaveText(opens);
    await expectNoSignIn(page);
    expect(new URL(page.url()).pathname).toBe(address);
  });
}

test("a deal's address opens the deal straight away", async ({ page, request }) => {
  const { deal } = await addLinkedDeal(request, "Linked from an email");
  await page.goto(`/deals/${deal.id}`);

  await expect(pageHeading(page)).toHaveText("Linked from an email");
  await expectNoSignIn(page);
  expect(new URL(page.url()).pathname).toBe(`/deals/${deal.id}`);
});

test("the app is signed in as its one user, and names no one else", async ({ page, request }) => {
  const me = await (await request.get("/api/me")).json();
  expect(me).toMatchObject({ name: SIGNED_IN.name, id: SIGNED_IN.id });

  await page.goto("/");
  await expect(menuButton(page)).toHaveAccessibleName(`Menu for ${SIGNED_IN.name}`);
  await menuButton(page).click();
  await expect(page.getByRole("menuitem", { name: /Sign (in|out)/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
});

test("every record, the sample data too, is added by the one user", async ({ request }) => {
  const added = new Set<string>();
  for (const route of ["organizations", "contacts", "deals", "products"]) {
    const records = (await (await request.get(`/api/${route}`)).json()) as { id: number }[];
    expect(records.length).toBeGreaterThan(0);
    for (const { id } of records.slice(0, 5)) {
      const record = (await (await request.get(`/api/${route}/${id}`)).json()) as {
        created_by: { name: string } | null;
      };
      added.add(record.created_by?.name ?? "nobody");
    }
  }
  expect([...added]).toEqual([SIGNED_IN.name]);
});

test("a reload stays on the page, with no sign-in", async ({ page, request }) => {
  await addOrganization(request, "Kept across a reload");
  await page.goto("/organizations");
  await expect(pageHeading(page)).toHaveText("Organizations");
  await expect(page.getByText("Kept across a reload")).toBeVisible();

  await page.reload();
  await expect(pageHeading(page)).toHaveText("Organizations");
  await expect(page.getByText("Kept across a reload")).toBeVisible();
  await expectNoSignIn(page);
});
