/**
 * The cash flow through GET /api/cash-flow and GET /api/cash-flow/expected, against a few records with
 * known answers and today fixed on Nov 5, 2026, so the chart runs from Dec 2025 to Feb 2027, across the turn
 * of a year. In its own file, because routes.test.ts registers a cash of its own that would show here.
 */
import { describe, expect, it } from "vitest";

import { USER } from "../app.js";
import { emptyApp, type Body, type TestApp } from "../area-testing.js";
import { addDays, insert } from "../common.js";
import { billNumberKey } from "../bills/tables.js";
import { allCash } from "../registry.js";
import { BILLS_CASH } from "../bills/cash.js";
import { CRM_CASH } from "../crm/cash.js";
import { INVOICES_CASH } from "../invoices/cash.js";

const CASH_FLOW = "/api/cash-flow";
const TODAY = "2026-11-05";
const TOMORROW = "2026-11-06";
const LISTED = ["2026-11", "2026-12", "2027-01", "2027-02"];
const SUMS = ["in_cents", "out_cents", "expected_in_cents", "expected_out_cents", "likely_cents"];
const COUNTS = ["in_count", "out_count", "expected_in_count", "expected_out_count", "likely_count"];
// $1 trillion in cents: the most a bill's amount can be, and its tax.
const A_TRILLION_IN_CENTS = 100_000_000_000_000;
const DUE = "2026-12-10";

type Group = "coming_in" | "going_out" | "likely_deals";

/** A customer with a won deal to invoice, and a supplier, with records put straight in the database. */
class Books {
  readonly t: TestApp = emptyApp();
  readonly customer = this.t.make.organization("Harbor & Pine");
  readonly supplier = this.t.make.organization("Northwind Software");
  readonly won = this.t.make.deal("Annual support", {
    stage: "won",
    close_date: "2026-01-01",
    organization_id: this.customer,
  });
  private made = 0;

  constructor() {
    this.on(TODAY);
  }

  on(day: string): void {
    this.t.clock.day = day;
  }

  private number(): number {
    this.made += 1;
    return this.made;
  }

  invoice(cents: number, due: string, options: { customer?: number; status?: string } = {}): number {
    return this.t.make.invoice(this.won, {
      status: options.status ?? "issued",
      number: `INV-${String(this.number()).padStart(4, "0")}`,
      organization_id: options.customer ?? this.customer,
      issue_date: addDays(due, -30),
      due_date: due,
      subtotal_cents: cents,
      tax_cents: 0,
      total_cents: cents,
    });
  }

  pay(invoice: number, cents: number, on: string): void {
    this.t.make.payment(invoice, cents, on);
  }

  bill(amount: number, due: string, options: { tax?: number; paidOn?: string } = {}): number {
    const number = `B-${this.number()}`;
    const paidOn = options.paidOn ?? null;
    return insertBill(this.t, this.supplier, number, {
      bill_date: addDays(paidOn !== null && paidOn < due ? paidOn : due, -30),
      due_date: due,
      amount_cents: amount,
      tax_cents: options.tax ?? 0,
      paid_on: paidOn,
    });
  }

  deal(close: string, options: { value?: number; probability?: number; stage?: string } = {}): number {
    return this.t.make.deal(`Deal ${this.number()}`, {
      stage: options.stage ?? "proposal",
      value: options.value ?? 10_000,
      probability: options.probability ?? 50,
      close_date: close,
      organization_id: this.customer,
    });
  }

  async opening(cents: number, on: string): Promise<void> {
    const reply = await this.t.patch("/api/settings", {
      company_name: "Plainsong Systems",
      opening_balance_cents: cents,
      opening_balance_on: on,
    });
    expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  }

  async flow(): Promise<Body> {
    const reply = await this.t.get(CASH_FLOW);
    expect(reply.status, JSON.stringify(reply.body)).toBe(200);
    return reply.body;
  }

  async month(key: string, flow?: Body): Promise<Body> {
    const months = ((flow ?? (await this.flow())).months as Body[]).filter((month) => month.month === key);
    expect(months).toHaveLength(1);
    return months[0]!;
  }

