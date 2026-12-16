import { DatabaseSync } from "node:sqlite";

import type { Page } from "@playwright/test";
import { getDocumentProxy, extractText } from "unpdf";
import { readFileSync } from "node:fs";

import type { Api } from "./api";
import { ROOT, type RunningApp } from "./app";
import { SYSTEM_CLOCK } from "../desktop/backend/start";
import { openDatabase } from "../desktop/backend/database";
import { startAgain } from "../desktop/backend/restart";

export { ROOT };

export const API = "/api";

/** The only person who uses the app, who added every record, the sample data too. */
export const SIGNED_IN = { id: "00000000-0000-4000-8000-000000000001", name: "Joel Grinwis" };

let running: RunningApp | undefined;

/** Set by the fixtures: the app this test is using. */
export function useApp(app: RunningApp | undefined) {
  running = app;
}

export function currentApp(): RunningApp {
  if (!running) throw new Error("No app is running for this test.");
  return running;
}

/** Runs a change on the app's data file through a connection of its own, as the app would between two requests. */
export function onDatabase<T>(change: (database: DatabaseSync) => T): T {
  const database = openDatabase(currentApp().database);
  try {
    return change(database);
  } finally {
    database.close();
  }
}

/** Puts the test database back to the sample data. */
export function resetToSampleData() {
  onDatabase((database) => startAgain(database, "sample", SYSTEM_CLOCK));
}

export function emptyDatabase() {
  onDatabase((database) => startAgain(database, "empty", SYSTEM_CLOCK));
}

export function isoDay(offsetDays = 0) {
  const day = new Date();
  day.setDate(day.getDate() + offsetDays);
  const month = String(day.getMonth() + 1).padStart(2, "0");
  const date = String(day.getDate()).padStart(2, "0");
  return `${day.getFullYear()}-${month}-${date}`;
}

async function post<T>(request: Api, route: string, data: unknown): Promise<T> {
  const reply = await request.post(`${API}${route}`, { data });
  if (!reply.ok()) throw new Error(`POST ${route} failed: ${reply.status()} ${await reply.text()}`);
  return reply.json();
}

export function addOrganization(request: Api, name: string, values: object = {}) {
  return post<{ id: number; name: string }>(request, "/organizations", { name, ...values });
}

export function addContact(request: Api, name: string, organization_id: number, values: object = {}) {
  return post<{ id: number; name: string }>(request, "/contacts", { name, organization_id, ...values });
}

type DealFields = {
  organization_id: number;
  main_contact_id: number;
  stage?: string;
  value?: number;
  close_date?: string;
};

export function addDeal(request: Api, name: string, fields: DealFields) {
  return post<{ id: number; name: string }>(request, "/deals", {
    name,
    value: 10000,
    stage: "new",
    close_date: isoDay(30),
    ...fields,
  });
}

export function addActivity(request: Api, values: object) {
  return post<{ id: number }>(request, "/activities", values);
}

/** A product at $100.00 unless the values say otherwise. active: false archives it once it's added. */
export async function addProduct(request: Api, name: string, values: { active?: boolean } & object = {}) {
  const { active = true, ...fields } = values;
  const product = await post<{ id: number; name: string }>(request, "/products", {
    name,
    unit_price_cents: 10000,
    ...fields,
  });
  if (!active) {
    const reply = await request.patch(`${API}/products/${product.id}`, { data: { active: false } });
    if (!reply.ok()) throw new Error(`Archiving ${name} failed: ${reply.status()} ${await reply.text()}`);
  }
  return product;
}

type BillFields = {
  organization_id: number;
  bill_number?: string;
  bill_date?: string;
  due_date?: string;
  amount_cents?: number;
  tax_cents?: number;
  category?: string;
  notes?: string;
  paid_on?: string;
};

/** A software bill for $100.00, dated today and so due in 30 days, unless the values say otherwise. */
export function addBill(request: Api, values: BillFields) {
  return post<{ id: number; bill_number: string; total_cents: number; paid_on: string | null }>(request, "/bills", {
    bill_number: "INV-0001",
    bill_date: isoDay(),
    amount_cents: 10000,
    category: "software",
    ...values,
  });
}

/** The opening balance the cash flow counts from, in whole cents, as of a yyyy-MM-dd day, or null for both to remove it (B23). */
export async function setOpeningBalance(request: Api, cents: number | null, on: string | null) {
  const reply = await request.patch(`${API}/settings`, {
    data: { opening_balance_cents: cents, opening_balance_on: on },
  });
  if (!reply.ok()) throw new Error(`PATCH /settings failed: ${reply.status()} ${await reply.text()}`);
}

/** An organization, a contact and a deal, for tests that need one of each. */
export async function addLinkedDeal(request: Api, name: string, deal: Partial<DealFields> = {}) {
  const organization = await addOrganization(request, `${name} Ltd`);
  const contact = await addContact(request, `${name} Contact`, organization.id);
  const added = await addDeal(request, name, {
    organization_id: organization.id,
    main_contact_id: contact.id,
    ...deal,
  });
  return { organization, contact, deal: added };
}

/** A deal by its name, such as one from the sample data. */
export async function findDeal(request: Api, name: string) {
  const reply = await request.get(`${API}/deals`);
  const deals: { id: number; name: string; stage: string; organization_id: number | null }[] = await reply.json();
  const found = deals.find((deal) => deal.name === name);
  if (!found) throw new Error(`No deal is called ${name}`);
  return found;
}

/** A product from the price list by its name, such as one from the sample data. */
export async function findProduct(request: Api, name: string) {
  const reply = await request.get(`${API}/products`);
  const products: { id: number; name: string; unit_price_cents: number }[] = await reply.json();
  const found = products.find((product) => product.name === name);
  if (!found) throw new Error(`No product is called ${name}`);
  return found;
}

