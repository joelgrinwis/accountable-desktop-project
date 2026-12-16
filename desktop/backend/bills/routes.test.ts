import { describe, expect, it } from "vitest";

import { all, get } from "../sql.js";
import { NEW_BILL, addBill, newApp, type Json } from "../testing.js";

describe("adding a bill", () => {
  it("works out the total and a due date 30 days after the bill date", async () => {
    const app = newApp();
    const bill = await addBill(app);
    expect(bill).toMatchObject({
      id: 1,
      organization: { id: 1, name: "Northwind Software" },
      total_cents: 10500,
      due_date: "2026-10-31",
      paid_on: null,
      notes: null,
      created_by: { name: "Joel Grinwis" },
    });
  });

  it("keeps a due date that is given and trims the number and notes", async () => {
    const bill = await addBill(newApp(), { bill_number: "  NS-2 ", due_date: "2026-12-01", notes: "  hi  " });
    expect(bill).toMatchObject({ bill_number: "NS-2", due_date: "2026-12-01", notes: "hi" });
  });

  it("posts the bill to the books, and its payment too when added paid", async () => {
    const app = newApp();
    await addBill(app, { paid_on: "2026-10-20" });
    const reply = await app.request("GET", "/api/books/entries?kind=bill&source_id=1");
    const entries = (reply.body as Json).entries as Json[];
    expect(entries.map((entry) => entry.description)).toEqual(["Bill NS-1 from Northwind Software", "Bill NS-1 paid"]);
    expect(entries[0]!.lines).toEqual([
      { account: "expense_software", debit_cents: 10500, credit_cents: 0 },
      { account: "payable", debit_cents: 0, credit_cents: 10500 },
    ]);
  });

  it("refuses a bill with nothing filled in, with a message beside each field", async () => {
    const reply = await newApp().request("POST", "/api/bills", {});
    expect(reply.status).toBe(422);
    expect((reply.body as Json).fields).toEqual({
      organization_id: "Choose a supplier",
      bill_number: "Enter the bill number",
      bill_date: "Choose a bill date",
      amount_cents: "Enter an amount in dollars and cents, such as 49.50",
      category: "Choose a category",
    });
  });

  it.each([
    [{ amount_cents: 49.5 }, "amount_cents"],
    [{ amount_cents: "4950" }, "amount_cents"],
    [{ amount_cents: true }, "amount_cents"],
    [{ tax_cents: -1 }, "tax_cents"],
    [{ category: "snacks" }, "category"],
    [{ bill_date: "2026-02-30" }, "bill_date"],
    [{ organization_id: 0 }, "organization_id"],
    [{ bill_number: "x".repeat(51) }, "bill_number"],
    [{ bill_number: "   " }, "bill_number"],
    [{ notes: 5 }, "notes"],
  ])("refuses %j", async (change, field) => {
    const reply = await newApp().request("POST", "/api/bills", { ...NEW_BILL, ...change });
    expect(reply.status).toBe(422);
    expect(Object.keys((reply.body as Json).fields)).toEqual([field]);
  });

  it("refuses a body that is not an object", async () => {
    const reply = await newApp().request("POST", "/api/bills", [1]);
    expect((reply.body as Json).fields).toHaveProperty("body");
  });

  it("refuses a supplier that is gone, a repeated number in any case, and dates out of order", async () => {
    const app = newApp();
    await addBill(app);
    const post = async (change: Record<string, unknown>) =>
      (await app.request("POST", "/api/bills", { ...NEW_BILL, ...change })).body as Json;
    expect((await post({ organization_id: 99 })).fields).toEqual({ organization_id: "Choose a supplier" });
    expect((await post({ bill_number: "ns-1" })).fields).toEqual({
      bill_number: "This supplier already has a bill with this number",
    });
    expect((await post({ bill_number: "NS-1", organization_id: 2 })).id).toBe(2);
    expect((await post({ bill_number: "A", due_date: "2026-09-30" })).fields).toEqual({
      due_date: "The due date can't be before the bill date",
    });
    expect((await post({ bill_number: "B", paid_on: "2026-11-01" })).fields).toEqual({
      paid_on: "The paid date can't be in the future",
    });
    expect((await post({ bill_number: "C", paid_on: "2026-09-30" })).fields).toEqual({
      paid_on: "The paid date can't be before the bill date",
    });
  });
});

describe("reading bills", () => {
  it("lists them by due date, or one supplier's", async () => {
    const app = newApp();
    await addBill(app, { bill_number: "B", bill_date: "2026-10-05" });
    await addBill(app, { bill_number: "A", bill_date: "2026-10-01" });
    await addBill(app, { bill_number: "C", organization_id: 2 });
    const numbers = async (url: string) =>
      ((await app.request("GET", url)).body as Json[]).map((bill) => bill.bill_number);
    expect(await numbers("/api/bills")).toEqual(["A", "C", "B"]);
    expect(await numbers("/api/bills?organization_id=2")).toEqual(["C"]);
    expect((await app.request("GET", "/api/bills?organization_id=x")).status).toBe(422);
  });

  it("gives a missing bill a 404 and a bad id a 422", async () => {
    const app = newApp();
    expect((await app.request("GET", "/api/bills/9")).body).toEqual({ detail: "Bill not found" });
    expect((await app.request("GET", "/api/bills/abc")).status).toBe(422);
  });
});