  async listed(key: string): Promise<Body> {
    const reply = await this.t.get(`${CASH_FLOW}/expected?month=${key}`);
    expect(reply.status, JSON.stringify(reply.body)).toBe(200);
    return reply.body;
  }

  /** The one item for this record, from whichever month it's expected in. */
  async landing(record: number, group: Group = "coming_in"): Promise<Body> {
    const found: Body[] = [];
    for (const key of LISTED) {
      for (const item of ((await this.listed(key))[group] as Body).items as Body[]) {
        if (item.id === record) found.push(item);
      }
    }
    expect(found).toHaveLength(1);
    return found[0]!;
  }
}

function insertBill(t: TestApp, supplier: number, number: string, values: Body): number {
  return insert(t.database, "bills", {
    organization_id: supplier,
    bill_number: number,
    bill_number_key: billNumberKey(number),
    category: "software",
    created_by: USER.id,
    updated_by: USER.id,
    created_at: "2026-10-31 15:00:00.000000",
    updated_at: "2026-10-31 15:00:00.000000",
    ...values,
  });
}

const moved = (month: Body) => [month.in_cents, month.in_count, month.out_cents, month.out_count];
const stillExpected = (month: Body) => [
  month.expected_in_cents,
  month.expected_in_count,
  month.expected_out_cents,
  month.expected_out_count,
];
const balances = (flow: Body) => (flow.months as Body[]).map((month) => month.balance_cents);
const monthsOf = (flow: Body) => flow.months as Body[];
const sum = (values: number[]) => values.reduce((total, each) => total + each, 0);

/** A fully paid invoice for the customer for each, cleared that many days after its due date, or before it. */
function paidOff(books: Books, customer: number, ...daysLate: number[]): void {
  for (const late of daysLate) {
    const due = "2026-06-01";
    const invoice = books.invoice(10_000, due, { customer });
    books.pay(invoice, 10_000, addDays(due, late));
  }
}

