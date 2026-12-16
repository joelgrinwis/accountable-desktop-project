/**
 * The Profit and loss page's two reads (X1 to X7, X13, X15 to X17), against a small dataset with known answers,
 * today fixed at 2026-10-31, and the sums checked against the entries read straight from the tables.
 */
import { describe, expect, it, vi } from "vitest";

import { NOW, emptyApp, type Body, type Reply, type TestApp } from "../area-testing.js";
import { makeBill } from "../bills/testing.js";
import { all } from "../sql.js";
import * as post from "./post.js";

const PAGE = "/api/books/profit-and-loss";
const ENTRIES = "/api/books/profit-and-loss/entries";
const CATEGORIES = ["software", "contractors", "travel", "office", "marketing", "other"];

/** What an entry's date and time are: the day it is dated, made now by the one user. */
const at = (on: string) => ({ now: NOW, on });

/**
 * Posted through the same code every save uses, with the records that two of the entries name.
 *
 * Jan 15: invoice 1, $1,000.00 and $100.00 tax. Feb 10: invoice 2, $500.00, then voided.
 * Feb 12: bill 1, $550.00 software, paid Mar 20. Feb 20: bill 2, $300.00 travel, then deleted.
 * Mar 5: bill 3, $200.00 office, changed to $250.00. Feb 25: bill 4, $100.00 software, whose date moved to Mar 10.
 * Mar 5: $600.00 of invoice 1 paid. Oct 31: invoice 3, $200.00 untaxed. Nov 1: bill 5, $5.00 other.
 */
function books(): TestApp {
  const t = emptyApp();
  const db = t.database;
  const deal = t.make.deal();
  const invoice1 = t.make.invoice(deal, { status: "issued", number: "INV-0001" });
  const invoice2 = t.make.invoice(deal, { status: "issued", number: "INV-0002" });
  const invoice3 = t.make.invoice(deal, { status: "issued", number: "INV-0003" });
  const supplier = t.make.organization("Northwind Software");
  const bill1 = makeBill(t, supplier, "8841");
  const bill3 = makeBill(t, supplier, "8843");
  const added = (billId: number, totalCents: number, category: string, day: string, event?: string) =>
    post.billAdded(db, { billId, totalCents, category, billNumber: "B-1", supplier: null, event, ...at(day) });
  const issued = (invoiceId: number, subtotalCents: number, taxCents: number, day: string) =>
    post.invoiceIssued(db, {
      invoiceId,
      subtotalCents,
      taxCents,
      totalCents: subtotalCents + taxCents,
      number: "INV-0001",
      ...at(day),
    });

  post.openingBalance(db, { cents: 1_000_000, ...at("2026-01-01") });
  issued(invoice1, 100_000, 10_000, "2026-01-15");
  issued(invoice2, 50_000, 0, "2026-02-10");
  post.reverse(db, post.invoiceSource(invoice2), { event: "invoice_voided", now: NOW });
  added(bill1, 55_000, "software", "2026-02-12");
  post.billPaid(db, { billId: bill1, totalCents: 55_000, billNumber: "B-1", ...at("2026-03-20") });
  added(902, 30_000, "travel", "2026-02-20");
  post.reverse(db, post.billSource(902), { event: "bill_deleted", now: NOW });
  added(bill3, 20_000, "office", "2026-03-05");
  post.reverse(db, post.billSource(bill3), { event: "bill_changed", now: NOW });
  added(bill3, 25_000, "office", "2026-03-05", "bill_changed");
  added(904, 10_000, "software", "2026-02-25");
  post.reverse(db, post.billSource(904), { event: "bill_changed", now: NOW });
  added(904, 10_000, "software", "2026-03-10", "bill_changed");
  post.paymentRecorded(db, {
    paymentId: 1,
    invoiceId: invoice1,
    cents: 60_000,
    number: "INV-0001",
    ...at("2026-03-05"),
  });
  issued(invoice3, 20_000, 0, "2026-10-31");
  added(905, 500, "other", "2026-11-01");
  return t;
}

async function page(t: TestApp, params: Record<string, string> = {}): Promise<Body> {
  const reply = await t.get(`${PAGE}?${new URLSearchParams(params)}`);
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  return reply.body;
}

const categories = (figures: Body): Record<string, number> =>
  Object.fromEntries((figures.categories as Body[]).map((each) => [each.category, Number(each.cents)]));

