import type { Page } from "@playwright/test";

import { type Api } from "./api";
import { answerDialogsWith, chooseFromMenu, shownDialogs } from "./desktop";
import { expect, restartApp, test } from "./fixtures";
import {
  SIGNED_IN,
  addLinkedDeal,
  addOrganization,
  isoDay,
  startInvoice,
  card,
  cardOrder,
  chooseInPicker,
  dropAbove,
  emptyDatabase,
  savedMove,
} from "./helpers";

// The app's data is a SQLite file of its own. These tests restart the app, and start again from the sample
// data or empty from its menu, which warns first.

const SCREENS = [
  "/",
  "/organizations",
  "/contacts",
  "/deals",
  "/pipeline",
  "/products",
  "/quotes",
  "/invoices",
  "/bills",
];

async function goto(page: Page, path: string) {
  await page.goto(path);
}

const START_AGAIN = "Start again from sample data…";
const START_EMPTY = "Start empty…";

/** Every account's balance in the copy's books, in cents. */
async function booksOf(copyApi: Api) {
  const { accounts } = (await (await copyApi.get("/api/books/balances")).json()) as {
    accounts: { key: string; type: string; balance_cents: string }[];
  };
  return accounts.map((account) => ({ ...account, cents: BigInt(account.balance_cents) }));
}

function expectBalanced(accounts: { type: string; cents: bigint }[]) {
  const sum = (types: string[]) =>
    accounts.filter(({ type }) => types.includes(type)).reduce((total, { cents }) => total + cents, 0n);
  expect(sum(["asset", "expense"])).toBe(sum(["liability", "equity", "revenue"]));
}

test("changes survive a restart, including a card's place on the board", async ({ app, page, request }) => {
  await page.goto("/pipeline");
  await expect(page.locator("[data-deal]").first()).toBeVisible();
  const order = await cardOrder(page, "negotiation");
  const [first, second, third] = order as string[];

  // Saved before the restart, which would otherwise cut off the request.
  await savedMove(page, third, () => dropAbove(page, third, first));
  await expect
    .poll(() => cardOrder(page, "negotiation"))
    .toEqual([third, first, second, ...(order.slice(3) as string[])]);

  expect((await request.post("/api/organizations", { data: { name: "Survives Restart Ltd" } })).ok()).toBe(true);

  const again = await restartApp(app);

  await again.page.goto("/pipeline");
  await expect(card(again.page, third)).toBeVisible();
  expect((await cardOrder(again.page, "negotiation")).slice(0, 3)).toEqual([third, first, second]);

  await again.page.goto("/organizations?q=survives");
  await expect(again.page.locator("tbody tr")).toHaveCount(1);
  // Still the one person, who is signed in without being asked.
  await expect(again.page.getByRole("button", { name: `Menu for ${SIGNED_IN.name}` })).toBeVisible();
});

test("without a yes, nothing is wiped: the warning names what would go, and Cancel changes nothing", async ({
  app,
  page,
  request,
}) => {
  const before = (await (await request.get("/api/deals")).json()).length;
  expect(before).toBeGreaterThan(0);
  await page.goto("/deals");
  await answerDialogsWith(app, "Cancel");

  await chooseFromMenu(app, "File", START_EMPTY);
  await expect.poll(async () => (await shownDialogs(app)).length).toBe(1);
  const [warning] = await shownDialogs(app);
  expect(warning!.message).toBe("Start empty?");
  expect(warning!.detail).toContain("Every record is removed");
  expect(warning!.buttons).toEqual(["Start empty", "Cancel"]);

  await chooseFromMenu(app, "File", START_AGAIN);
  await expect.poll(async () => (await shownDialogs(app)).length).toBe(2);
  expect((await shownDialogs(app))[1]!.message).toBe("Start again from the sample data?");

  expect((await (await request.get("/api/deals")).json()).length).toBe(before);
  await page.reload();
  await expect(page.locator("tbody tr").first()).toBeVisible();
});

