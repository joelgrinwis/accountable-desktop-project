import { describe, expect, it } from "vitest";

import { emptyApp, type Body, type TestApp } from "../area-testing.js";
import { USER } from "../app.js";
import { insert } from "../common.js";
import { addDays } from "../common.js";
import { billNumberKey } from "../bills/tables.js";
import { addBill, newApp, type Json } from "../testing.js";
import { PARTS } from "./ages.js";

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

const DAY = "2026-09-30";
const CUSTOMERS = "/api/aged-balances/customers";
const SUPPLIERS = "/api/aged-balances/suppliers";
const BOUNDARIES = [0, 1, 30, 31, 60, 61, 90, 91];
const PART_OF_BOUNDARY: Record<number, string> = {
  0: "not_due",
  1: "1_30",
  30: "1_30",
  31: "31_60",
  60: "31_60",
  61: "61_90",
  90: "61_90",
  91: "over_90",
};
const A_TRILLION_IN_CENTS = 100_000_000_000_000;
const ago = (days: number, from = DAY) => addDays(from, -days);

/** A customer, a supplier and a won deal, with invoices and bills put straight into the database. */
class Aged {
  readonly t: TestApp = emptyApp();
  readonly customer = this.t.make.organization("Harbor & Pine");
  readonly supplier = this.t.make.organization("Northwind Software");
  readonly deal = this.t.make.deal("Annual support", { stage: "won", organization_id: this.customer });
  private made = 0;

  constructor() {
    this.on(DAY);
  }

  on(day: string): void {
    this.t.clock.day = day;
  }

  private number(): number {
    this.made += 1;
    return this.made;
  }

  invoice(
    cents: number,
    due: string,
    options: { customer?: number; issued?: string; status?: string; number?: string } = {},
  ): number {
    return this.t.make.invoice(this.deal, {
      status: options.status ?? "issued",
      number: options.number ?? `INV-${String(this.number()).padStart(4, "0")}`,
      organization_id: options.customer ?? this.customer,
      issue_date: options.issued ?? addDays(due, -30),
      due_date: due,
      subtotal_cents: cents,
      tax_cents: 0,
      total_cents: cents,
    });
  }

  bill(
    cents: number,
    due: string,
    options: { tax?: number; supplier?: number; dated?: string; paidOn?: string; number?: string } = {},
  ): number {
    const number = options.number ?? `B-${this.number()}`;
    return insertBill(this.t, {
      organization_id: options.supplier ?? this.supplier,
      bill_number: number,
      bill_date: options.dated ?? addDays(due, -30),
      due_date: due,
      amount_cents: cents,
      tax_cents: options.tax ?? 0,
      paid_on: options.paidOn ?? null,
    });
  }

  async read(path: string, on?: string): Promise<Body> {
    const reply = await this.t.get(on === undefined ? path : `${path}?on=${on}`);
    expect(reply.status, JSON.stringify(reply.body)).toBe(200);
    return reply.body;
  }

  async total(path: string, on?: string): Promise<number> {
    return Number(((await this.read(path, on)).totals as Body).total_cents);
  }
}

function insertBill(t: TestApp, values: Body): number {
  return insert(t.database, "bills", {
    bill_number_key: billNumberKey(values.bill_number as string),
    category: "software",
    created_by: USER.id,
    updated_by: USER.id,
    created_at: "2026-10-31 15:00:00.000000",
    updated_at: "2026-10-31 15:00:00.000000",
    ...values,
  });
}

const amounts = (parts: unknown): Record<string, number> =>
  Object.fromEntries((parts as Body[]).map((part) => [part.key, Number(part.cents)]));
const onlyRow = (reply: Body): Body => {
  const rows = reply.rows as Body[];
  expect(rows).toHaveLength(1);
  return rows[0]!;
};

