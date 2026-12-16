import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { createApp } from "../desktop/backend/app";
import { openDatabase } from "../desktop/backend/database";
import { startAgain } from "../desktop/backend/restart";
import { SYSTEM_CLOCK } from "../desktop/backend/start";

// The Q1 limits: 1,000 contacts, 500 deals, 5,000 activities, 500 products, 1,000 quotes with 5,000
// lines between them, the last a draft with 100 lines for the speed tests, 1,000 invoices with
// 3,000 lines and 1,500 payments, and 1,000 bills, with an opening balance from before the oldest
// payment. Everything goes in through the backend's own routes, so the books are posted by the code
// every save uses.

const ORGANIZATIONS = 120;
const CONTACTS = 1000;
const DEALS = 500;
const ACTIVITIES = 5000;
const PRODUCTS = 500;
const QUOTES = 1000;
const LINES = 5000;
const LONGEST_QUOTE = 100;
const INVOICES = 1000;
const LINES_EACH = 3;
const PAYING = 600;
const BILLS = 1000;
const CATEGORIES = ["software", "contractors", "travel", "office", "marketing", "other"];

// Won and Lost get long columns, the worst case for dragging.
const STAGE_SHARE = [
  ...Array<string>(60).fill("new"),
  ...Array<string>(60).fill("qualified"),
  ...Array<string>(50).fill("proposal"),
  ...Array<string>(30).fill("negotiation"),
  ...Array<string>(240).fill("won"),
  ...Array<string>(60).fill("lost"),
];

type Body = Record<string, unknown>;

function dayFrom(today: string, offset: number) {
  const day = new Date(`${today}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + offset);
  return day.toISOString().slice(0, 10);
}

function pad(number: number, width: number) {
  return String(number).padStart(width, "0");
}

type Driver = {
  today: string;
  call: <T = Body>(method: string, url: string, body?: unknown) => Promise<T>;
  /** Like call, but answers whatever the backend says, for a change a closed deal refuses. */
  tryCall: (method: string, url: string, body?: unknown) => Promise<number>;
};

const idOf = (record: Body) => record.id as number;

async function addPeople(driver: Driver) {
  const organizations: number[] = [];
  for (let number = 0; number < ORGANIZATIONS; number += 1) {
    const added = await driver.call("POST", "/api/organizations", {
      name: `Organization ${pad(number, 3)} and Partners Holdings`,
      website: `https://org${number}.example`,
      industry: `Industry ${number % 12}`,
    });
    organizations.push(idOf(added));
  }
  const contacts: number[] = [];
  for (let number = 0; number < CONTACTS; number += 1) {
    const added = await driver.call("POST", "/api/contacts", {
      name: `Contact ${pad(number, 4)}`,
      email: `contact${number}@limits.example`,
      phone: `555-${pad(number, 4)}`,
      job_title: `Job title ${number % 20}`,
      organization_id: organizations[number % ORGANIZATIONS],
      status: ["lead", "qualified", "customer"][number % 3],
    });
    contacts.push(idOf(added));
  }
  return { organizations, contacts };
}

type Deal = { id: number; stage: string };

async function addDeals(driver: Driver, organizations: number[], contacts: number[]) {
  const deals: Deal[] = [];
  for (let number = 0; number < DEALS; number += 1) {
    const stage = STAGE_SHARE[number]!;
    const closed = stage === "won" || stage === "lost";
    const added = await driver.call("POST", "/api/deals", {
      name: `Deal ${pad(number, 3)} for a long stretch of work`,
      organization_id: organizations[number % ORGANIZATIONS],
      main_contact_id: contacts[number % CONTACTS],
      stage,
      value: 5000 + ((number * 137) % 90000),
      close_date: closed ? dayFrom(driver.today, -(number % 330)) : dayFrom(driver.today, (number % 90) - 10),
    });
    deals.push({ id: idOf(added), stage });
  }
  return deals;
}

async function addActivities(driver: Driver, deals: Deal[], contacts: number[]) {
  for (let number = 0; number < ACTIVITIES; number += 1) {
    const onDeal = number % 2 === 0;
    await driver.call("POST", "/api/activities", {
      type: ["note", "call", "email"][number % 3],
      deal_id: onDeal ? deals[number % DEALS]!.id : null,
      contact_id: onDeal ? null : contacts[number % CONTACTS],
      description: `Activity number ${number}`,
      follow_up_date: number % 25 === 0 ? dayFrom(driver.today, (number % 40) - 20) : null,
    });
  }
}

/** The ids of the products that can go on a quote or an invoice: every tenth is archived. */
async function addProducts(driver: Driver) {
  const products: number[] = [];
  for (let number = 0; number < PRODUCTS; number += 1) {
    const added = await driver.call("POST", "/api/products", {
      name: `Product ${pad(number, 3)} for a long stretch of work`,
      description: `Description of product ${number}, long enough to be cut short in the table`,
      unit_price_cents: 4950 + ((number * 13757) % 9_000_000),
    });
    if (number % 10 === 0) await driver.call("PATCH", `/api/products/${idOf(added)}`, { active: false });
    else products.push(idOf(added));
  }
  return products;
}