describe("the cash flow's months (Y1)", () => {
  it("test_the_chart_covers_the_last_12_months_then_the_3_after_this_one", async () => {
    const months = monthsOf(await new Books().flow());
    expect(months.map((month) => month.month)).toEqual([
      "2025-12",
      ...Array.from({ length: 12 }, (_, index) => `2026-${String(index + 1).padStart(2, "0")}`),
      "2027-01",
      "2027-02",
    ]);
    expect(months.map((month) => month.kind)).toEqual([
      ...Array(11).fill("past"),
      "current",
      ...Array(3).fill("forecast"),
    ]);
    expect([0, 6, 12].map((index) => [months[index]!.label, months[index]!.year])).toEqual([
      ["Dec", 2025],
      ["Jun", 2026],
      ["Dec", 2026],
    ]);
    expect([months.at(-1)!.label, months.at(-1)!.year]).toEqual(["Feb", 2027]);
  });

  it("test_with_nothing_anywhere_every_figure_is_zero_and_there_is_no_balance", async () => {
    const flow = await new Books().flow();
    expect(flow.today).toBe("2026-11-05");
    expect(["opening", "cash_today", "forecast_end", "forecast_end_with_deals"].map((name) => flow[name])).toEqual(
      Array(4).fill(null),
    );
    for (const month of monthsOf(flow)) {
      expect(SUMS.map((name) => month[name])).toEqual(Array(5).fill("0"));
      expect(COUNTS.map((name) => month[name])).toEqual(Array(5).fill(0));
      expect([month.balance_cents, month.balance_with_deals_cents]).toEqual([null, null]);
    }
  });

  it("test_each_past_months_money_in_and_out_are_its_payments_and_paid_bills_to_the_cent", async () => {
    // By the day each was paid, at the months' first and last days, with tax (Y2).
    const books = new Books();
    const invoice = books.invoice(1_000_000, "2025-11-01");
    books.pay(invoice, 1_001, "2025-11-30");
    books.pay(invoice, 12_345, "2025-12-01");
    books.pay(invoice, 67_890, "2026-03-31");
    books.pay(invoice, 10, "2026-03-31");
    books.pay(invoice, 99, "2026-04-01");
    books.bill(50_000, "2026-02-28", { tax: 4_438, paidOn: "2026-02-28" });
    books.bill(1, "2026-03-15", { paidOn: "2026-03-01" });
    books.bill(70_000, "2026-03-15");
    const flow = await books.flow();
    expect(moved(await books.month("2025-12", flow))).toEqual(["12345", 1, "0", 0]);
    expect(moved(await books.month("2026-02", flow))).toEqual(["0", 0, "54438", 1]);
    expect(moved(await books.month("2026-03", flow))).toEqual(["67900", 2, "1", 1]);
    expect(moved(await books.month("2026-04", flow))).toEqual(["99", 1, "0", 0]);
    expect(sum(monthsOf(flow).map((month) => Number(month.in_cents)))).toBe(12_345 + 67_890 + 10 + 99);
    expect(sum(monthsOf(flow).map((month) => Number(month.out_cents)))).toBe(54_438 + 1);
  });

  it("test_this_month_shows_what_moved_so_far_apart_from_whats_still_expected", async () => {
    // So far up to today, and expected from tomorrow to the month's end (Y3).
    const books = new Books();
    const invoice = books.invoice(300_000, "2026-11-20");
    books.pay(invoice, 100_000, "2026-11-01");
    books.pay(invoice, 50_000, TODAY);
    books.bill(20_000, "2026-11-03", { paidOn: TODAY });
    books.bill(30_000, "2026-11-25");
    const november = await books.month("2026-11");
    expect(november.kind).toBe("current");
    expect(moved(november)).toEqual(["150000", 2, "20000", 1]);
    expect(stillExpected(november)).toEqual(["150000", 1, "30000", 1]);
  });

  it("test_on_a_months_last_day_nothing_more_is_expected_in_it", async () => {
    const books = new Books();
    books.on("2026-11-30");
    books.invoice(10_000, "2026-11-30");
    books.bill(2_000, "2026-11-30");
    const flow = await books.flow();
    expect(stillExpected(await books.month("2026-11", flow))).toEqual(["0", 0, "0", 0]);
    expect(stillExpected(await books.month("2026-12", flow))).toEqual(["10000", 1, "2000", 1]);
  });

  it("test_a_payment_dated_after_today_which_the_saves_refuse_moves_nothing", async () => {
    const books = new Books();
    const invoice = books.invoice(10_000, "2026-12-01");
    books.pay(invoice, 4_000, TOMORROW);
    expect(moved(await books.month("2026-11"))).toEqual(["0", 0, "0", 0]);
  });
});