describe("the aged balances through the routes", () => {
  it.each(BOUNDARIES)("test_an_invoice_is_in_the_part_its_days_past_due_say", async (days) => {
    const aged = new Aged();
    aged.invoice(1000, ago(days));
    const row = onlyRow(await aged.read(CUSTOMERS));
    expect(
      new Set(
        Object.entries(amounts(row.parts))
          .filter(([, cents]) => cents)
          .map(([key]) => key),
      ),
    ).toEqual(new Set([PART_OF_BOUNDARY[days]]));
    expect((row.items as Body[])[0]!.days_past_due).toBe(days);
  });

  it.each(BOUNDARIES)("test_a_bill_is_in_the_part_its_days_past_due_say", async (days) => {
    const aged = new Aged();
    aged.bill(1000, ago(days));
    const row = onlyRow(await aged.read(SUPPLIERS));
    expect(
      new Set(
        Object.entries(amounts(row.parts))
          .filter(([, cents]) => cents)
          .map(([key]) => key),
      ),
    ).toEqual(new Set([PART_OF_BOUNDARY[days]]));
  });

  it.each([-1, 0])("test_due_on_the_day_and_the_day_after_are_not_yet_due", async (days) => {
    const aged = new Aged();
    aged.invoice(1000, ago(days));
    aged.bill(1000, ago(days));
    for (const path of [CUSTOMERS, SUPPLIERS]) {
      expect(amounts(onlyRow(await aged.read(path)).parts).not_due).toBe(1000);
    }
  });

  it("test_a_payment_counts_from_its_own_day", async () => {
    const aged = new Aged();
    const invoice = aged.invoice(10_000, ago(10), { issued: ago(40) });
    aged.t.make.payment(invoice, 2500, ago(5));
    aged.t.make.payment(invoice, 1000, DAY);
    aged.t.make.payment(invoice, 500, addDays(DAY, 1));
    // Payments dated up to and including the day count, so the one dated after doesn't.
    expect(await aged.total(CUSTOMERS, DAY)).toBe(6500);
    expect(await aged.total(CUSTOMERS, ago(5))).toBe(7500);
    expect(await aged.total(CUSTOMERS, ago(6))).toBe(10_000);
    expect((onlyRow(await aged.read(CUSTOMERS, DAY)).items as Body[])[0]!.cents).toBe("6500");
  });

  it("test_a_fully_paid_invoice_is_not_listed_until_the_day_before_its_payment", async () => {
    const aged = new Aged();
    const invoice = aged.invoice(10_000, ago(10), { issued: ago(40) });
    aged.t.make.payment(invoice, 10_000, ago(2));
    expect((await aged.read(CUSTOMERS)).rows).toEqual([]);
    expect(await aged.total(CUSTOMERS, ago(3))).toBe(10_000);
  });

  it("test_an_invoice_issued_after_the_day_is_not_counted", async () => {
    const aged = new Aged();
    aged.invoice(10_000, addDays(DAY, 5), { issued: addDays(DAY, 1) });
    expect(await aged.total(CUSTOMERS, DAY)).toBe(0);
    expect(await aged.total(CUSTOMERS, ago(1))).toBe(0);
    aged.on(addDays(DAY, 1));
    expect(await aged.total(CUSTOMERS)).toBe(10_000);
  });

  it("test_a_draft_and_a_void_invoice_are_never_counted", async () => {
    const aged = new Aged();
    aged.invoice(10_000, ago(3), { status: "draft" });
    aged.invoice(10_000, ago(3), { status: "void" });
    for (const day of [DAY, ago(20), ago(40)]) {
      expect((await aged.read(CUSTOMERS, day)).rows).toEqual([]);
    }
  });

  it("test_a_bill_is_owed_from_its_date_until_its_paid_day", async () => {
    const aged = new Aged();
    aged.bill(1000, ago(5), { tax: 100, dated: ago(20), paidOn: DAY });
    expect(await aged.total(SUPPLIERS, ago(21))).toBe(0);
    expect(await aged.total(SUPPLIERS, ago(20))).toBe(1100);
    expect(await aged.total(SUPPLIERS, ago(1))).toBe(1100);
    // Paid on the day, so it isn't owed on it.
    expect(await aged.total(SUPPLIERS, DAY)).toBe(0);
  });

  it("test_a_bill_paid_before_the_day_is_not_counted_and_one_paid_after_it_is", async () => {
    const aged = new Aged();
    aged.bill(1000, ago(5), { paidOn: ago(2) });
    aged.bill(2000, ago(5), { paidOn: ago(1) });
    aged.bill(4000, ago(5), { paidOn: addDays(DAY, 1) });
    aged.on(addDays(DAY, 1));
    expect(await aged.total(SUPPLIERS, ago(3))).toBe(7000);
    expect(await aged.total(SUPPLIERS, ago(2))).toBe(6000);
    expect(await aged.total(SUPPLIERS, ago(1))).toBe(4000);
    expect(await aged.total(SUPPLIERS, DAY)).toBe(4000);
    expect(await aged.total(SUPPLIERS)).toBe(0);
  });

  it("test_a_bill_dated_after_the_day_is_not_counted", async () => {
    const aged = new Aged();
    aged.bill(1000, addDays(DAY, 10), { dated: addDays(DAY, 1) });
    expect(await aged.total(SUPPLIERS, DAY)).toBe(0);
  });

  it("test_every_rows_parts_and_the_totals_add_up_in_whole_cents", async () => {
    const aged = new Aged();
    const other = aged.t.make.organization("Birch Row");
    BOUNDARIES.forEach((days, index) => {
      aged.invoice(101 + index, ago(days), { customer: days % 2 ? aged.customer : other });
    });
    const reply = await aged.read(CUSTOMERS);
    const sum = (values: number[]) => values.reduce((total, each) => total + each, 0);
    for (const row of reply.rows as Body[]) {
      const items = row.items as Body[];
      expect(sum(Object.values(amounts(row.parts)))).toBe(Number(row.total_cents));
      expect(sum(items.map((item) => Number(item.cents)))).toBe(Number(row.total_cents));
      expect(sum((row.parts as Body[]).map((part) => part.count as number))).toBe(items.length);
    }
    const totals = reply.totals as Body;
    const expected = sum(Array.from({ length: 8 }, (_, index) => 101 + index));
    expect(sum(Object.values(amounts(totals.parts)))).toBe(expected);
    expect(Number(totals.total_cents)).toBe(expected);
    expect(totals.total_cents).toBe(String(sum((reply.rows as Body[]).map((row) => Number(row.total_cents)))));
    expect((totals.parts as Body[]).map((part) => part.key)).toEqual(PARTS);
  });

  it("test_sums_past_two_to_the_53_stay_exact_as_strings", async () => {
    const aged = new Aged();
    for (let number = 0; number < 100; number++) {
      insertBill(aged.t, {
        organization_id: aged.supplier,
        bill_number: `N${number}`,
        bill_date: ago(100),
        due_date: ago(95),
        amount_cents: A_TRILLION_IN_CENTS,
        tax_cents: 1,
      });
    }
    const totals = (await aged.read(SUPPLIERS)).totals as Body;
    expect(totals.total_cents).toBe(String(100n * (BigInt(A_TRILLION_IN_CENTS) + 1n)));
    expect(100 * A_TRILLION_IN_CENTS).toBeGreaterThan(2 ** 53);
    expect((totals.parts as Body[])[4]!.cents).toBe(totals.total_cents);
  });

  it("test_an_organization_that_is_both_is_in_each_view_with_its_own_figures", async () => {
    const aged = new Aged();
    aged.invoice(7000, ago(3));
    aged.bill(900, ago(40), { supplier: aged.customer });
    const [customers, suppliers] = [await aged.read(CUSTOMERS), await aged.read(SUPPLIERS)];
    expect((customers.rows as Body[]).map((row) => [row.name, row.total_cents])).toEqual([["Harbor & Pine", "7000"]]);
    expect((suppliers.rows as Body[]).map((row) => [row.name, row.total_cents])).toEqual([["Harbor & Pine", "900"]]);
  });

  it("test_rows_come_oldest_first_and_organizations_owing_nothing_are_left_out", async () => {
    const aged = new Aged();
    const young = aged.t.make.organization("Young Co");
    const soon = aged.t.make.organization("Soon Co");
    const paid = aged.t.make.organization("Paid Co");
    aged.invoice(100, ago(5), { customer: young });
    aged.invoice(100, addDays(DAY, 5), { customer: soon });
    aged.invoice(100, ago(95));
    const done = aged.invoice(100, ago(95), { customer: paid });
    aged.t.make.payment(done, 100, ago(1));
    const reply = await aged.read(CUSTOMERS);
    const rows = reply.rows as Body[];
    expect(rows.map((row) => row.name)).toEqual(["Harbor & Pine", "Young Co", "Soon Co"]);
    expect(rows.map((row) => row.oldest_days_past_due)).toEqual([95, 5, 0]);
  });

  it("test_items_have_their_figures_and_a_part_paid_one_shows_what_is_left", async () => {
    const aged = new Aged();
    const first = aged.invoice(5000, ago(45), { number: "INV-0002" });
    aged.invoice(300, ago(45), { number: "INV-0001" });
    aged.invoice(700, ago(2), { number: "INV-0003" });
    aged.t.make.payment(first, 2000, ago(1));
    const items = onlyRow(await aged.read(CUSTOMERS)).items as Body[];
    expect(items.map((item) => item.number)).toEqual(["INV-0001", "INV-0002", "INV-0003"]);
    expect(items.map((item) => item.cents)).toEqual(["300", "3000", "700"]);
    expect(items.map((item) => item.part)).toEqual(["31_60", "31_60", "1_30"]);
    expect(items[2]!.due_on).toBe(ago(2));
    for (const item of items) expect(Object.keys(item)).toEqual(expect.arrayContaining(["id", "days_past_due"]));
  });

  it("test_a_bills_item_has_the_suppliers_number_and_its_total_with_tax", async () => {
    const aged = new Aged();
    const bill = aged.bill(1000, ago(3), { tax: 80, number: "SUP-9" });
    const items = onlyRow(await aged.read(SUPPLIERS)).items as Body[];
    expect(items).toHaveLength(1);
    expect([items[0]!.id, items[0]!.number, items[0]!.cents]).toEqual([bill, "SUP-9", "1080"]);
  });

  it("test_the_reply_says_todays_date_and_the_day_shown", async () => {
    const aged = new Aged();
    aged.invoice(100, DAY);
    const reply = await aged.read(CUSTOMERS, ago(1));
    expect([reply.today, reply.on]).toEqual([DAY, ago(1)]);
    expect((await aged.read(CUSTOMERS)).on).toBe(DAY);
  });

  it.each([CUSTOMERS, SUPPLIERS])("test_a_day_before_any_record_gives_the_empty_view", async (path) => {
    const aged = new Aged();
    aged.invoice(100, DAY);
    aged.bill(100, DAY);
    const reply = await aged.read(path, "2000-01-01");
    const totals = reply.totals as Body;
    expect(reply.rows).toEqual([]);
    expect(totals.total_cents).toBe("0");
    expect((totals.parts as Body[]).map((part) => part.cents)).toEqual(["0", "0", "0", "0", "0"]);
  });

  it.each([CUSTOMERS, SUPPLIERS].flatMap((path) => ["2026-09-29", "2026-09-30"].map((on) => [path, on] as const)))(
    "test_the_day_may_be_today_or_earlier",
    async (path, on) => {
      const aged = new Aged();
      expect((await aged.t.get(`${path}?on=${on}`)).status).toBe(200);
    },
  );

  it.each(
    [CUSTOMERS, SUPPLIERS].flatMap((path) =>
      ["2026-10-01", "2099-01-01", "soon", "2026-13-01", ""].map((on) => [path, on] as const),
    ),
  )("test_a_later_day_or_one_that_is_not_a_date_is_refused_with_a_message", async (path, on) => {
    const aged = new Aged();
    const reply = await aged.t.get(`${path}?on=${on}`);
    expect(reply.status).toBe(422);
    expect(reply.body.fields).toEqual({ on: "Choose today or an earlier day" });
  });

  it.each(
    [CUSTOMERS, SUPPLIERS].flatMap((path) => ["post", "patch", "delete"].map((method) => [path, method] as const)),
  )("test_the_views_only_read", async (path, method) => {
    const aged = new Aged();
    const reply = await aged.t[method as "post" | "patch" | "delete"](path);
    expect([404, 405]).toContain(reply.status);
    expect(await aged.total(path)).toBe(0);
  });
});