export type QuoteLineFields = { product_id: number; quantity: number; unit_price_cents: number };

/** A new draft on the deal, with these lines, for tests that need a quote in a given state. */
export function addQuote(request: Api, deal_id: number, lines: QuoteLineFields[]) {
  return post<{ id: number; number: string }>(request, "/quotes", { deal_id, lines });
}

export function sendQuote(request: Api, id: number) {
  return post<{ id: number; number: string }>(request, `/quotes/${id}/send`, {});
}

/** A downloaded PDF's text, page by page with a form feed between, as the PDF tests read it. */
export async function pdfText(file: string) {
  const document = await getDocumentProxy(new Uint8Array(readFileSync(file)));
  const { text } = await extractText(document, { mergePages: false });
  return text.join("\f");
}

export async function chooseInPicker(page: Page, label: string, name: string) {
  // Exact, or "Organization" would also find the top bar's search box.
  await page.getByRole("combobox", { name: label, exact: true }).click();
  await page
    .getByRole("dialog")
    .last()
    .getByPlaceholder(/^Search /)
    .fill(name);
  await page.getByRole("option", { name }).first().click();
}

export function column(page: Page, stage: string) {
  return page.getByTestId(`column-${stage}`);
}

export function card(page: Page, name: string) {
  return page.locator(`[data-deal="${name}"]`);
}

export async function cardOrder(page: Page, stage: string) {
  return column(page, stage)
    .locator("[data-deal]")
    .evaluateAll((cards) => cards.map((item) => item.getAttribute("data-deal")));
}

type Spot = { x: number; y: number };

/** Drags with several small moves, because dnd-kit needs to see the pointer travel. */
export async function dragTo(page: Page, name: string, spot: Spot) {
  const box = (await card(page, name).boundingBox())!;
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 8, start.y + 8, { steps: 3 });
  await page.mouse.move(spot.x, spot.y, { steps: 12 });
  await page.mouse.move(spot.x, spot.y + 1);
  await page.mouse.up();
}

/** Drops just above the named card. */
export async function dropAbove(page: Page, name: string, target: string) {
  const box = (await card(page, target).boundingBox())!;
  await dragTo(page, name, { x: box.x + box.width / 2, y: box.y + 4 });
}

/** Drops at the end of a column, scrolling it there first if it's long. */
export async function dropAtEnd(page: Page, name: string, stage: string) {
  await page.getByTestId(`cards-${stage}`).evaluate((list) => {
    list.scrollTop = list.scrollHeight;
  });
  const box = (await column(page, stage).boundingBox())!;
  await dragTo(page, name, { x: box.x + box.width / 2, y: box.y + box.height - 20 });
}

/**
 * Moves a card, by dragging or with the keys, then waits until the server has saved
 * that move. The board shows a move before it's saved, and waiting for the network
 * to go quiet returns at once on a page that has already loaded. Moves are saved one
 * at a time, in order, so this also means every earlier move is saved.
 */
export async function savedMove(page: Page, name: string, move: () => Promise<void>) {
  const id = await card(page, name).getAttribute("data-deal-id");
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" && new URL(response.url()).pathname === `/api/deals/${id}/move`,
  );
  await move();
  const reply = await saved;
  if (!reply.ok()) throw new Error(`Moving ${name} failed: ${reply.status()} ${await reply.text()}`);
}

/** Presses keys at a person's pace, so the board has drawn each step before the next. */
export async function pressKeys(page: Page, ...keys: string[]) {
  for (const key of keys) {
    await page.keyboard.press(key);
    await page.waitForTimeout(80);
  }
}

/** Picks up a card and holds it over a spot, leaving the mouse button down. */
export async function holdOver(page: Page, name: string, spot: Spot) {
  const box = (await card(page, name).boundingBox())!;
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 8, start.y + 8, { steps: 3 });
  await page.mouse.move(spot.x, spot.y, { steps: 12 });
  await page.mouse.move(spot.x, spot.y + 1);
}

type DraftLine = { product_id: number; quantity?: number; unit_price_cents?: number; description?: string | null };
type Invoice = { id: number; number: string | null; total_cents: number; owed_cents: number };

/** A draft on a won deal, with its Bill to filled in from the deal (V4, V5). */
export function startInvoice(request: Api, dealId: number) {
  return post<Invoice>(request, "/invoices", { deal_id: dealId });
}

export async function saveDraft(request: Api, invoiceId: number, body: { lines: DraftLine[] }) {
  const reply = await request.patch(`${API}/invoices/${invoiceId}`, { data: body });
  if (!reply.ok()) throw new Error(`Saving draft ${invoiceId} failed: ${reply.status()} ${await reply.text()}`);
  return (await reply.json()) as Invoice;
}

/** Issues a draft, saving these lines first if any are given. It's issued today, so it's never overdue. */
export function issueInvoice(request: Api, invoiceId: number, body: { lines?: DraftLine[] } = {}) {
  return post<Invoice>(request, `/invoices/${invoiceId}/issue`, body);
}

/** A won deal with an issued invoice of one line, for tests that need one. */
export async function addIssuedInvoice(request: Api, name: string, unitPriceCents = 100000) {
  const linked = await addLinkedDeal(request, name, { stage: "won", close_date: isoDay() });
  const product = await addProduct(request, `${name} product`, { unit_price_cents: unitPriceCents });
  const draft = await startInvoice(request, linked.deal.id);
  const invoice = await issueInvoice(request, draft.id, { lines: [{ product_id: product.id }] });
  return { ...linked, product, invoice };
}