test("Start again from the sample data, in the menu, brings back the sample data and keeps the one user, and a refresh shows it", async ({
  app,
  page,
  request,
}) => {
  await addOrganization(request, "Survives Restart Ltd");
  await goto(page, "/organizations?q=survives");
  await expect(page.locator("tbody tr")).toHaveCount(1);

  await answerDialogsWith(app, "Start again from the sample data");
  await chooseFromMenu(app, "File", START_AGAIN);
  await expect
    .poll(
      async () =>
        (await request.get("/api/organizations").then((reply) => reply.json())).filter((each: { name: string }) =>
          each.name.startsWith("Survives"),
        ).length,
    )
    .toBe(0);

  // The app reloads its window itself once the data is changed, and the page shows it.
  await expect(page.getByText("No organizations match.")).toBeVisible();

  await goto(page, "/organizations");
  await expect(page.locator("tbody tr")).toHaveCount(30);

  await goto(page, "/products");
  await expect(page.locator("tbody tr")).toHaveCount(10);
  await expect(page.getByRole("checkbox", { name: "Show archived (2)" })).not.toBeChecked();

  // The sample quotes and invoices, with payments against them, filling invoices' side of the Money section (M3).
  await goto(page, "/quotes");
  await expect(page.locator("tbody tr").first()).toBeVisible();
  await goto(page, "/invoices");
  await expect(page.locator("tbody tr").first()).toBeVisible();
  await goto(page, "/");
  const owed = page.getByRole("region", { name: "Owed to us" });
  await expect(owed.getByRole("link", { name: /^Overdue/ })).toContainText(/\$[1-9][\d,]*\.\d\d/);
  await expect(page.getByRole("region", { name: "Payments received" }).getByRole("img")).toBeVisible();

  // The sample bills: unpaid ones, overdue ones among them, and every part of the Money section full (M3).
  await goto(page, "/bills");
  await expect(page.getByRole("button", { name: /^All/ })).toHaveAccessibleName("All (85)");
  await expect(page.getByRole("button", { name: /^Overdue/ })).toHaveAccessibleName(/^Overdue \([3-9]\)$/);
  await expect(page.locator("tbody tr").first().getByText("Overdue")).toBeVisible();
  await goto(page, "/");
  const money = page.getByRole("region", { name: "Money" });
  await expect(money.getByRole("link", { name: /^What we owe/ })).toContainText(/\$[1-9][\d,]*\.\d\d/);
  await expect(
    money.getByRole("region", { name: "What we owe" }).getByRole("link", { name: /^Overdue/ }),
  ).toContainText(/\$[1-9][\d,]*\.\d\d/);
  await expect(money.getByRole("img", { name: /bills due from today/ })).toBeVisible();
  await expect(money.getByRole("img", { name: /^Spending by category/ })).toBeVisible();
  const months = money.getByRole("table", { name: "Spending by category for the last 12 months" }).locator("tbody tr");
  await expect(months).toHaveCount(12);
  for (const month of await months.all()) await expect(month.locator("td").last()).not.toHaveText("$0.00");

  // The books are posted with the records, and balance (J10).
  const accounts = await booksOf(request);
  expectBalanced(accounts);
  expect(accounts.find(({ key }) => key === "receivable")!.cents).toBeGreaterThan(0n);
  expect(accounts.find(({ key }) => key === "payable")!.cents).toBeGreaterThan(0n);

  expect((await (await request.get("/api/me")).json()).name).toBe(SIGNED_IN.name);
});