/** Revenue and each expense account over the entries dated in the range, read straight from the tables. */
function fromTheTables(t: TestApp, first: string, last: string): Record<string, number> {
  const found: Record<string, number> = { revenue: 0 };
  for (const name of CATEGORIES) found[name] = 0;
  const rows = all<{ account: string; debit_cents: number; credit_cents: number }>(
    t.database,
    `SELECT journal_lines.account, journal_lines.debit_cents, journal_lines.credit_cents FROM journal_lines
     JOIN journal_entries ON journal_entries.id = journal_lines.entry_id
     WHERE journal_entries.entry_date >= ? AND journal_entries.entry_date <= ?`,
    first,
    last,
  );
  for (const { account, debit_cents: debit, credit_cents: credit } of rows) {
    if (account === "revenue") found.revenue! += credit - debit;
    else if (account.startsWith("expense_")) found[account.slice("expense_".length)]! += debit - credit;
  }
  return found;
}

const cents = (figures: Body, ...keys: string[]) => keys.map((key) => Number(figures[key]));
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

async function entriesBehind(
  t: TestApp,
  figure: string,
  first: string,
  last: string,
  extra: Record<string, string> = {},
): Promise<Body> {
  const query = new URLSearchParams({ figure, from: first, to: last, ...extra });
  const reply = await t.get(`${ENTRIES}?${query}`);
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  return reply.body;
}

async function everyPage(t: TestApp, figure: string, first: string, last: string, size = 2) {
  const found: Body[] = [];
  let offset = 0;
  for (;;) {
    const reply = await entriesBehind(t, figure, first, last, { limit: String(size), offset: String(offset) });
    found.push(...(reply.entries as Body[]));
    offset += size;
    if (offset >= (reply.count as number)) return { reply, found };
  }
}