describe("where each open invoice lands (Y5, Y6)", () => {
  // due next week, due today, due yesterday, three months overdue, on the forecast's last day
  it.each([
    ["2026-11-12", "2026-11-12"],
    [TODAY, TOMORROW],
    ["2026-11-04", TOMORROW],
    ["2026-08-05", TOMORROW],
    ["2027-02-28", "2027-02-28"],
  ])("test_with_no_payment_history_anywhere_an_invoice_is_expected_on_its_due_date_or_tomorrow", async (due, lands) => {
    const books = new Books();
    const invoice = books.invoice(10_000, due);
    expect(await books.landing(invoice)).toEqual({
      id: invoice,
      name: "INV-0001",
      organization: "Harbor & Pine",
      due_on: due,
      expected_on: lands,
      cents: "10000",
      days_paid_late: 0,
    });
  });

  // a late payer, an early payer counts as 0, 2.5 rounds up, 2.4 rounds down, early never below 0
  it.each([
    [[6], 6],
    [[-10], 0],
    [[2, 3], 3],
    [[2, 2, 3, 3, 2], 2],
    [[-4, 5], 3],
  ])("test_an_invoice_is_expected_its_customers_average_days_late_after_its_due_date", async (history, average) => {
    const books = new Books();
    paidOff(books, books.customer, ...history);
    const invoice = books.invoice(5_000, DUE);
    const item = await books.landing(invoice);
    expect([item.expected_on, item.days_paid_late]).toEqual([addDays(DUE, average), average]);
  });

  it("test_the_payment_that_cleared_an_invoice_is_the_one_its_days_late_count_to", async () => {
    const books = new Books();
    const due = "2026-06-01";
    const paid = books.invoice(10_000, due);
    books.pay(paid, 6_000, addDays(due, -10));
    books.pay(paid, 4_000, addDays(due, 4));
    expect((await books.landing(books.invoice(5_000, DUE))).days_paid_late).toBe(4);
  });

  it("test_a_part_paid_invoice_counts_for_whats_owed_but_not_toward_the_average", async () => {
    const books = new Books();
    paidOff(books, books.customer, 2);
    const partPaid = books.invoice(10_000, "2026-09-01");
    books.pay(partPaid, 3_000, "2026-10-01");
    const item = await books.landing(partPaid);
    expect([item.cents, item.expected_on, item.days_paid_late]).toEqual(["7000", TOMORROW, 2]);
    expect((await books.landing(books.invoice(5_000, DUE))).expected_on).toBe("2026-12-12");
  });

  it("test_a_customer_with_no_fully_paid_invoice_takes_the_average_over_every_one", async () => {
    // Each fully paid invoice counts once: (2 + 3 + 7) / 3 is 4, where the customers' averages would give 5.
    const books = new Books();
    const other = books.t.make.organization("Bright Lane");
    const fresh = books.t.make.organization("Copper Field");
    paidOff(books, books.customer, 2, 3);
    paidOff(books, other, 7);
    const invoice = books.invoice(5_000, DUE, { customer: fresh });
    const item = await books.landing(invoice);
    expect([item.organization, item.expected_on, item.days_paid_late]).toEqual(["Copper Field", "2026-12-14", 4]);
  });

  it("test_drafts_and_void_invoices_are_never_expected_nor_counted_toward_an_average", async () => {
    const books = new Books();
    paidOff(books, books.customer, 2);
    const voided = books.invoice(10_000, "2026-06-01", { status: "void" });
    books.pay(voided, 10_000, "2026-06-21");
    books.invoice(20_000, "2026-12-01", { status: "void" });
    books.invoice(40_000, "2026-12-01", { status: "draft" });
    const invoice = books.invoice(5_000, DUE);
    expect((await books.landing(invoice)).days_paid_late).toBe(2);
    expect(sum(monthsOf(await books.flow()).map((month) => Number(month.expected_in_cents)))).toBe(5_000);
  });
});

describe("where each unpaid bill lands (Y7, Y8)", () => {
  // due next month, due today, overdue
  it.each([
    ["2026-12-03", "2026-12-03"],
    [TODAY, TOMORROW],
    ["2026-09-01", TOMORROW],
  ])("test_an_unpaid_bill_is_expected_on_its_due_date_or_tomorrow_at_its_total", async (due, lands) => {
    const books = new Books();
    const bill = books.bill(10_000, due, { tax: 888 });
    expect(await books.landing(bill, "going_out")).toEqual({
      id: bill,
      name: "B-1",
      organization: "Northwind Software",
      due_on: due,
      expected_on: lands,
      cents: "10888",
      days_paid_late: null,
    });
  });

  it("test_a_paid_bill_is_never_expected", async () => {
    const books = new Books();
    books.bill(10_000, "2026-12-03", { paidOn: TODAY });
    expect(monthsOf(await books.flow()).every((month) => month.expected_out_cents === "0")).toBe(true);
  });

  it("test_anything_expected_after_the_third_forecast_month_is_left_out", async () => {
    const books = new Books();
    books.invoice(1_000, "2027-02-28");
    books.invoice(2_000, "2027-03-01");
    books.bill(300, "2027-02-28");
    books.bill(400, "2027-03-01");
    const flow = await books.flow();
    expect(stillExpected(await books.month("2027-02", flow))).toEqual(["1000", 1, "300", 1]);
    expect(sum(monthsOf(flow).map((month) => Number(month.expected_in_cents) + Number(month.expected_out_cents)))).toBe(
      1_300,
    );
  });
});

