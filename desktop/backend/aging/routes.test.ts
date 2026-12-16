import { describe, expect, it } from "vitest";

import { addBill, newApp, type Json } from "../testing.js";

describe("the suppliers' aged balances", () => {
  it("puts each unpaid bill in the part its days past due say", async () => {
    const app = newApp();
    await addBill(app, { bill_number: "OLD", bill_date: "2026-05-01" });
    await addBill(app, { bill_number: "NEW", bill_date: "2026-10-20", amount_cents: 2000, tax_cents: 0 });
    await addBill(app, { bill_number: "PAID", bill_date: "2026-05-01", paid_on: "2026-06-01" });
    const { body } = (await app.request("GET", "/api/aged-balances/suppliers")) as { body: Json };
    expect(body.today).toBe("2026-10-31");
    expect(body.rows).toHaveLength(1);
    expect(body.rows[0]).toMatchObject({ name: "Northwind Software", total_cents: "12500", oldest_days_past_due: 153 });
    expect(body.rows[0].parts.map((part: Json) => [part.key, part.cents, part.count])).toEqual([
      ["not_due", "2000", 1],
      ["1_30", "0", 0],
      ["31_60", "0", 0],
      ["61_90", "0", 0],
      ["over_90", "10500", 1],
    ]);
    expect(body.rows[0].items.map((item: Json) => item.number)).toEqual(["OLD", "NEW"]);
    expect(body.totals.total_cents).toBe("12500");
  });

  it("shows how it looked on an earlier day, counting a bill paid after it as owed", async () => {
    const app = newApp();
    await addBill(app, { bill_number: "A", bill_date: "2026-05-01", paid_on: "2026-06-01" });
    const before = (await app.request("GET", "/api/aged-balances/suppliers?on=2026-05-20")).body as Json;
    expect(before.on).toBe("2026-05-20");
    expect(before.rows[0].items[0]).toMatchObject({ number: "A", days_past_due: -11, part: "not_due" });
    const after = (await app.request("GET", "/api/aged-balances/suppliers?on=2026-06-01")).body as Json;
    expect(after.rows).toEqual([]);
    const sooner = (await app.request("GET", "/api/aged-balances/suppliers?on=2026-04-30")).body as Json;
    expect(sooner.rows).toEqual([]);
  });

  it("refuses a later day than today, and a bad one", async () => {
    const app = newApp();
    for (const on of ["2026-11-01", "tomorrow"]) {
      const reply = await app.request("GET", `/api/aged-balances/suppliers?on=${on}`);
      expect(reply).toMatchObject({ status: 422, body: { fields: { on: "Choose today or an earlier day" } } });
    }
  });
});

describe("the customers' aged balances", () => {
  it("leave out what is paid, counts the payments up to the day and shows a negative balance", async () => {
    const app = newApp();
    const at = "2026-01-01 00:00:00.000000";
    app.database.exec(`
      INSERT INTO deals (id, name, organization_id, stage, value, probability, close_date, position, created_at, updated_at) VALUES (1, 'D', 1, 'won', 0, 100, '2026-01-01', 0, '${at}', '${at}');
    `);
    const invoice = app.database.prepare(
      "INSERT INTO invoices (deal_id, organization_id, status, number, issue_date, due_date, total_cents, created_at, updated_at) VALUES (1, 1, 'issued', ?, '2026-09-01', '2026-10-01', ?, ?, ?)",
    );
    invoice.run("INV-1", 1000, at, at);
    invoice.run("INV-2", 500, at, at);
    app.database
      .prepare(
        "INSERT INTO payments (invoice_id, paid_on, amount_cents, method, created_at) VALUES (2, '2026-10-10', 500, 'cash', ?)",
      )
      .run(at);
    app.database
      .prepare(
        "INSERT INTO payments (invoice_id, paid_on, amount_cents, method, created_at) VALUES (1, '2026-10-10', 1200, 'cash', ?)",
      )
      .run(at);
    const { body } = (await app.request("GET", "/api/aged-balances/customers")) as { body: Json };
    expect(body.rows[0].items).toEqual([
      { id: 1, number: "INV-1", due_on: "2026-10-01", days_past_due: 30, part: "1_30", cents: "-200" },
    ]);
    const earlier = (await app.request("GET", "/api/aged-balances/customers?on=2026-10-05")).body as Json;
    expect(earlier.totals.total_cents).toBe("1500");
  });
});