describe("the Profit and loss page's read (X1 to X7, X15 to X17)", () => {
  it("test_the_chart_has_the_last_12_months_with_each_months_figures_from_the_books", async () => {
    const t = books();
    const reply = await page(t);
    expect(reply.today).toBe("2026-10-31");
    expect((reply.months as Body[]).map((month) => month.month)).toEqual([
      "2025-11",
      "2025-12",
      ...Array.from({ length: 10 }, (_, index) => `2026-${String(index + 1).padStart(2, "0")}`),
    ]);
    for (const month of reply.months as Body[]) {
      const entries = fromTheTables(t, month.first as string, month.last as string);
      expect(Number(month.revenue_cents), String(month.month)).toBe(entries.revenue);
      expect(categories(month), String(month.month)).toEqual(
        Object.fromEntries(CATEGORIES.map((name) => [name, entries[name]])),
      );
      expect(Number(month.expenses_cents)).toBe(sum(CATEGORIES.map((name) => entries[name]!)));
      expect(Number(month.profit_cents)).toBe(Number(month.revenue_cents) - Number(month.expenses_cents));
    }
  });

  it("test_each_month_follows_what_was_true_when_it_was_dated", async () => {
    const reply = await page(books());
    const byMonth = Object.fromEntries((reply.months as Body[]).map((month) => [month.month, month])) as Record<
      string,
      Body
    >;
    expect(Number(byMonth["2026-01"]!.revenue_cents)).toBe(100_000); // the subtotal, never the tax
    expect(Number(byMonth["2026-02"]!.revenue_cents)).toBe(0); // issued then voided
    expect(categories(byMonth["2026-02"]!).software).toBe(55_000); // bill 4's reversal cancels its first entry
    expect(categories(byMonth["2026-02"]!).travel).toBe(0); // a deleted bill
    expect(Number(byMonth["2026-02"]!.profit_cents)).toBe(-55_000);
    expect(categories(byMonth["2026-03"]!).software).toBe(10_000); // bill 4 now dated in March
    expect(categories(byMonth["2026-03"]!).office).toBe(25_000); // bill 3 changed in its amount
    expect(Number(byMonth["2026-10"]!.revenue_cents)).toBe(20_000);
    expect(Number(byMonth["2025-12"]!.expenses_cents)).toBe(0);
  });

  it("test_a_payment_a_paid_bill_and_the_opening_balance_change_no_figure", async () => {
    const t = books();
    const earlier = (await page(t, { period: "year", on: "2026-06-01" })).period;
    post.paymentRecorded(t.database, {
      paymentId: 2,
      invoiceId: 1,
      cents: 50_000,
      number: "INV-0001",
      ...at("2026-04-01"),
    });
    post.billPaid(t.database, { billId: 906, totalCents: 1_000, billNumber: "B-1", ...at("2026-04-01") });
    post.openingBalance(t.database, { cents: 5, event: "opening_balance_changed", ...at("2026-04-01") });
    expect((await page(t, { period: "year", on: "2026-06-01" })).period).toEqual(earlier);
  });

  it("test_the_statement_adds_up_for_a_month_a_quarter_and_a_year", async () => {
    const t = books();
    for (const [kind, day, first, last] of [
      ["month", "2026-03-15", "2026-03-01", "2026-03-31"],
      ["quarter", "2026-03-15", "2026-01-01", "2026-03-31"],
      ["year", "2026-03-15", "2026-01-01", "2026-12-31"],
    ] as const) {
      const shown = (await page(t, { period: kind, on: day })).period as Body;
      const entries = fromTheTables(t, first, last);
      expect([shown.first, shown.last]).toEqual([first, last]);
      expect(Number(shown.revenue_cents)).toBe(entries.revenue);
      expect(categories(shown)).toEqual(Object.fromEntries(CATEGORIES.map((name) => [name, entries[name]])));
      expect(Number(shown.expenses_cents)).toBe(sum(Object.values(categories(shown))));
      expect(Number(shown.profit_cents)).toBe(Number(shown.revenue_cents) - Number(shown.expenses_cents));
    }
  });

  it("test_a_months_statement_equals_its_chart_column", async () => {
    const t = books();
    const column = ((await page(t)).months as Body[]).find((month) => month.month === "2026-03")!;
    const shown = (await page(t, { period: "month", on: "2026-03-31" })).period as Body;
    for (const key of ["revenue_cents", "expenses_cents", "profit_cents", "margin_tenths", "categories"]) {
      expect(shown[key]).toEqual(column[key]);
    }
  });

  it("test_the_march_statement_and_its_changes", async () => {
    const t = books();
    const reply = await page(t, { period: "month", on: "2026-03-10" });
    const shown = reply.period as Body;
    expect([shown.kind, shown.label, shown.current]).toEqual(["month", "March 2026", false]);
    expect(cents(shown, "revenue_cents", "expenses_cents", "profit_cents")).toEqual([0, 35_000, -35_000]);
    expect(shown.margin_tenths).toBeNull();
    const changes = shown.changes as Body;
    expect(changes.revenue).toEqual({ kind: "none", value: null });
    expect(changes.expenses).toEqual({ kind: "percent", value: -36 }); // 55,000 down to 35,000
    expect(changes.profit).toEqual({ kind: "percent", value: 36 }); // a loss that shrinks goes up
    expect(changes.margin).toEqual({ kind: "none", value: null });
    const byCategory = changes.categories as Body[];
    expect(byCategory[3]).toEqual({ kind: "new", value: null }); // office
    expect(byCategory[0]!.value).toBe(-82);
    expect((reply.previous as Body).label).toBe("February 2026");
  });

  it("test_the_margin_is_in_tenths_and_its_change_in_points", async () => {
    const t = books();
    const january = (await page(t, { period: "month", on: "2026-01-20" })).period as Body;
    expect(january.margin_tenths).toBe(1000);
    const october = (await page(t)).period as Body;
    expect(october.margin_tenths).toBe(1000);
    expect((october.changes as Body).margin).toEqual({ kind: "new", value: null });
  });

  it("test_the_current_period_counts_whole_including_entries_after_today", async () => {
    const t = books();
    t.clock.day = "2026-10-15";
    post.billAdded(t.database, {
      billId: 907,
      totalCents: 7_000,
      category: "travel",
      billNumber: "B-1",
      supplier: null,
      ...at("2026-10-16"),
    });
    const reply = await page(t);
    const shown = reply.period as Body;
    expect(shown.current).toBe(true);
    expect(categories(shown).travel).toBe(7_000);
    expect(categories((reply.months as Body[]).at(-1)!).travel).toBe(7_000);
    // The whole of the previous month is the comparison, and the quarter still going counts whole.
    const quarter = (await page(t, { period: "quarter" })).period as Body;
    expect([quarter.label, quarter.current, quarter.last]).toEqual(["Q4 2026", true, "2026-12-31"]);
    expect(((quarter.changes as Body).revenue as Body).kind).toBe("new");
  });

  it("test_the_arrows_stop_at_the_current_period_and_the_earliest_entry", async () => {
    const t = books();
    const current = (await page(t)).period as Body;
    expect([current.forward_on, current.back_on]).toEqual([null, "2026-09-01"]);
    const march = (await page(t, { period: "month", on: "2026-03-31" })).period as Body;
    expect([march.back_on, march.forward_on]).toEqual(["2026-02-01", "2026-04-01"]);
    const january = (await page(t, { period: "month", on: "2026-01-31" })).period as Body;
    expect(january.back_on).toBeNull(); // the earliest entry on revenue or an expense is Jan 15
    expect(((await page(t, { period: "quarter", on: "2026-03-01" })).period as Body).back_on).toBeNull();
    const year = (await page(t, { period: "year" })).period as Body;
    expect([year.back_on, year.forward_on]).toEqual([null, null]);
    expect(((await page(t, { period: "year", on: "2025-05-05" })).period as Body).forward_on).toBe("2026-01-01");
  });

  it("test_with_no_entries_both_arrows_are_off_and_everything_is_zero", async () => {
    const reply = await page(emptyApp());
    const shown = reply.period as Body;
    expect([shown.back_on, shown.forward_on]).toEqual([null, null]);
    expect(cents(shown, "revenue_cents", "expenses_cents", "profit_cents")).toEqual([0, 0, 0]);
    expect(shown.margin_tenths).toBeNull();
    expect(reply.months).toHaveLength(12);
    expect(new Set((reply.months as Body[]).map((month) => month.revenue_cents))).toEqual(new Set(["0"]));
    const changes = shown.changes as Body;
    expect(changes.revenue).toEqual({ kind: "none", value: null });
    expect((changes.categories as Body[]).map((each) => each.kind)).toEqual(Array(6).fill("none"));
  });

  it("test_the_12_months_cross_the_turn_of_a_year", async () => {
    const t = books();
    t.clock.day = "2027-01-05";
    const reply = await page(t);
    const months = (reply.months as Body[]).map((month) => month.month);
    expect(months.slice(0, 2)).toEqual(["2026-02", "2026-03"]);
    expect(months.at(-1)).toBe("2027-01");
    expect((reply.period as Body).label).toBe("January 2027");
    expect((reply.previous as Body).label).toBe("December 2026");
  });

  it.each([
    [{ period: "week" }, "period", "Choose a month, quarter or year"],
    [{ period: "" }, "period", "Choose a month, quarter or year"],
    [{ on: "tomorrow" }, "on", "Enter a date, such as 2026-12-31"],
    [{ on: "2026-11-01" }, "on", "The date can't be in the future"],
  ])("test_a_bad_period_or_day_is_refused_beside_its_field", async (params, field, message) => {
    const reply = await emptyApp().get(`${PAGE}?${new URLSearchParams(params)}`);
    expect([reply.status, reply.body.fields]).toEqual([422, { [field]: message }]);
  });

  it("test_nothing_is_stored_so_a_new_entry_changes_the_figures_with_no_other_write", async () => {
    const t = books();
    const before = Number(((await page(t)).period as Body).revenue_cents);
    post.invoiceIssued(t.database, {
      invoiceId: 77,
      subtotalCents: 1_234,
      taxCents: 100,
      totalCents: 1_334,
      number: "INV-0001",
      ...at("2026-10-02"),
    });
    expect(Number(((await page(t)).period as Body).revenue_cents)).toBe(before + 1_234);
  });

  it("test_sums_past_2_to_the_53_cents_are_exact_strings", async () => {
    // Posted as text in SQL, since a JavaScript number can't hold 2 ** 60 + 1 exactly.
    const t = emptyApp();
    const huge = 2n ** 60n;
    const stored = "2026-10-31 15:00:00.000000";
    const entry = (kind: string, sourceId: number, day: string, lines: [string, "debit" | "credit", bigint][]) => {
      const id = Number(
        t.database
          .prepare(
            `INSERT INTO journal_entries (entry_date, kind, source_id, event, link, description, created_at)
             VALUES (?, ?, ?, ?, '/', '', ?)`,
          )
          .run(day, kind, sourceId, `${kind}_added`, stored).lastInsertRowid,
      );
      for (const [account, side, value] of lines) {
        t.database
          .prepare(
            `INSERT INTO journal_lines (entry_id, account, debit_cents, credit_cents, created_at) VALUES (?, ?, ?, ?, ?)`,
          )
          .run(id, account, side === "debit" ? value : 0n, side === "credit" ? value : 0n, stored);
      }
    };
    entry("invoice", 1, "2026-10-02", [
      ["receivable", "debit", huge],
      ["revenue", "credit", huge],
    ]);
    entry("bill", 1, "2026-10-03", [
      ["expense_other", "debit", huge + 1n],
      ["payable", "credit", huge + 1n],
    ]);
    const shown = (await page(t)).period as Body;
    expect(shown.revenue_cents).toBe(String(huge));
    expect(shown.expenses_cents).toBe(String(huge + 1n));
    expect(shown.profit_cents).toBe("-1");
  });

  it("test_the_reads_are_a_fixed_few_with_one_entry_and_with_many", async () => {
    const t = emptyApp();
    const reads = async () => {
      const prepared = vi.spyOn(t.database, "prepare");
      try {
        expect((await t.get(PAGE)).status).toBe(200);
        return prepared.mock.calls.length;
      } finally {
        prepared.mockRestore();
      }
    };
    post.invoiceIssued(t.database, {
      invoiceId: 1,
      subtotalCents: 5,
      taxCents: 0,
      totalCents: 5,
      number: "INV-0001",
      ...at("2026-10-01"),
    });
    const one = await reads();
    for (let number = 2; number < 202; number++) {
      post.billAdded(t.database, {
        billId: number,
        totalCents: 5,
        category: "other",
        billNumber: "B-1",
        supplier: null,
        ...at(`2026-09-${String(1 + (number % 28)).padStart(2, "0")}`),
      });
    }
    expect(await reads()).toBe(one);
    expect(one).toBeLessThanOrEqual(4);
  });
});

