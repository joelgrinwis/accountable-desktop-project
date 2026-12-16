import { describe, expect, it } from "vitest";

import { NEW_BILL, addBill, newApp, type Json } from "../testing.js";

async function get(app: ReturnType<typeof newApp>, url: string): Promise<{ status: number; body: Json }> {
  return (await app.request("GET", url)) as { status: number; body: Json };
}

async function withBills() {
  const app = newApp();
  await addBill(app, { bill_number: "A", bill_date: "2026-09-10", paid_on: "2026-10-05" });
  await addBill(app, {
    bill_number: "B",
    bill_date: "2026-10-12",
    category: "travel",
    amount_cents: 20000,
    tax_cents: 0,
  });
  return app;
}

describe("the books' balances", () => {
  it("counts every entry up to the day", async () => {
    const app = await withBills();
    const balances = (await get(app, "/api/books/balances?on=2026-09-30")).body;
    const byKey = Object.fromEntries(balances.accounts.map((account: Json) => [account.key, account.balance_cents]));
    expect(byKey).toMatchObject({ payable: "10500", cash: "0", expense_software: "10500" });
    const now = (await get(app, "/api/books/balances")).body;
    expect(now.on).toBe("2026-10-31");
    expect(now.accounts.find((account: Json) => account.key === "payable").balance_cents).toBe("20000");
    expect(now.accounts.find((account: Json) => account.key === "cash").balance_cents).toBe("-10500");
  });

  it("refuses a day that is not one", async () => {
    const reply = await get(newApp(), "/api/books/balances?on=soon");
    expect(reply).toMatchObject({ status: 422, body: { fields: { on: "Enter a date, such as 2026-12-31" } } });
  });
});

describe("totals by month", () => {
  it("gives each account's debits, credits and closing balance", async () => {
    const { body } = await get(await withBills(), "/api/books/months?from=2026-09&to=2026-10");
    expect(body.months.map((month: Json) => month.month)).toEqual(["2026-09", "2026-10"]);
    const payable = (month: number) => body.months[month].accounts.find((account: Json) => account.key === "payable");
    expect(payable(0)).toEqual({ key: "payable", debit_cents: "0", credit_cents: "10500", balance_cents: "10500" });
    expect(payable(1)).toEqual({ key: "payable", debit_cents: "10500", credit_cents: "20000", balance_cents: "20000" });
  });

  it("shows the last 12 months without a range, and refuses a bad one", async () => {
    const app = newApp();
    expect((await get(app, "/api/books/months")).body.months).toHaveLength(12);
    expect((await get(app, "/api/books/months?from=2026-05&to=2026-01")).body.fields).toEqual({
      from: "The first month can't be after the last",
    });
    expect((await get(app, "/api/books/months?from=2020-01&to=2026-01")).body.fields).toEqual({
      to: "Choose up to 60 months",
    });
    expect((await get(app, "/api/books/months?from=2020-13")).body.fields).toEqual({
      from: "Choose a month, such as 2026-12",
    });
  });
});

describe("the entries behind a figure", () => {
  it("lists newest first with all of each entry's lines", async () => {
    const { body } = await get(await withBills(), "/api/books/entries");
    expect(body.total).toBe(3);
    expect(body.entries.map((entry: Json) => entry.description)).toEqual([
      "Bill B from Northwind Software",
      "Bill A paid",
      "Bill A from Northwind Software",
    ]);
    expect(body.entries[0]).toMatchObject({
      kind: "bill",
      label: "B from Northwind Software",
      reversed_by_id: null,
      created_by: { name: "Joel Grinwis" },
    });
  });

  it("narrows by account, dates, text and one record", async () => {
    const app = await withBills();
    const count = async (query: string) => (await get(app, `/api/books/entries?${query}`)).body.total;
    expect(await count("account=expense_travel")).toBe(1);
    expect(await count("account=cash&account=expense_travel")).toBe(2);
    expect(await count("from=2026-10-01&to=2026-10-31")).toBe(2);
    expect(await count("q=PAID")).toBe(1);
    expect(await count("q=%25")).toBe(0);
    expect(await count("kind=bill&source_id=1")).toBe(2);
    const oldestFirst = (await get(app, "/api/books/entries?kind=bill&source_id=1")).body.entries;
    expect(oldestFirst.map((entry: Json) => entry.event)).toEqual(["bill_added", "bill_paid"]);
    expect((await get(app, "/api/books/entries?limit=1&offset=1")).body.entries).toHaveLength(1);
  });

  it.each([
    ["account=cheese", { account: "Choose one of the books' accounts" }],
    ["kind=bill", { source_id: "Give the kind and the record's number together" }],
    ["source_id=1", { kind: "Give the kind and the record's number together" }],
    [
      "kind=pie&source_id=1",
      { kind: "Choose a kind of record: invoice, payment, bill, bill_payment or opening_balance" },
    ],
    ["limit=0", { limit: "Choose a number from 1 to 500" }],
    ["q=", { q: "Search for 1 to 100 characters" }],
    ["from=never", { from: "Enter a date, such as 2026-12-31" }],
  ])("refuses ?%s", async (query, fields) => {
    expect((await get(newApp(), `/api/books/entries?${query}`)).body.fields).toEqual(fields);
  });
});

