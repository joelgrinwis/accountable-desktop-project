/**
 * The Money section's figures against a few bills with known answers, with today fixed (E20 to E23).
 *
 * The edges are where a figure goes wrong: a bill due today is in the 30 days and isn't overdue, one due
 * yesterday is overdue, the 30th day on is in and the 31st isn't, paid bills count in spending but not in
 * what we owe, tax counts everywhere, and a bill dated in a later month isn't on the chart. Every sum comes
 * as digits, because it can pass what a JavaScript number holds exactly.
 */
import { describe, expect, it } from "vitest";

import { TODAY, emptyApp, type Body, type TestApp } from "../area-testing.js";
import { makeBill } from "./testing.js";

const MONEY = "/api/bills/dashboard";
const NOTHING = Object.fromEntries(
  ["software", "contractors", "travel", "office", "marketing", "other"].map((name) => [name, "0"]),
);

async function money(t: TestApp): Promise<Body> {
  const reply = await t.get(MONEY);
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  return reply.body;
}

/** A new app with the supplier "Northwind Software". */
function started(): { t: TestApp; northwind: number } {
  const t = emptyApp();
  return { t, northwind: t.make.organization("Northwind Software") };
}

describe("the Money section's figures (E20 to E23)", () => {
  it("test_with_no_bills_every_figure_is_zero", async () => {
    const reply = await money(emptyApp());
    expect(reply.today).toBe("2026-10-31");
    expect(reply.owed).toEqual({ total_cents: "0", count: 0 });
    expect(reply.overdue).toEqual({ total_cents: "0", count: 0 });
    expect(reply.due).toEqual({ total_cents: "0", count: 0, bills: [] });
    const months = reply.months as Body[];
    expect(months.map((month) => [month.month, month.label])).toEqual([
      ["2025-11", "Nov"],
      ["2025-12", "Dec"],
      ["2026-01", "Jan"],
      ["2026-02", "Feb"],
      ["2026-03", "Mar"],
      ["2026-04", "Apr"],
      ["2026-05", "May"],
      ["2026-06", "Jun"],
      ["2026-07", "Jul"],
      ["2026-08", "Aug"],
      ["2026-09", "Sep"],
      ["2026-10", "Oct"],
    ]);
    expect(months.every((month) => month.total_cents === "0" && isNothing(month.categories))).toBe(true);
  });

  it("test_what_we_owe_overdue_and_due_against_bills_on_each_edge", async () => {
    // Today is Oct 31, 2026, so the 30 days run to Nov 30.
    const { t, northwind } = started();
    makeBill(t, northwind, "A", {
      bill_date: "2026-10-01",
      due_date: "2026-10-30",
      amount_cents: 10000,
      tax_cents: 800,
    });
    const dueToday = makeBill(t, northwind, "B", { due_date: TODAY, amount_cents: 20000 });
    const lastDay = makeBill(t, northwind, "C", {
      due_date: "2026-11-30",
      amount_cents: 30000,
      tax_cents: 2500,
      category: "travel",
    });
    makeBill(t, northwind, "D", { due_date: "2026-12-01", amount_cents: 40000 });
    makeBill(t, northwind, "E", { due_date: "2026-11-05", amount_cents: 50000, paid_on: "2026-10-31" });
    makeBill(t, northwind, "F", {
      bill_date: "2026-11-02",
      due_date: "2026-12-02",
      amount_cents: 60000,
      tax_cents: 100,
    });
    makeBill(t, t.make.organization("Kingsgate Properties"), "KP-1", {
      bill_date: "2026-06-01",
      due_date: "2026-07-01",
      amount_cents: 5,
      category: "office",
    });

    const reply = await money(t);
    const owed = 10800 + 20000 + 32500 + 40000 + 60100 + 5;
    expect(reply.owed).toEqual({ total_cents: String(owed), count: 6 });
    expect(reply.overdue).toEqual({ total_cents: String(10800 + 5), count: 2 });
    expect(reply.due).toEqual({
      total_cents: String(20000 + 32500),
      count: 2,
      bills: [
        {
          id: dueToday,
          supplier: "Northwind Software",
          bill_number: "B",
          due_date: "2026-10-31",
          category: "software",
          total_cents: 20000,
        },
        {
          id: lastDay,
          supplier: "Northwind Software",
          bill_number: "C",
          due_date: "2026-11-30",
          category: "travel",
          total_cents: 32500,
        },
      ],
    });
  });

  it("test_a_bill_due_today_turns_overdue_the_next_day", async () => {
    const { t, northwind } = started();
    makeBill(t, northwind, undefined, { due_date: TODAY, amount_cents: 1000 });
    expect(((await money(t)).overdue as Body).count).toBe(0);
    t.clock.day = "2026-11-01";
    const reply = await money(t);
    expect(reply.today).toBe("2026-11-01");
    expect(reply.overdue).toEqual({ total_cents: "1000", count: 1 });
    expect((reply.due as Body).count).toBe(0);
  });

  it("test_the_due_bills_come_in_due_date_order", async () => {
    const { t, northwind } = started();
    const later = makeBill(t, northwind, "1", { due_date: "2026-11-20" });
    const sooner = makeBill(t, northwind, "2", { due_date: "2026-11-02" });
    const tie = makeBill(t, northwind, "3", { due_date: "2026-11-20" });
    const due = (await money(t)).due as { bills: Body[] };
    expect(due.bills.map((bill) => bill.id)).toEqual([sooner, later, tie]);
  });

  it("test_marking_a_bill_paid_takes_it_out_of_what_we_owe", async () => {
    const { t, northwind } = started();
    const bill = makeBill(t, northwind, undefined, {
      due_date: "2026-10-20",
      bill_date: "2026-09-20",
      amount_cents: 1000,
    });
    expect(((await money(t)).overdue as Body).count).toBe(1);
    await t.patch(`/api/bills/${bill}`, { paid_on: "2026-10-30" });
    const reply = await money(t);
    expect([reply.owed, reply.overdue]).toEqual([
      { total_cents: "0", count: 0 },
      { total_cents: "0", count: 0 },
    ]);
  });

  it("test_spending_puts_each_bill_in_its_bill_dates_month_paid_or_not_across_a_year", async () => {
    const { t, northwind } = started();
    t.clock.day = "2027-01-15";
    const dated: [string, string, number, number, string | null][] = [
      ["2026-01-31", "software", 999, 0, null], // Before the 12 months.
      ["2026-02-01", "software", 1000, 100, null],
      ["2026-02-28", "marketing", 500, 0, "2026-03-01"],
      ["2026-12-31", "contractors", 5000, 0, "2027-01-02"],
      ["2027-01-01", "travel", 2000, 160, null],
      ["2027-01-20", "office", 300, 0, null], // Later this month still counts in it.
      ["2027-02-01", "other", 777, 0, null], // A later month isn't on the chart yet.
    ];
    dated.forEach(([billDate, category, amount, tax, paidOn], number) => {
      makeBill(t, northwind, String(number), {
        bill_date: billDate,
        due_date: billDate,
        category,
        amount_cents: amount,
        tax_cents: tax,
        paid_on: paidOn,
      });
    });

    const months = Object.fromEntries(((await money(t)).months as Body[]).map((month) => [month.month, month]));
    expect(Object.keys(months)).toEqual([
      ...Array.from({ length: 11 }, (_, index) => `2026-${String(index + 2).padStart(2, "0")}`),
      "2027-01",
    ]);
    expect(months["2026-02"]).toEqual({
      month: "2026-02",
      label: "Feb",
      total_cents: "1600",
      categories: { ...NOTHING, software: "1100", marketing: "500" },
    });
    expect((months["2026-12"] as Body).categories).toEqual({ ...NOTHING, contractors: "5000" });
    expect(months["2027-01"]).toEqual({
      month: "2027-01",
      label: "Jan",
      total_cents: "2460",
      categories: { ...NOTHING, travel: "2160", office: "300" },
    });
    const empty = Object.keys(months).filter((key) => (months[key] as Body).total_cents === "0");
    expect(empty).toEqual(Object.keys(months).filter((key) => !["2026-02", "2026-12", "2027-01"].includes(key)));
    expect(empty.every((key) => isNothing((months[key] as Body).categories))).toBe(true);
  });

  it("test_the_categories_come_in_their_order", async () => {
    const months = (await money(emptyApp())).months as Body[];
    expect(Object.keys(months.at(-1)!.categories as Body)).toEqual(Object.keys(NOTHING));
  });

  it("test_sums_past_what_a_browser_number_holds_come_exact_to_the_cent", async () => {
    // 46 bills at the most an amount and its tax can each be, and one for a cent, pass 2**53 cents.
    const { t, northwind } = started();
    const most = 100_000_000_000_000;
    for (let number = 0; number < 46; number++) {
      makeBill(t, northwind, `BIG-${number}`, {
        bill_date: "2026-10-01",
        due_date: "2026-10-30",
        amount_cents: most,
        tax_cents: most,
      });
    }
    makeBill(t, northwind, "CENT", { bill_date: "2026-10-01", due_date: "2026-10-30", amount_cents: 1 });

    const reply = await money(t);
    const exact = "9200000000000001";
    expect(BigInt(exact)).toBeGreaterThan(2n ** 53n);
    expect(reply.owed).toEqual({ total_cents: exact, count: 47 });
    expect(reply.overdue).toEqual({ total_cents: exact, count: 47 });
    const october = (reply.months as Body[]).at(-1)!;
    expect([october.month, october.total_cents, (october.categories as Body).software]).toEqual([
      "2026-10",
      exact,
      exact,
    ]);
  });
});

function isNothing(categories: unknown): boolean {
  return JSON.stringify(categories) === JSON.stringify(NOTHING);
}