describe("the cash balance (Y9 to Y12, Y16)", () => {
  it("test_the_balance_counts_from_the_opening_balances_date_including_that_days_money", async () => {
    const books = new Books();
    const invoice = books.invoice(1_000_000, "2026-01-01");
    books.pay(invoice, 1_000, "2026-03-09");
    books.pay(invoice, 20_000, "2026-03-10");
    books.bill(5_000, "2026-04-01", { paidOn: "2026-04-02" });
    await books.opening(100_000, "2026-03-10");
    const flow = await books.flow();
    expect(flow.opening).toEqual({ balance_cents: "100000", on: "2026-03-10" });
    expect((await books.month("2026-03", flow)).in_cents).toBe("21000");
    // What's still owed is overdue, so it's expected tomorrow.
    expect(balances(flow)).toEqual([
      ...Array(3).fill(null),
      "120000",
      ...Array(7).fill("115000"),
      ...Array(4).fill("1094000"),
    ]);
    expect([flow.cash_today, flow.forecast_end]).toEqual(["115000", "1094000"]);
    expect(monthsOf(flow).map((month) => month.balance_with_deals_cents)).toEqual(balances(flow));
    expect(flow.forecast_end_with_deals).toBe("1094000");
  });

  it("test_an_opening_balance_before_the_chart_gives_all_15_months_a_balance", async () => {
    const books = new Books();
    const invoice = books.invoice(50_000, "2025-06-01");
    books.pay(invoice, 1_000, "2025-05-31");
    books.pay(invoice, 49_000, "2025-07-01");
    await books.opening(10_000, "2025-06-01");
    const flow = await books.flow();
    expect(balances(flow)).toEqual(Array(15).fill("59000"));
    expect(flow.cash_today).toBe("59000");
  });

  it("test_an_opening_balance_this_month_starts_the_balance_this_month", async () => {
    const books = new Books();
    await books.opening(10_000, "2026-11-02");
    expect(balances(await books.flow())).toEqual([...Array(11).fill(null), ...Array(4).fill("10000")]);
  });

  it("test_the_balance_can_go_below_zero", async () => {
    const books = new Books();
    await books.opening(1_000, "2026-10-01");
    books.bill(424_000, "2026-10-15", { tax: 1_000, paidOn: "2026-10-20" });
    books.bill(500, "2026-12-01");
    const flow = await books.flow();
    expect(balances(flow).slice(-5)).toEqual(["-424000", "-424000", "-424500", "-424500", "-424500"]);
    expect([flow.cash_today, flow.forecast_end]).toEqual(["-424000", "-424500"]);
  });

  it("test_cash_today_counts_up_to_and_including_today", async () => {
    const books = new Books();
    const invoice = books.invoice(100_000, "2026-11-30");
    books.pay(invoice, 25_000, TODAY);
    await books.opening(0, "2026-01-01");
    const flow = await books.flow();
    expect([flow.cash_today, flow.forecast_end]).toEqual(["25000", "100000"]);
  });
});

