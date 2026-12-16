import { describe, expect, it } from "vitest";

import { addDays } from "../common.js";
import { MAX_TOTAL_CENTS } from "../company/tax.js";
import { emptyApp, TODAY, type Body, type TestApp } from "../area-testing.js";

const MONEY = "/api/invoices/money";
const MONTHS = ["Nov", "Dec", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct"];
let counter = 0;

function issued(t: TestApp, deal: number, total: number, due: string, values: Body = {}): number {
  return t.make.invoice(deal, {
    status: "issued",
    number: `INV-${String(++counter).padStart(4, "0")}`,
    issue_date: addDays(due, -30),
    due_date: due,
    subtotal_cents: total,
    tax_cents: 0,
    total_cents: total,
    ...values,
  });
}

const late = (days: number) => addDays(TODAY, -days);
const setup = () => {
  const t = emptyApp();
  return { t, deal: t.make.deal("Won", { stage: "won", close_date: TODAY }) };
};
const money = async (t: TestApp): Promise<Body> => (await t.get(MONEY)).body;
const groups = (reply: Body): Record<string, [unknown, unknown]> =>
  Object.fromEntries((reply.groups as Body[]).map((g) => [g.key, [g.cents, g.count]]));

describe("money", () => {
  it("test_an_empty_database_has_zeros_everywhere", async () => {
    const { t } = setup();
    const reply = await t.get(MONEY);
    expect(reply.status).toBe(200);
    expect(reply.body.owed).toEqual({ cents: "0", count: 0 });
    expect(reply.body.overdue).toEqual({ cents: "0", count: 0 });
    expect(groups(reply.body)).toEqual(
      Object.fromEntries(["not_due", "1_30", "31_60", "61_90", "over_90"].map((k) => [k, ["0", 0]])),
    );
    const payments = reply.body.payments as Body[];
    expect(payments.map((m) => m.label)).toEqual(MONTHS);
    expect(payments.every((m) => m.cents === "0" && m.count === 0)).toBe(true);
  });

  it("test_drafts_and_void_invoices_are_left_out", async () => {
    const { t, deal } = setup();
    t.make.invoice(deal);
    issued(t, deal, 50000, late(40), { status: "void" });
    issued(t, deal, 10000, late(-5));
    const reply = await money(t);
    expect(reply.owed).toEqual({ cents: "10000", count: 1 });
    expect(reply.overdue).toEqual({ cents: "0", count: 0 });
  });

  it("test_part_paid_counts_by_what_is_owed_and_paid_ones_not_at_all", async () => {
    const { t, deal } = setup();
    t.make.payment(issued(t, deal, 100000, late(10)), 30000, late(20));
    t.make.payment(issued(t, deal, 40000, late(10)), 40000, late(15));
    const reply = await money(t);
    expect(reply.owed).toEqual({ cents: "70000", count: 1 });
    expect(reply.overdue).toEqual({ cents: "70000", count: 1 });
    expect(groups(reply)["1_30"]).toEqual(["70000", 1]);
  });

  it("test_each_groups_edges", async () => {
    const { t, deal } = setup();
    for (const [days, cents] of [
      [-30, 1],
      [0, 2],
      [1, 4],
      [30, 8],
      [31, 16],
      [60, 32],
      [61, 64],
      [90, 128],
      [91, 256],
    ] as const)
      issued(t, deal, cents, late(days));
    const reply = await money(t);
    expect(groups(reply)).toEqual({
      not_due: ["3", 2],
      "1_30": ["12", 2],
      "31_60": ["48", 2],
      "61_90": ["192", 2],
      over_90: ["256", 1],
    });
    expect(reply.owed).toEqual({ cents: "511", count: 9 });
    expect(reply.overdue).toEqual({ cents: "508", count: 7 });
    expect((reply.groups as Body[]).map((g) => g.key)).toEqual(["not_due", "1_30", "31_60", "61_90", "over_90"]);
  });

  it("test_payments_by_month_across_the_turn_of_a_year_with_zeros_for_empty_months", async () => {
    const { t, deal } = setup();
    const invoice = issued(t, deal, 10 ** 9, late(0));
    for (const [paidOn, cents] of [
      ["2025-10-31", 1],
      ["2025-11-01", 10],
      ["2025-12-31", 20],
      ["2026-01-01", 40],
      ["2026-01-15", 80],
      [TODAY, 160],
    ] as const)
      t.make.payment(invoice, cents, paidOn);
    const months = (await money(t)).payments as Body[];
    expect(months.slice(0, 3).map((m) => m.month)).toEqual(["2025-11", "2025-12", "2026-01"]);
    const byLabel = Object.fromEntries(months.map((m) => [m.label, [m.cents, m.count]]));
    expect(byLabel).toEqual({
      ...Object.fromEntries(MONTHS.map((l) => [l, ["0", 0]])),
      Nov: ["10", 1],
      Dec: ["20", 1],
      Jan: ["120", 2],
      Oct: ["160", 1],
    });
  });

  it("test_the_figures_follow_today", async () => {
    const { t, deal } = setup();
    issued(t, deal, 500, TODAY);
    expect(groups(await money(t)).not_due).toEqual(["500", 1]);
    t.clock.day = addDays(TODAY, 1);
    expect(groups(await money(t))["1_30"]).toEqual(["500", 1]);
  });

  it("test_sums_past_what_a_browser_number_holds_come_exact_to_the_cent", async () => {
    const { t, deal } = setup();
    for (let n = 0; n < 46; n++) t.make.payment(issued(t, deal, MAX_TOTAL_CENTS, late(10)), 1, TODAY);
    issued(t, deal, 47, late(10));
    const reply = await money(t);
    const exact = "9200000000000001";
    expect(Number(exact)).toBeGreaterThan(2 ** 53);
    expect(reply.owed).toEqual({ cents: exact, count: 47 });
    expect(reply.overdue).toEqual({ cents: exact, count: 47 });
    expect(groups(reply)["1_30"]).toEqual([exact, 47]);
    const last = (reply.payments as Body[]).at(-1) as Body;
    expect([last.cents, last.count]).toEqual(["46", 46]);
  });

  it("test_money_is_reached_as_itself_and_not_as_an_invoices_id", async () => {
    const { t } = setup();
    expect((await t.get(MONEY)).status).toBe(200);
  });
});

describe("cash moved", () => {
  it("test_a_days_payments_past_what_a_number_holds_are_summed_exactly", async () => {
    const { moved } = await import("./cash.js");
    const { t, deal } = setup();
    for (let n = 0; n < 46; n++) t.make.payment(issued(t, deal, MAX_TOTAL_CENTS, late(10)), MAX_TOTAL_CENTS, TODAY);
    expect(moved(t.database, TODAY)).toEqual([{ on: TODAY, cents: BigInt(MAX_TOTAL_CENTS) * 46n, count: 46 }]);
  });
});