describe("an account's ledger", () => {
  it("runs a balance down the lines, newest first", async () => {
    const { body } = await get(await withBills(), "/api/books/accounts/payable/ledger");
    expect(body).toMatchObject({
      key: "payable",
      type: "liability",
      balance_cents: "20000",
      total: 3,
      last_entry_date: "2026-10-12",
    });
    expect(body.lines.map((line: Json) => line.balance_cents)).toEqual(["20000", "0", "10500"].reverse().reverse());
    expect(body.lines[0]).toMatchObject({ kind: "bill", is_reversal: false, is_reversed: false });
  });

  it("gives an unknown account a 404", async () => {
    expect(await get(newApp(), "/api/books/accounts/gold/ledger")).toMatchObject({
      status: 404,
      body: { detail: "Account not found" },
    });
  });
});

describe("the profit and loss page", () => {
  it("adds expenses by category for the month, quarter and year", async () => {
    const app = await withBills();
    const month = (await get(app, "/api/books/profit-and-loss")).body;
    expect(month.period).toMatchObject({
      kind: "month",
      label: "October 2026",
      expenses_cents: "20000",
      current: true,
      forward_on: null,
      back_on: "2026-09-01",
    });
    expect(month.previous).toMatchObject({ label: "September 2026", expenses_cents: "10500" });
    expect(month.period.changes.expenses).toEqual({ kind: "percent", value: 90 });
    expect(month.months).toHaveLength(12);
    const quarter = (await get(app, "/api/books/profit-and-loss?period=quarter")).body;
    expect(quarter.period).toMatchObject({ label: "Q4 2026", expenses_cents: "20000" });
    const year = (await get(app, "/api/books/profit-and-loss?period=year&on=2026-09-15")).body;
    expect(year.period).toMatchObject({ label: "2026", expenses_cents: "30500", margin_tenths: null });
    expect(year.period.categories.find((each: Json) => each.category === "travel").cents).toBe("20000");
  });

  it("refuses a bad period and a day in the future", async () => {
    const app = newApp();
    expect((await get(app, "/api/books/profit-and-loss?period=week")).body.fields).toEqual({
      period: "Choose a month, quarter or year",
    });
    expect((await get(app, "/api/books/profit-and-loss?on=2027-01-01")).body.fields).toEqual({
      on: "The date can't be in the future",
    });
  });

  it("lists the entries behind a figure, each with its amount", async () => {
    const app = await withBills();
    const { body } = await get(
      app,
      "/api/books/profit-and-loss/entries?figure=expense_travel&from=2026-01-01&to=2026-10-31",
    );
    expect(body).toMatchObject({ figure: "expense_travel", count: 1, total: "20000" });
    expect(body.entries[0].amount).toBe("20000");
    const all = (await get(app, "/api/books/profit-and-loss/entries?figure=expenses&from=2026-01-01&to=2026-10-31"))
      .body;
    expect(all.entries.map((entry: Json) => entry.amount)).toEqual(["20000", "10500"]);
    expect(all.total).toBe("30500");
    expect((await get(app, "/api/books/profit-and-loss/entries?figure=luck&from=2026-01-01")).body.fields).toEqual({
      figure: "Choose a figure from the statement",
      to: "Enter a date, such as 2026-12-31",
    });
  });
});

it("keeps the bill number's case as typed", async () => {
  const bill = await addBill(newApp(), { ...NEW_BILL, bill_number: "Ns-1" });
  expect(bill.bill_number).toBe("Ns-1");
});