describe("the likely deals (Y13, Y14)", () => {
  it("test_a_likely_deal_is_its_expected_revenue_on_its_close_date_plus_the_payment_terms", async () => {
    // $1,010 at 5% is $50.50, which rounds up to $51, and the default terms are 30 days.
    const books = new Books();
    const deal = books.deal("2026-11-20", { value: 1_010, probability: 5 });
    expect(await books.landing(deal, "likely_deals")).toEqual({
      id: deal,
      name: "Deal 1",
      organization: "Harbor & Pine",
      due_on: "2026-11-20",
      expected_on: "2026-12-20",
      cents: "5100",
      days_paid_late: null,
    });
  });

  it("test_a_likely_deal_takes_the_payment_terms_in_the_settings", async () => {
    const books = new Books();
    const saved = await books.t.patch("/api/settings", { company_name: "Plainsong Systems", payment_terms_days: 0 });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const deal = books.deal("2026-11-20");
    expect((await books.landing(deal, "likely_deals")).expected_on).toBe("2026-11-20");
  });

  it("test_a_late_deal_lands_tomorrow_and_closed_deals_and_one_past_the_forecast_are_left_out", async () => {
    const books = new Books();
    const late = books.deal("2026-09-01", { value: 2_000, probability: 40 });
    books.deal("2027-02-01");
    books.deal("2026-12-01", { stage: "won", probability: 100 });
    books.deal("2026-12-01", { stage: "lost", probability: 0 });
    expect((await books.landing(late, "likely_deals")).expected_on).toBe(TOMORROW);
    const flow = await books.flow();
    expect(
      monthsOf(flow)
        .map((month) => [month.likely_cents, month.likely_count])
        .slice(-4),
    ).toEqual([
      ["80000", 1],
      ["0", 0],
      ["0", 0],
      ["0", 0],
    ]);
  });

  it.each(["9999-12-01", "9999-12-02", "9999-12-31"])(
    "test_a_deal_closing_at_the_end_of_the_calendar_is_left_out_and_both_routes_still_answer",
    async (close) => {
      // The CRM saves any date, and Dec 1, 9999 is the last one the default 30 days' terms can be added to.
      const books = new Books();
      const near = books.deal("2026-12-01", { value: 2_000, probability: 40 });
      const far = books.deal("2026-12-01");
      const saved = await books.t.patch(`/api/deals/${far}`, { close_date: close });
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
      expect(
        monthsOf(await books.flow())
          .map((month) => month.likely_cents)
          .slice(-4),
      ).toEqual(["0", "80000", "0", "0"]);
      const ids: unknown[] = [];
      for (const key of LISTED) {
        for (const item of ((await books.listed(key)).likely_deals as Body).items as Body[]) ids.push(item.id);
      }
      expect(ids).toEqual([near]);
    },
  );

  it("test_likely_deals_never_change_the_forecast", async () => {
    // The balances with them are added up beside the forecast's, never into it (Y14).
    const books = new Books();
    await books.opening(500_000, "2026-01-01");
    books.invoice(70_000, "2026-12-15");
    books.bill(30_000, "2027-01-10");
    const without = await books.flow();
    books.deal("2026-10-01", { value: 10_000, probability: 70 });
    books.deal("2026-11-20", { value: 40_000, probability: 50 });
    books.deal("2026-12-20", { value: 1_000, probability: 10 });
    const withDeals = await books.flow();
    const likely = new Set(["likely_cents", "likely_count", "balance_with_deals_cents"]);
    const forecast = (month: Body) => Object.fromEntries(Object.entries(month).filter(([name]) => !likely.has(name)));
    expect(monthsOf(withDeals).map(forecast)).toEqual(monthsOf(without).map(forecast));
    expect(withDeals.forecast_end).toBe(without.forecast_end);
    expect(withDeals.forecast_end).toBe("540000");
    expect(balances(withDeals).slice(-5)).toEqual(["500000", "500000", "570000", "540000", "540000"]);
    // $7,000 tomorrow, then $20,000 in December and $100 in January.
    expect(
      monthsOf(withDeals)
        .map((month) => month.balance_with_deals_cents)
        .slice(-5),
    ).toEqual(["500000", "1200000", "3270000", "3250000", "3250000"]);
    expect(withDeals.forecast_end_with_deals).toBe("3250000");
  });
});