describe("the entries behind a figure (X13)", () => {
  const FIGURES = ["revenue", "expenses", "profit", ...CATEGORIES.map((name) => `expense_${name}`)];
  const RANGES = [
    ["2026-03-01", "2026-03-31", "month"],
    ["2026-01-01", "2026-03-31", "quarter"],
    ["2026-01-01", "2026-12-31", "year"],
  ] as const;

  it.each(RANGES.flatMap((range) => FIGURES.map((figure) => [figure, ...range] as const)))(
    "test_the_amounts_of_every_page_add_up_to_the_figure",
    async (figure, first, last, kind) => {
      const t = books();
      const shown = (await page(t, { period: kind, on: first })).period as Body;
      const expected: Record<string, number> = {
        revenue: Number(shown.revenue_cents),
        expenses: Number(shown.expenses_cents),
        profit: Number(shown.profit_cents),
        ...Object.fromEntries(Object.entries(categories(shown)).map(([name, value]) => [`expense_${name}`, value])),
      };
      const { reply, found } = await everyPage(t, figure, first, last);
      expect(Number(reply.total)).toBe(expected[figure]);
      expect(sum(found.map((entry) => Number(entry.amount)))).toBe(expected[figure]);
      expect(found.length).toBe(reply.count);
      expect(new Set(found.map((entry) => entry.id)).size).toBe(found.length);
    },
  );

  it("test_the_list_is_newest_first_then_by_id_and_pages_give_each_entry_once", async () => {
    const t = books();
    const reply = await entriesBehind(t, "expenses", "2026-01-01", "2026-12-31");
    const listed = (reply.entries as Body[]).map((entry) => [entry.entry_date as string, entry.id as number] as const);
    const sorted = [...listed].sort((a, b) => (a[0] === b[0] ? a[1] - b[1] : a[0] < b[0] ? 1 : -1));
    expect(listed).toEqual(sorted);
    const first = await entriesBehind(t, "expenses", "2026-01-01", "2026-12-31", { limit: "3" });
    const second = await entriesBehind(t, "expenses", "2026-01-01", "2026-12-31", { limit: "3", offset: "3" });
    const ids = [...(first.entries as Body[]), ...(second.entries as Body[])].map((entry) => entry.id);
    expect(ids).toEqual((reply.entries as Body[]).map((entry) => entry.id).slice(0, ids.length));
    expect([first.count, second.count, reply.count]).toEqual([10, 10, 10]);
  });

  it("test_which_entries_are_behind_which_figure", async () => {
    const t = books();
    const events = async (figure: string, first = "2026-01-01", last = "2026-12-31") =>
      ((await entriesBehind(t, figure, first, last)).entries as Body[]).map(
        (entry) => [entry.kind, entry.event] as [string, string],
      );

    const revenue = await events("revenue");
    expect(revenue.map((pair) => pair.join()).sort()).toEqual(
      [...Array(3).fill("invoice,invoice_issued"), "invoice,invoice_voided"].sort(),
    );
    expect(await events("expense_software")).toHaveLength(4); // bill 1, and bill 4 added, reversed and added again
    expect(await events("expense_travel")).toEqual([
      ["bill", "bill_added"],
      ["bill", "bill_deleted"],
    ]);
    expect(await events("expenses")).toHaveLength(10);
    expect(await events("profit")).toHaveLength(14);
    for (const figure of ["revenue", "expenses", "profit"]) {
      // No payment, paid bill or opening balance.
      expect((await events(figure)).every(([kind]) => kind === "invoice" || kind === "bill")).toBe(true);
    }
  });

  it("test_a_changed_bill_lists_its_reversal_and_its_new_entry", async () => {
    const t = books();
    const office = await entriesBehind(t, "expense_office", "2026-03-01", "2026-03-31");
    const entries = office.entries as Body[];
    expect(entries.map((entry) => `${entry.event} ${entry.amount}`).sort()).toEqual([
      "bill_added 20000",
      "bill_changed -20000",
      "bill_changed 25000",
    ]);
    const reversal = entries.find((entry) => entry.amount === "-20000")!;
    expect(reversal.reverses_id).not.toBeNull();
    expect(office.total).toBe("25000");
  });

  it("test_an_entry_is_named_by_its_record_and_a_deleted_or_unnamed_one_by_nothing", async () => {
    const t = books();
    const found = (await entriesBehind(t, "profit", "2026-01-01", "2026-12-31", { limit: "500" })).entries as Body[];
    const byRecord = new Map(found.map((entry) => [`${entry.kind}:${entry.source_id}`, entry.label as string | null]));
    const labels = [...byRecord.values()].filter((label) => label);
    expect(labels.sort()).toEqual([
      "8841 from Northwind Software",
      "8843 from Northwind Software",
      "INV-0001",
      "INV-0002",
      "INV-0003",
    ]);
    const deleted = found.filter((entry) => [902, 904, 905].includes(entry.source_id as number));
    expect(deleted.length).toBeGreaterThan(0);
    expect(deleted.every((entry) => entry.label === null)).toBe(true);
    const every = ((await t.get("/api/books/entries?limit=500")).body.entries as Body[]) ?? [];
    const unnamed = new Set(every.filter((entry) => entry.label === null).map((entry) => entry.kind));
    expect(unnamed.has("payment") && unnamed.has("opening_balance")).toBe(true);
    expect(every.filter((entry) => entry.kind === "invoice").every((entry) => entry.label)).toBe(true);
  });

  it("test_a_bill_payments_label_is_its_bills", async () => {
    const t = books();
    const every = (await t.get("/api/books/entries?limit=500")).body.entries as Body[];
    const paid = every.filter((entry) => entry.kind === "bill_payment");
    expect(paid.map((entry) => entry.label)).toEqual(["8841 from Northwind Software"]);
  });

  it.each([
    { figure: "cash", from: "2026-01-01", to: "2026-12-31" },
    { figure: "", from: "2026-01-01", to: "2026-12-31" },
    { from: "2026-01-01", to: "2026-12-31" },
    { figure: "revenue", from: "soon", to: "2026-12-31" },
    { figure: "revenue", from: "2026-01-01" },
    { figure: "revenue", from: "2026-01-01", to: "2026-12-31", limit: "0" },
    { figure: "revenue", from: "2026-01-01", to: "2026-12-31", limit: "501" },
    { figure: "revenue", from: "2026-01-01", to: "2026-12-31", offset: "-1" },
  ] as Record<string, string>[])("test_a_bad_figure_date_or_limit_is_refused", async (params) => {
    const reply: Reply = await emptyApp().get(`${ENTRIES}?${new URLSearchParams(params)}`);
    expect(reply.status).toBe(422);
  });

  it("test_an_unknown_figure_names_its_message", async () => {
    const query = new URLSearchParams({ figure: "cash", from: "2026-01-01", to: "2026-12-31" });
    const reply = await emptyApp().get(`${ENTRIES}?${query}`);
    expect(reply.body.fields).toEqual({ figure: "Choose a figure from the statement" });
  });

  it("test_a_range_with_nothing_in_it_is_an_empty_list_with_a_zero_total", async () => {
    const reply = await entriesBehind(books(), "profit", "2025-01-01", "2025-01-31");
    expect([reply.count, reply.total, reply.entries]).toEqual([0, "0", []]);
  });
});