async function addQuotes(driver: Driver, deals: Deal[], products: number[]) {
  // The other quotes share the lines the longest leaves, four or five each.
  const each = Math.floor((LINES - LONGEST_QUOTE) / (QUOTES - 1));
  const extra = (LINES - LONGEST_QUOTE) % (QUOTES - 1);
  // A closed deal takes no new quote.
  const open = deals.filter((deal) => deal.stage !== "won" && deal.stage !== "lost");
  for (let number = 0; number < QUOTES; number += 1) {
    const last = number === QUOTES - 1;
    const count = last ? LONGEST_QUOTE : each + (number < extra ? 1 : 0);
    const lines = Array.from({ length: count }, (_, line) => ({
      product_id: products[(number + line) % products.length],
      quantity: line + 1,
      unit_price_cents: 4950,
    }));
    const quote = await driver.call("POST", "/api/quotes", {
      deal_id: open[number % open.length]!.id,
      lines,
    });
    const status = ["draft", "sent", "declined"][number % 3];
    if (last || status === "draft") continue;
    // A closed deal can't take a quote's decision, and its quote stays a draft.
    const sent = await driver.tryCall("POST", `/api/quotes/${idOf(quote)}/send`, {});
    if (sent < 300 && status === "declined") await driver.tryCall("POST", `/api/quotes/${idOf(quote)}/decline`, {});
  }
}

type Issued = { id: number; total: number; number: number };

async function addInvoices(driver: Driver, deals: Deal[], products: number[]) {
  const won = deals.filter((deal) => deal.stage === "won");
  const issued: Issued[] = [];
  for (let number = 0; number < INVOICES; number += 1) {
    const draft = await driver.call("POST", "/api/invoices", { deal_id: won[number % won.length]!.id });
    if (number % 10 === 0) continue;
    const lines = Array.from({ length: LINES_EACH }, (_, line) => ({
      product_id: products[(number + line) % products.length],
      quantity: 1 + ((number + line) % 5),
      unit_price_cents: 4950 + ((number * 37 + line * 1301) % 900_000),
    }));
    const done = await driver.call("POST", `/api/invoices/${idOf(draft)}/issue`, { lines });
    if (number % 10 === 1) await driver.call("POST", `/api/invoices/${idOf(draft)}/void`, {});
    else issued.push({ id: idOf(draft), total: done.total_cents as number, number });
  }
  return issued;
}

/** Three payments on each of the first 300 invoices that are paid, and two on the next 300: some in full, some part. */
async function addPayments(driver: Driver, issued: Issued[]) {
  const paying = issued.filter((invoice) => invoice.number % 4 !== 0).slice(0, PAYING);
  for (const [place, invoice] of paying.entries()) {
    const parts = place < 300 ? 3 : 2;
    const owed = invoice.number % 4 !== 1 ? invoice.total : Math.floor(invoice.total / 2);
    for (let part = 0; part < parts; part += 1) {
      const amount = Math.floor(owed / parts) + (part === parts - 1 ? owed % parts : 0);
      await driver.call("POST", `/api/invoices/${invoice.id}/payments`, {
        paid_on: driver.today,
        amount_cents: amount,
        method: ["bank_transfer", "card", "check"][part],
        reference: part === 0 ? `Wire ${invoice.number}` : null,
      });
    }
  }
}

/** Dated over the last year, due 30 days on. Those due before today are paid, but for one in 10. */
async function addBills(driver: Driver, organizations: number[]) {
  for (let number = 0; number < BILLS; number += 1) {
    const billDate = dayFrom(driver.today, -((number * 7) % 360));
    const dueDate = dayFrom(billDate, 30);
    const paid = dueDate < driver.today && number % 10 !== 0;
    await driver.call("POST", "/api/bills", {
      organization_id: organizations[number % ORGANIZATIONS],
      bill_number: `LIM-${pad(number, 5)} for a long stretch of work`,
      bill_date: billDate,
      amount_cents: 3800 + ((number * 13757) % 900_000),
      tax_cents: (number * 311) % 8000,
      category: CATEGORIES[number % CATEGORIES.length],
      notes: number % 3 === 0 ? `Notes on bill ${number}` : null,
      paid_on: paid ? dayFrom(dueDate, -2) : null,
    });
  }
}

/** Fills a data file to the limits, replacing what it holds. */
export async function fillToLimits(file: string): Promise<void> {
  const database = openDatabase(file);
  // The sample data adds the one user, whom every record is put down to. Emptying keeps them.
  startAgain(database, "sample", SYSTEM_CLOCK);
  startAgain(database, "empty", SYSTEM_CLOCK);
  const app = createApp(database, SYSTEM_CLOCK);
  const driver: Driver = {
    today: SYSTEM_CLOCK.today(),
    async call<T = Body>(method: string, url: string, body?: unknown) {
      const reply = await app.request(method, url, body);
      if (reply.status >= 300) throw new Error(`${method} ${url} gave ${reply.status}: ${JSON.stringify(reply.body)}`);
      return reply.body as T;
    },
    async tryCall(method, url, body) {
      return (await app.request(method, url, body)).status;
    },
  };

  const { organizations, contacts } = await addPeople(driver);
  const deals = await addDeals(driver, organizations, contacts);
  await addActivities(driver, deals, contacts);
  const products = await addProducts(driver);
  await addQuotes(driver, deals, products);
  await addPayments(driver, await addInvoices(driver, deals, products));
  await addBills(driver, organizations);
  // From before the oldest payment, so the cash flow folds every day of them.
  await driver.call("PATCH", "/api/settings", {
    opening_balance_cents: 5_000_000,
    opening_balance_on: dayFrom(driver.today, -400),
  });
  database.close();
}

/** A data folder filled to the limits, for tests to copy. */
export async function limitsFolder(): Promise<string> {
  const folder = mkdtempSync(path.join(tmpdir(), "accountable-limits-"));
  await fillToLimits(path.join(folder, "accountable.db"));
  return folder;
}
