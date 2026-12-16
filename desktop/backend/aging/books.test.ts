import { describe, expect, it } from "vitest";

import { billing, emptyApp, TODAY, type TestApp } from "../area-testing.js";
import { addDays } from "../common.js";
import { fillSample } from "../sample.js";

const CUSTOMERS = "/api/aged-balances/customers";
const SUPPLIERS = "/api/aged-balances/suppliers";

async function booksBalance(books: { t: TestApp }, account: string, day: string): Promise<number> {
  const reply = await books.t.get(`/api/books/balances?on=${day}`);
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  const found = (reply.body.accounts as Record<string, unknown>[]).filter((row) => row.key === account);
  expect(found).toHaveLength(1);
  return Number(found[0]!.balance_cents);
}

async function agedTotal(books: { t: TestApp }, path: string, day: string): Promise<number> {
  const reply = await books.t.get(`${path}?on=${day}`);
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  return Number((reply.body.totals as Record<string, unknown>).total_cents);
}

async function agreeOn(books: { t: TestApp }, days: string[]): Promise<void> {
  for (const day of days) {
    expect(await agedTotal(books, CUSTOMERS, day), `receivable ${day}`).toBe(
      await booksBalance(books, "receivable", day),
    );
    expect(await agedTotal(books, SUPPLIERS, day), `payable ${day}`).toBe(await booksBalance(books, "payable", day));
  }
}

async function addBill(
  books: { t: TestApp },
  supplier: number,
  number: string,
  billDate: string,
  cents: number,
  paidOn?: string,
) {
  const body = {
    organization_id: supplier,
    bill_number: number,
    bill_date: billDate,
    amount_cents: cents,
    tax_cents: Math.floor(cents / 10),
    category: "software",
    ...(paidOn === undefined ? {} : { paid_on: paidOn }),
  };
  const reply = await books.t.post("/api/bills", body);
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body;
}

describe("the aged balances' totals against the books", () => {
  it("test_the_totals_equal_the_books_on_a_small_set_on_every_day_that_matters", async () => {
    const books = await billing();
    const supplier = books.t.make.organization("Northwind Software");
    const first = await books.issued([], { on: "2026-08-01" });
    const voided = await books.issued([books.line("Training day", { quantity: 2 })], { on: "2026-09-10" });
    await books.issued([books.line("Annual support plan")], { on: "2026-10-20" });
    await books.pay(first, 1000, "2026-09-15");
    await books.pay(first, Number(first.total_cents) - 1000, "2026-10-05");
    // Voided today, so its issue entry's own date is the one reversed, and the books never show it.
    expect((await books.t.post(`/api/invoices/${voided.id}/void`, {})).status).toBe(200);
    await addBill(books, supplier, "S-1", "2026-08-20", 50_000);
    const paid = await addBill(books, supplier, "S-2", "2026-09-01", 70_000, "2026-10-10");
    await addBill(books, supplier, "S-3", "2026-10-25", 9_999);
    const days = [
      "2026-07-31",
      "2026-08-01",
      "2026-09-01",
      "2026-09-09",
      "2026-09-10",
      "2026-09-15",
      "2026-10-05",
      "2026-10-09",
      "2026-10-10",
      "2026-10-20",
      "2026-10-25",
      TODAY,
      "2000-01-01",
    ];
    await agreeOn(books, days);
    // The totals aren't all zero, so the agreement says something.
    expect(await agedTotal(books, CUSTOMERS, TODAY)).toBeGreaterThan(0);
    expect(await agedTotal(books, SUPPLIERS, TODAY)).toBeGreaterThan(0);
    expect((await agedTotal(books, SUPPLIERS, "2026-10-09")) - (await agedTotal(books, SUPPLIERS, "2026-10-10"))).toBe(
      77_000,
    );
    expect(paid.paid_on).toBe("2026-10-10");
  });

  it("test_the_totals_equal_the_books_on_the_sample_data_on_a_series_of_days", async () => {
    // The sample data on a new database, dated from today in the tests.
    const t = emptyApp();
    fillSample(t.database, t.clock);
    const books = { t };
    const days = [0, 1, 2, 5, 9, 10, 15, 30, 31, 45, 60, 90, 91, 120, 200, 300, 364].map((back) =>
      addDays(TODAY, -back),
    );
    days.push("2000-01-01", "2026-01-01");
    await agreeOn(books, days);
    expect(await agedTotal(books, CUSTOMERS, TODAY)).toBeGreaterThan(0);
    expect(await agedTotal(books, SUPPLIERS, TODAY)).toBeGreaterThan(0);
  });
});