test("Start empty, in the menu, keeps the one user and leaves every screen working and inviting the first record", async ({
  app,
  page,
  request,
}) => {
  await goto(page, "/deals");
  await expect(page.locator("tbody tr").first()).toBeVisible();

  await answerDialogsWith(app, "Start empty");
  await chooseFromMenu(app, "File", START_EMPTY);
  await expect.poll(async () => (await request.get("/api/deals").then((reply) => reply.json())).length).toBe(0);

  await expect(page.getByText("No deals yet. Add the first one.")).toBeVisible();

  await goto(page, "/organizations");
  await expect(page.getByText("No organizations yet. Add the first one.")).toBeVisible();
  await goto(page, "/contacts");
  await expect(page.getByText("No contacts yet. Add the first one.")).toBeVisible();
  await goto(page, "/products");
  await expect(page.getByText("No products yet. Add the first one.")).toBeVisible();
  await goto(page, "/quotes");
  await expect(page.getByText("No quotes yet. Add the first one from an open deal.")).toBeVisible();
  await goto(page, "/invoices");
  await expect(page.getByText("No invoices yet. Start one from a won deal.")).toBeVisible();
  await goto(page, "/bills");
  await expect(page.getByText("No bills yet. Add the first one.")).toBeVisible();
  await goto(page, "/");
  await expect(page.getByText("No follow-ups due.")).toBeVisible();
  const money = page.getByRole("region", { name: "Money" });
  await expect(money.getByText("Nothing owed.")).toBeVisible();
  await expect(money.getByText("No payments in the last 12 months.")).toBeVisible();
  await expect(money.getByRole("link", { name: /^What we owe/ })).toHaveText("What we owe$0.000 unpaid bills");
  await expect(money.getByText("No bills due in the next 30 days.")).toBeVisible();
  await expect(money.getByText("Spending will show here once you've added bills.")).toBeVisible();
  await goto(page, "/pipeline");
  await expect(page.getByText("No deals yet. Add the first one.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add deal to New" })).toBeVisible();
  await goto(page, "/accounting/profit-and-loss");
  await expect(page.getByText("The chart will show here once you've issued an invoice or added a bill.")).toBeVisible();
  const statement = page.getByRole("region", { name: "Statement" });
  await expect(statement.getByRole("button", { name: /^Revenue, \$0\.00/ })).toBeVisible();
  await expect(statement.getByRole("button", { name: /^Profit margin, –/ })).toBeVisible();
  for (const path of SCREENS) {
    await goto(page, path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  }

  // Only the opening balance's entry is left, so Cash is the settings' opening balance and the books balance (J10).
  const accounts = await booksOf(request);
  expectBalanced(accounts);
  const settings = (await (await request.get("/api/settings")).json()) as { opening_balance_cents: number };
  expect(accounts.find(({ key }) => key === "cash")!.cents).toBe(BigInt(settings.opening_balance_cents));
  const entries = (await (await request.get("/api/books/entries")).json()) as { total: number };
  expect(entries.total).toBe(1);

  expect((await (await request.get("/api/me")).json()).name).toBe(SIGNED_IN.name);
});

test("an emptied database stays empty after a restart", async ({ app }) => {
  emptyDatabase();
  const again = await restartApp(app);
  await again.page.goto("/deals");
  await expect(again.page.getByText("No deals yet. Add the first one.")).toBeVisible();
});