describe("changing a bill", () => {
  it("marks it paid and unpaid, reversing and posting in the books", async () => {
    const app = newApp();
    await addBill(app);
    const paid = (await app.request("PATCH", "/api/bills/1", { paid_on: "2026-10-15" })).body as Json;
    expect(paid.paid_on).toBe("2026-10-15");
    const unpaid = (await app.request("PATCH", "/api/bills/1", { paid_on: null })).body as Json;
    expect(unpaid.paid_on).toBeNull();
    const entries = all<{ event: string; reverses_id: number | null }>(
      app.database,
      "SELECT event, reverses_id FROM journal_entries ORDER BY id",
    );
    expect(entries.map((entry) => entry.event)).toEqual(["bill_added", "bill_paid", "bill_unpaid"]);
    expect(entries[2]!.reverses_id).toBe(2);
  });

  it("reverses and posts again when the amount changes", async () => {
    const app = newApp();
    await addBill(app, { paid_on: "2026-10-15" });
    await app.request("PATCH", "/api/bills/1", { amount_cents: 20000 });
    const events = all<{ event: string }>(app.database, "SELECT event FROM journal_entries ORDER BY id").map(
      (entry) => entry.event,
    );
    expect(events).toEqual(["bill_added", "bill_paid", "bill_changed", "bill_changed", "bill_changed", "bill_changed"]);
    const balance = get<{ cents: number }>(
      app.database,
      "SELECT SUM(debit_cents - credit_cents) AS cents FROM journal_lines WHERE account = 'payable'",
    );
    expect(Math.abs(balance!.cents)).toBe(0);
  });

  it("writes nothing for a save that changes nothing", async () => {
    const app = newApp();
    await addBill(app);
    await app.request("PATCH", "/api/bills/1", { bill_number: "NS-1", notes: null, category: "software" });
    expect(get<{ count: number }>(app.database, "SELECT COUNT(*) AS count FROM journal_entries")!.count).toBe(1);
  });

  it("checks the bill as it will be, and moves the number's key with it", async () => {
    const app = newApp();
    await addBill(app);
    await addBill(app, { bill_number: "NS-2" });
    const clash = await app.request("PATCH", "/api/bills/2", { bill_number: "ns-1" });
    expect((clash.body as Json).fields).toEqual({ bill_number: "This supplier already has a bill with this number" });
    expect((await app.request("PATCH", "/api/bills/1", { bill_number: "NS-1X" })).status).toBe(200);
    expect((await app.request("PATCH", "/api/bills/1", { bill_number: "NS-2" })).status).toBe(422);
    expect((await app.request("PATCH", "/api/bills/1", { amount_cents: null })).status).toBe(422);
    expect((await app.request("PATCH", "/api/bills/9", { notes: "x" })).status).toBe(404);
  });

  it("refuses a due date before a bill date changed in the same save", async () => {
    const app = newApp();
    await addBill(app);
    const reply = await app.request("PATCH", "/api/bills/1", { bill_date: "2026-11-15" });
    expect((reply.body as Json).fields).toHaveProperty("due_date");
  });
});

describe("deleting a bill", () => {
  it("removes it and reverses its entries", async () => {
    const app = newApp();
    await addBill(app, { paid_on: "2026-10-15" });
    expect(await app.request("DELETE", "/api/bills/1")).toEqual({ status: 204, body: null });
    expect((await app.request("GET", "/api/bills/1")).status).toBe(404);
    const events = all<{ event: string }>(app.database, "SELECT event FROM journal_entries ORDER BY id").map(
      (entry) => entry.event,
    );
    expect(events).toEqual(["bill_added", "bill_paid", "bill_deleted", "bill_deleted"]);
    expect((await app.request("DELETE", "/api/bills/1")).status).toBe(404);
  });
});

describe("the Money section", () => {
  it("adds up what is owed, overdue and due in the next 30 days", async () => {
    const app = newApp();
    await addBill(app, { bill_number: "OVER", bill_date: "2026-08-01" });
    await addBill(app, { bill_number: "SOON", bill_date: "2026-10-20", amount_cents: 20000, tax_cents: 0 });
    await addBill(app, { bill_number: "FAR", bill_date: "2026-10-31" });
    await addBill(app, { bill_number: "PAID", bill_date: "2026-09-01", paid_on: "2026-09-10" });
    const body = (await app.request("GET", "/api/bills/dashboard")).body as Json;
    expect(body.today).toBe("2026-10-31");
    expect(body.owed).toEqual({ total_cents: "41000", count: 3 });
    expect(body.overdue).toEqual({ total_cents: "10500", count: 1 });
    expect(body.due.count).toBe(2);
    expect(body.due.bills[0]).toMatchObject({
      bill_number: "SOON",
      supplier: "Northwind Software",
      total_cents: 20000,
    });
    expect(body.months).toHaveLength(12);
    const october = body.months.at(-1);
    expect(october).toMatchObject({ month: "2026-10", total_cents: "30500" });
    expect(october.categories).toEqual({
      software: "30500",
      contractors: "0",
      travel: "0",
      office: "0",
      marketing: "0",
      other: "0",
    });
  });
});