describe("a month's list (Y17)", () => {
  it("test_each_months_list_holds_what_its_bars_hold_in_expected_date_order", async () => {
    const books = new Books();
    const first = books.invoice(1_000, "2026-12-20");
    const second = books.invoice(2_000, "2026-12-03");
    const third = books.invoice(3_000, "2026-12-20");
    books.invoice(4_000, "2026-11-01");
    books.bill(500, "2027-01-31");
    books.bill(600, "2027-01-02");
    books.deal("2027-01-10");
    const flow = await books.flow();
    for (const key of LISTED) {
      const [listed, month] = [await books.listed(key), await books.month(key, flow)];
      expect(listed.month).toBe(key);
      for (const [group, prefix] of [
        ["coming_in", "expected_in"],
        ["going_out", "expected_out"],
        ["likely_deals", "likely"],
      ] as const) {
        const items = (listed[group] as Body).items as Body[];
        expect((listed[group] as Body).total_cents).toBe(month[`${prefix}_cents`]);
        expect(sum(items.map((item) => Number(item.cents)))).toBe(Number(month[`${prefix}_cents`]));
        expect(items).toHaveLength(month[`${prefix}_count`] as number);
        const dates = items.map((item) => item.expected_on as string);
        expect(dates).toEqual([...dates].sort());
      }
    }
    const december = ((await books.listed("2026-12")).coming_in as Body).items as Body[];
    expect(december.map((item) => item.id)).toEqual([second, first, third]);
    const january = ((await books.listed("2027-01")).going_out as Body).items as Body[];
    expect(january.map((item) => item.name)).toEqual(["B-6", "B-5"]);
  });

  // A past month's money has already moved, so it has no list.
  it.each(["2026-10", "2025-12", "2027-03", "2030-01"])(
    "test_a_month_other_than_this_one_and_the_three_after_it_is_missing",
    async (month) => {
      const books = new Books();
      expect((await books.t.get(`${CASH_FLOW}/expected?month=${month}`)).status).toBe(404);
    },
  );

  it.each(["2026-13", "2026-00", "abc", "2026-1", "202612", ""])(
    "test_a_value_that_isnt_a_month_is_refused",
    async (month) => {
      const books = new Books();
      const reply = await books.t.get(`${CASH_FLOW}/expected?month=${month}`);
      expect(reply.status).toBe(422);
      expect(reply.body.fields).toEqual({ month: "Choose a month, such as 2026-12" });
    },
  );

  it("test_a_list_asked_for_with_no_month_is_refused", async () => {
    const reply = await new Books().t.get(`${CASH_FLOW}/expected`);
    expect([reply.status, reply.body.fields]).toEqual([422, { month: "Choose a month, such as 2026-12" }]);
  });
});

describe("exact figures, and nothing stored (Y19, Y20)", () => {
  it("test_sums_past_2_to_the_53_cents_are_sent_as_exact_digits", async () => {
    // 46 bills at the largest total pass 2^53 cents, where a browser's numbers stop being exact.
    const books = new Books();
    const amounts = [...Array(46).fill([A_TRILLION_IN_CENTS, A_TRILLION_IN_CENTS]), [1, 0]] as [number, number][];
    amounts.forEach(([amount, tax], number) => {
      insertBill(books.t, books.supplier, `BIG-${number}`, {
        amount_cents: amount,
        tax_cents: tax,
        bill_date: "2026-11-01",
        due_date: "2026-12-01",
      });
    });
    await books.opening(0, TODAY);
    const exact = "9200000000000001";
    expect(BigInt(exact)).toBeGreaterThan(2n ** 53n);
    const flow = await books.flow();
    expect((await books.month("2026-12", flow)).expected_out_cents).toBe(exact);
    expect(((await books.listed("2026-12")).going_out as Body).total_cents).toBe(exact);
    expect(flow.forecast_end).toBe(`-${exact}`);
  });

  it("test_neither_route_writes_anything", async () => {
    const books = new Books();
    await books.opening(10_000, "2026-01-01");
    books.invoice(1_000, "2026-12-01");
    const changes = () => (books.t.database.prepare("SELECT total_changes() AS n").get() as { n: number }).n;
    const before = changes();
    await books.flow();
    await books.listed("2026-12");
    expect(changes()).toBe(before);
  });

  it("test_the_areas_give_the_cash_flow_their_money", () => {
    // Without checking they're the only ones, so a later area can join them.
    emptyApp();
    const given = allCash();
    expect(given).toContain(INVOICES_CASH);
    expect(INVOICES_CASH.flow).toBe("in");
    expect(given).toContain(BILLS_CASH);
    expect(BILLS_CASH.flow).toBe("out");
    expect(given).toContain(CRM_CASH);
    expect(CRM_CASH.flow).toBe("likely");
    expect(CRM_CASH.moved).toBeUndefined();
  });
});