test("from an empty database, the first organization, contact, deal, product, bill, quote and invoice can be added", async ({
  page,
}) => {
  emptyDatabase();
  await page.goto("/organizations");
  await page.getByRole("button", { name: "Add organization" }).first().click();
  await page.getByRole("dialog").getByLabel("Name").fill("First Co");
  await page.getByRole("dialog").getByRole("button", { name: "Save organization" }).click();
  await expect(page.getByRole("link", { name: "First Co" })).toBeVisible();

  await goto(page, "/contacts");
  await page.getByRole("button", { name: "Add contact" }).first().click();
  await page.getByRole("dialog").getByLabel("Name", { exact: true }).fill("First Person");
  await chooseInPicker(page, "Organization", "First Co");
  await page.getByRole("dialog").getByRole("button", { name: "Save contact" }).click();
  await expect(page.getByRole("link", { name: "First Person" })).toBeVisible();

  await goto(page, "/deals");
  await page.getByRole("button", { name: "Add deal" }).first().click();
  await page.getByRole("dialog").getByLabel("Name", { exact: true }).fill("First deal");
  await chooseInPicker(page, "Organization", "First Co");
  await chooseInPicker(page, "Main contact", "First Person");
  await page.getByRole("dialog").getByLabel("Value").fill("5000");
  await page.getByRole("dialog").getByLabel("Close date").fill("2031-01-01");
  await page.getByRole("dialog").getByRole("button", { name: "Save deal" }).click();
  await expect(page.getByRole("link", { name: "First deal" })).toBeVisible();

  await goto(page, "/");
  await expect(page.getByTestId("band-new")).toContainText("$5,000");

  await goto(page, "/products");
  await page.getByRole("button", { name: "Add product" }).first().click();
  await page.getByRole("dialog").getByLabel("Name").fill("First product");
  await page.getByRole("dialog").getByLabel("Unit price").fill("49.50");
  await page.getByRole("dialog").getByRole("button", { name: "Save product" }).click();
  await expect(page.getByRole("row", { name: /^First product/ })).toContainText("$49.50");

  await goto(page, "/bills");
  await page.getByRole("button", { name: "Add bill" }).first().click();
  await chooseInPicker(page, "Supplier", "First Co");
  await page.getByRole("dialog").getByLabel("Bill number").fill("FIRST-1");
  await page.getByRole("dialog").getByLabel("Category").selectOption("Office");
  await page.getByRole("dialog").getByLabel("Amount").fill("120");
  await page.getByRole("dialog").getByRole("button", { name: "Save bill" }).click();
  await expect(page.getByRole("row", { name: /^First Co/ })).toContainText("$120.00");

  await goto(page, "/deals");
  await page.getByRole("link", { name: "First deal" }).click();
  await page.getByRole("region", { name: "Quotes" }).getByRole("link", { name: "New quote" }).click();
  await addFirstProduct(page, "Add product");
  await page.getByRole("button", { name: "Save quote" }).first().click();
  await expect(page.getByText("Quote saved.")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "QT-0001" })).toBeVisible();

  // An invoice needs a won deal (V4).
  await page.getByRole("link", { name: "First deal" }).first().click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("dialog").getByLabel("Stage").selectOption("won");
  await page.getByRole("dialog").getByRole("button", { name: "Save deal" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("region", { name: "Invoices" }).getByRole("button", { name: "New invoice" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Draft invoice" })).toBeVisible();
  await addFirstProduct(page, "Add line");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft saved.")).toBeVisible();
});

/** The first product as a line on a quote's or an invoice's draft, from the button that adds one. */
async function addFirstProduct(page: Page, button: string) {
  await page.getByRole("button", { name: button }).click();
  await page.getByPlaceholder("Search products").fill("First product");
  await page.getByRole("option", { name: /^First product/ }).click();
}

test("a page with changes not saved asks before it is left, and Stay keeps it", async ({ app, page, request }) => {
  await app.electron.evaluate(({ dialog }) => {
    const asked: { message: string; buttons: string[] }[] = [];
    (globalThis as unknown as { __asked: typeof asked }).__asked = asked;
    dialog.showMessageBoxSync = ((...given: unknown[]) => {
      asked.push(given.find((each) => typeof each === "object" && each !== null && "message" in each) as never);
      return 1;
    }) as typeof dialog.showMessageBoxSync;
  });
  const { deal } = await addLinkedDeal(request, "Unsaved", { stage: "won", close_date: isoDay() });
  const draft = await startInvoice(request, deal.id);
  await page.goto(`/invoices/${draft.id}`);
  await page.getByRole("textbox", { name: "Bill to" }).fill("Not saved yet");

  void page.reload().catch(() => undefined);
  await expect
    .poll(() => app.electron.evaluate(() => (globalThis as unknown as { __asked: unknown[] }).__asked.length))
    .toBe(1);
  const [question] = await app.electron.evaluate(
    () => (globalThis as unknown as { __asked: { message: string; buttons: string[] }[] }).__asked,
  );
  expect(question).toMatchObject({ message: "Leave this page?", buttons: ["Leave", "Stay"] });
  await expect(page.getByRole("textbox", { name: "Bill to" })).toHaveValue("Not saved yet");

  // Left as it is, the page would stay open when the test ends.
  await app.electron.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = (() => 0) as typeof dialog.showMessageBoxSync;
  });
});
