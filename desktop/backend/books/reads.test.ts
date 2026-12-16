/** The books' three reads, against a small dataset with known answers and today fixed at 2026-10-31. */
import { describe, expect, it } from "vitest";

import { USER } from "../app.js";
import { emptyApp, NOW, type Body, type TestApp } from "../area-testing.js";
import * as accounts from "./accounts.js";
import * as post from "./post.js";
import { at, makeBill, withQuery } from "./testing.js";

const BALANCES = "/api/books/balances";
const MONTHS = "/api/books/months";
const ENTRIES = "/api/books/entries";
const ACCOUNT_KEYS = [...accounts.KEYS];

type Params = Record<string, string | number | string[]>;

/**
 * Posted through the same code every save uses.
 *
 * Jan 1: $10,000.00 opening balance. Feb 10: invoice 1 for $1,000.00 and $100.00 tax. Mar 5: $600.00 of it paid.
 * Mar 20: bill 1, $500.00 and $50.00 tax, paid Apr 2. Apr 10: bill 2 for $300.00, then deleted the same day.
 * Oct 31 (today): invoice 2 for $200.00 untaxed. Nov 1: a $5.00 bill, tomorrow's.
 */
function books(): TestApp {
  const t = emptyApp();
  const { database } = t;
  const added = (billId: number, total: number, category: string, number: string, day: string) =>
    post.billAdded(database, {
      billId,
      totalCents: total,
      category,
      billNumber: number,
      supplier: "Northwind",
      ...at(day),
    });
  post.openingBalance(database, { cents: 1_000_000, ...at("2026-01-01") });
  post.invoiceIssued(database, {
    invoiceId: 1,
    subtotalCents: 100_000,
    taxCents: 10_000,
    totalCents: 110_000,
    number: "INV-0001",
    ...at("2026-02-10"),
  });
  post.paymentRecorded(database, {
    paymentId: 1,
    invoiceId: 1,
    cents: 60_000,
    number: "INV-0001",
    ...at("2026-03-05"),
  });
  added(1, 55_000, "software", "B-1", "2026-03-20");
  post.billPaid(database, { billId: 1, totalCents: 55_000, billNumber: "B-1", ...at("2026-04-02") });
  added(2, 30_000, "travel", "B-2", "2026-04-10");
  post.reverse(database, post.billSource(2), { event: "bill_deleted", now: NOW });
  post.invoiceIssued(database, {
    invoiceId: 2,
    subtotalCents: 20_000,
    taxCents: 0,
    totalCents: 20_000,
    number: "INV-0002",
    ...at("2026-10-31"),
  });
  added(3, 500, "other", "B-3", "2026-11-01");
  return t;
}

async function balances(t: TestApp, on?: string): Promise<Record<string, string>> {
  const reply = await t.get(withQuery(BALANCES, on ? { on } : {}));
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  return Object.fromEntries(
    (reply.body.accounts as Body[]).map((account) => [account.key as string, account.balance_cents as string]),
  );
}

describe("balances", () => {
  it("test_every_account_is_given_in_the_charts_order_with_its_name_and_type", async () => {
    const reply = (await books().get(withQuery(BALANCES, { on: "2026-12-31" }))).body;
    const listed = reply.accounts as Body[];
    expect(listed.map((account) => account.key)).toEqual(ACCOUNT_KEYS);
    expect(reply.on).toBe("2026-12-31");
    expect(listed.map((account) => [account.name, account.type]).slice(0, 6)).toEqual([
      ["Cash", "asset"],
      ["Receivable", "asset"],
      ["Payable", "liability"],
      ["Tax payable", "liability"],
      ["Owner's equity", "equity"],
      ["Revenue", "revenue"],
    ]);
    expect(listed.map((account) => account.name).slice(6)).toEqual([
      "Software",
      "Contractors",
      "Travel",
      "Office",
      "Marketing",
      "Other",
    ]);
  });

  it("test_a_balance_counts_the_entries_to_the_day_and_not_the_next", async () => {
    const t = books();
    const before = await balances(t, "2026-03-04");
    expect([before.cash, before.receivable, before.revenue, before.tax_payable]).toEqual([
      "1000000",
      "110000",
      "100000",
      "10000",
    ]);
    const onTheDay = await balances(t, "2026-03-05");
    expect([onTheDay.cash, onTheDay.receivable]).toEqual(["1060000", "50000"]);
  });

  it("test_each_types_balance_is_positive_on_its_usual_side", async () => {
    const paid = await balances(books(), "2026-04-30");
    expect(paid.cash).toBe(String(1_000_000 + 60_000 - 55_000));
    expect(paid.owners_equity).toBe("1000000");
    expect(paid.payable).toBe("0");
    expect(paid.expense_software).toBe("55000");
    expect(paid.expense_travel).toBe("0");
  });

  it("test_a_reversal_cancels_its_entry_in_its_own_month", async () => {
    const t = books();
    expect((await balances(t, "2026-04-09")).payable).toBe("0");
    expect((await balances(t, "2026-04-10")).expense_travel).toBe("0");
  });

  it("test_without_a_day_the_balance_is_todays", async () => {
    const t = books();
    expect(await balances(t)).toEqual(await balances(t, "2026-10-31"));
    expect((await balances(t)).receivable).toBe(String(50_000 + 20_000));
    expect((await balances(t)).expense_other).toBe("0");
    expect((await balances(t, "2026-11-01")).expense_other).toBe("500");
  });

  it("test_a_balance_below_zero_shows_a_minus_sign", async () => {
    const t = emptyApp();
    post.billPaid(t.database, { billId: 1, totalCents: 500, billNumber: "B-1", ...at("2026-01-05") });
    expect((await balances(t)).cash).toBe("-500");
    expect((await balances(t)).payable).toBe("-500");
  });

  it.each(["2026-13-01", "tomorrow", "2026-02-30", "20261031"])(
    "test_a_bad_day_is_refused_with_a_message",
    async (value) => {
      const reply = await emptyApp().get(withQuery(BALANCES, { on: value }));
      expect([reply.status, reply.body.fields]).toEqual([422, { on: "Enter a date, such as 2026-12-31" }]);
    },
  );
});

async function months(t: TestApp, params: Params = {}): Promise<Body[]> {
  const reply = await t.get(withQuery(MONTHS, params));
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  return reply.body.months as Body[];
}

function figures(month: Body, key: string): [unknown, unknown, unknown] {
  const found = (month.accounts as Body[]).find((account) => account.key === key)!;
  return [found.debit_cents, found.credit_cents, found.balance_cents];
}

describe("months", () => {
  it("test_the_default_is_the_last_twelve_months_ending_this_one", async () => {
    const shown = await months(books());
    expect(shown.map((month) => month.month).slice(0, 2)).toEqual(["2025-11", "2025-12"]);
    expect(shown.at(-1)!.month).toBe("2026-10");
    expect(shown).toHaveLength(12);
    expect([shown[0]!.label, shown[0]!.year]).toEqual(["Nov", 2025]);
  });

  it("test_a_months_debits_credits_and_closing_balance", async () => {
    const shown = Object.fromEntries(
      (await months(books(), { from: "2026-01", to: "2026-04" })).map((month) => [month.month as string, month]),
    );
    expect(Object.keys(shown)).toEqual(["2026-01", "2026-02", "2026-03", "2026-04"]);
    expect(figures(shown["2026-01"]!, "cash")).toEqual(["1000000", "0", "1000000"]);
    expect(figures(shown["2026-03"]!, "cash")).toEqual(["60000", "0", "1060000"]);
    expect(figures(shown["2026-04"]!, "cash")).toEqual(["0", "55000", "1005000"]);
    expect(figures(shown["2026-04"]!, "expense_travel")).toEqual(["30000", "30000", "0"]);
    expect(figures(shown["2026-02"]!, "revenue")).toEqual(["0", "100000", "100000"]);
  });

  it("test_a_balance_carries_on_through_months_with_nothing", async () => {
    const shown = await months(books(), { from: "2026-05", to: "2026-06" });
    expect(shown.map((month) => figures(month, "cash"))).toEqual([
      ["0", "0", "1005000"],
      ["0", "0", "1005000"],
    ]);
  });

  it("test_a_range_across_the_turn_of_a_year", async () => {
    const shown = await months(books(), { from: "2025-11", to: "2026-02" });
    expect(shown.map((month) => [month.month, month.label, month.year])).toEqual([
      ["2025-11", "Nov", 2025],
      ["2025-12", "Dec", 2025],
      ["2026-01", "Jan", 2026],
      ["2026-02", "Feb", 2026],
    ]);
    expect(shown.map((month) => figures(month, "cash")[2])).toEqual(["0", "0", "1000000", "1000000"]);
  });

  it("test_a_months_figures_come_from_the_months_own_entries", async () => {
    const [only] = await months(books(), { from: "2026-10", to: "2026-10" });
    expect(figures(only!, "receivable")).toEqual(["20000", "0", "70000"]);
  });

  it("test_to_alone_ends_the_default_twelve_there", async () => {
    const shown = await months(books(), { to: "2026-03" });
    expect([shown[0]!.month, shown.at(-1)!.month, shown.length]).toEqual(["2025-04", "2026-03", 12]);
  });

  it("test_sixty_months_are_allowed_and_sixty_one_are_not", async () => {
    const t = emptyApp();
    expect(await months(t, { from: "2022-01", to: "2026-12" })).toHaveLength(60);
    const reply = await t.get(withQuery(MONTHS, { from: "2021-12", to: "2026-12" }));
    expect([reply.status, reply.body.fields]).toEqual([422, { to: "Choose up to 60 months" }]);
  });

  it("test_a_range_that_ends_before_it_starts_is_refused", async () => {
    const reply = await emptyApp().get(withQuery(MONTHS, { from: "2026-05", to: "2026-04" }));
    expect([reply.status, reply.body.fields]).toEqual([422, { from: "The first month can't be after the last" }]);
  });

  it.each(["2026-13", "2026-00", "202-01", "June", "2026-1", "0000-01"])(
    "test_a_bad_month_is_refused_with_a_message",
    async (value) => {
      for (const field of ["from", "to"]) {
        const reply = await emptyApp().get(withQuery(MONTHS, { [field]: value }));
        expect([reply.status, reply.body.fields]).toEqual([422, { [field]: "Choose a month, such as 2026-12" }]);
      }
    },
  );
});

async function entries(t: TestApp, params: Params = {}): Promise<Body> {
  const reply = await t.get(withQuery(ENTRIES, params));
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  return reply.body;
}

const found = (reply: Body) => reply.entries as Body[];
const linesOf = (entry: Body) => entry.lines as Body[];
const idsOf = (reply: Body) => found(reply).map((entry) => entry.id);

const PROFIT_ACCOUNTS = ACCOUNT_KEYS.filter((key) => key === "revenue" || key.startsWith("expense_"));

/** A credit to Revenue adds to Profit to date and a debit to an expense takes away: credit less debit. */
const profitEffect = (entry: Body): number =>
  linesOf(entry)
    .filter((line) => PROFIT_ACCOUNTS.includes(line.account as string))
    .reduce((sum, line) => sum + (line.credit_cents as number) - (line.debit_cents as number), 0);

describe("entries", () => {
  it("test_entries_come_newest_first_then_newest_posted_first_each_with_its_lines_and_link", async () => {
    const reply = await entries(books());
    expect(reply.total).toBe(9);
    expect(found(reply)).toHaveLength(9);
    const dates = found(reply).map((entry) => entry.entry_date as string);
    expect(dates).toEqual([...dates].sort().reverse());
    const april = found(reply)
      .filter((entry) => entry.entry_date === "2026-04-10")
      .map((entry) => entry.event);
    expect(april).toEqual(["bill_deleted", "bill_added"]);
    const top = found(reply)[0]!;
    expect([top.entry_date, top.event, top.kind, top.source_id, top.link]).toEqual([
      "2026-11-01",
      "bill_added",
      "bill",
      3,
      "/bills/3",
    ]);
    expect(top.lines).toEqual([
      { account: "expense_other", debit_cents: 500, credit_cents: 0 },
      { account: "payable", debit_cents: 0, credit_cents: 500 },
    ]);
    expect(top.created_by).toMatchObject({ id: USER.id });
  });

  it("test_a_range_keeps_both_end_days", async () => {
    const reply = await entries(books(), { from: "2026-03-05", to: "2026-03-20" });
    expect(found(reply).map((entry) => entry.entry_date)).toEqual(["2026-03-20", "2026-03-05"]);
  });

  it("test_an_account_keeps_every_line_of_each_entry_that_touches_it", async () => {
    const reply = await entries(books(), { account: "tax_payable" });
    expect(reply.total).toBe(1);
    const [entry] = found(reply);
    expect(new Set(linesOf(entry!).map((line) => line.account))).toEqual(
      new Set(["receivable", "revenue", "tax_payable"]),
    );
  });

  it("test_two_accounts_keep_an_entry_that_touches_either_once", async () => {
    const t = books();
    const reply = await entries(t, { account: ["cash", "tax_payable"] });
    const cash = await entries(t, { account: "cash" });
    const tax = await entries(t, { account: "tax_payable" });
    const ids = idsOf(reply);
    expect(ids.length).toBe(new Set(ids).size);
    expect(ids.length).toBe(reply.total);
    expect(new Set(ids)).toEqual(new Set([...idsOf(cash), ...idsOf(tax)]));
  });

  it("test_an_entry_with_lines_in_both_accounts_is_in_the_page_and_the_total_once", async () => {
    const reply = await entries(books(), { account: ["receivable", "revenue"] });
    const both = found(reply).filter((entry) => {
      const touched = new Set(linesOf(entry).map((line) => line.account));
      return touched.has("receivable") && touched.has("revenue");
    });
    expect(both).toHaveLength(2);
    expect(reply.total).toBe(found(reply).length);
  });

  it("test_revenue_and_the_expense_accounts_together_add_up_to_profit_to_date", async () => {
    const t = books();
    for (const day of ["2026-02-09", "2026-03-20", "2026-04-30", "2026-10-31"]) {
      const list = found(await entries(t, { account: PROFIT_ACCOUNTS, to: day }));
      const profit = list.reduce((sum, entry) => sum + profitEffect(entry), 0);
      const now = await balances(t, day);
      const expenses = PROFIT_ACCOUNTS.filter((key) => key !== "revenue").reduce(
        (sum, key) => sum + Number(now[key]),
        0,
      );
      expect(profit).toBe(Number(now.revenue) - expenses);
    }
  });

  it("test_paging_through_several_accounts_keeps_one_total", async () => {
    const t = books();
    const keys = ["cash", "payable"];
    const everything = await entries(t, { account: keys });
    const pages: Body[] = [];
    for (let offset = 0; offset < (everything.total as number); offset += 2) {
      pages.push(await entries(t, { account: keys, limit: 2, offset }));
    }
    expect(new Set(pages.map((page) => page.total))).toEqual(new Set([everything.total]));
    expect(pages.flatMap(idsOf)).toEqual(idsOf(everything));
  });

  it.each([
    ["cash", "bank"],
    ["bank", "cash"],
    ["cash", "payable", "bank"],
  ])("test_a_bad_account_anywhere_in_the_list_is_refused_beside_its_field", async (...keys) => {
    const reply = await emptyApp().get(withQuery(ENTRIES, { account: keys }));
    expect(reply.status).toBe(422);
    expect(reply.body.fields).toEqual({ account: "Choose one of the books' accounts" });
  });

  it("test_one_account_and_no_account_reply_as_before", async () => {
    const t = books();
    expect(await entries(t, { account: ["cash"] })).toEqual(await entries(t, { account: "cash" }));
    expect((await entries(t)).total).toBe(9);
  });

  it("test_limit_offset_and_the_total_page_through_the_entries", async () => {
    const t = books();
    const first = await entries(t, { limit: 4 });
    const second = await entries(t, { limit: 4, offset: 4 });
    const everything = await entries(t);
    expect([first.total, second.total]).toEqual([9, 9]);
    expect([...idsOf(first), ...idsOf(second)]).toEqual(idsOf(everything).slice(0, 8));
    expect(found(await entries(t, { limit: 4, offset: 20 }))).toEqual([]);
  });

  it("test_a_reversal_and_what_it_reverses_point_at_each_other", async () => {
    const byId = new Map(found(await entries(books())).map((entry) => [entry.id, entry]));
    const [reversal] = [...byId.values()].filter((entry) => entry.event === "bill_deleted");
    const original = byId.get(reversal!.reverses_id)!;
    expect([original.reversed_by_id, original.reverses_id, reversal!.reversed_by_id]).toEqual([
      reversal!.id,
      null,
      null,
    ]);
  });

  it("test_the_entries_behind_a_balance_and_a_month_add_up_to_it", async () => {
    const t = books();
    const list = found(await entries(t, { account: "cash", to: "2026-04-30" }));
    const cashLines = list.flatMap((entry) => linesOf(entry)).filter((line) => line.account === "cash");
    const cash = cashLines.reduce((sum, line) => sum + (line.debit_cents as number) - (line.credit_cents as number), 0);
    expect(String(cash)).toBe((await balances(t, "2026-04-30")).cash);
    const march = found(await entries(t, { account: "cash", from: "2026-03-01", to: "2026-03-31" }));
    const debits = march
      .flatMap((entry) => linesOf(entry))
      .filter((line) => line.account === "cash")
      .reduce((sum, line) => sum + (line.debit_cents as number), 0);
    const [month] = await months(t, { from: "2026-03", to: "2026-03" });
    expect(String(debits)).toBe(figures(month!, "cash")[0]);
  });

  it("test_a_deleted_records_entries_stay_with_their_link", async () => {
    const t = books();
    post.reverse(t.database, post.billSource(1), { event: "bill_deleted", now: NOW });
    const mine = found(await entries(t)).filter((entry) => entry.source_id === 1 && entry.kind === "bill");
    expect(mine.map((entry) => entry.link)).toEqual(["/bills/1", "/bills/1"]);
  });

  it.each<[Params, string]>([
    [{ account: "bank" }, "account"],
    [{ from: "2026-02-30" }, "from"],
    [{ to: "soon" }, "to"],
    [{ limit: 0 }, "limit"],
    [{ limit: 501 }, "limit"],
    [{ limit: "many" }, "limit"],
  ])("test_a_bad_value_is_refused_with_a_message_beside_its_field", async (params, field) => {
    const reply = await emptyApp().get(withQuery(ENTRIES, params));
    expect(reply.status).toBe(422);
    expect(Object.keys(reply.body.fields as Body)).toEqual([field]);
  });

  it("test_sums_past_2_to_the_53_cents_are_sent_as_exact_digits", async () => {
    const t = emptyApp();
    const big = 2 ** 53 / 2 + 1;
    for (let number = 0; number < 3; number++) {
      post.billAdded(t.database, {
        billId: number + 1,
        totalCents: big,
        category: "software",
        billNumber: `B-${number + 1}`,
        supplier: "Northwind",
        ...at("2026-03-01"),
      });
    }
    const expected = String(3n * BigInt(big));
    expect(expected).toBe("13510798882111491");
    expect((await balances(t)).payable).toBe(expected);
    const [march] = await months(t, { from: "2026-03", to: "2026-03" });
    expect(figures(march!, "payable")).toEqual(["0", expected, expected]);
    expect(figures(march!, "expense_software")).toEqual([expected, "0", expected]);
  });

  it("test_an_entry_has_a_label_that_is_its_records_name_or_nothing", async () => {
    const t = books();
    const deal = t.make.deal();
    const invoice = t.make.invoice(deal, { status: "issued", number: "INV-0042" });
    const bill = makeBill(t, t.make.organization("Northwind Software"), "8841");
    post.invoiceIssued(t.database, {
      invoiceId: invoice,
      subtotalCents: 100,
      taxCents: 0,
      totalCents: 100,
      number: "INV-0001",
      ...at("2026-05-01"),
    });
    post.billAdded(t.database, {
      billId: bill,
      totalCents: 100,
      category: "other",
      billNumber: "B-1",
      supplier: null,
      ...at("2026-05-02"),
    });
    post.billPaid(t.database, { billId: bill, totalCents: 100, billNumber: "B-1", ...at("2026-05-03") });
    const list = found(await entries(t, { limit: 500 }));
    const labels = new Map(list.map((entry) => [`${entry.kind}:${entry.source_id}`, entry.label]));
    expect(labels.get(`invoice:${invoice}`)).toBe("INV-0042");
    expect(labels.get(`bill:${bill}`)).toBe("8841 from Northwind Software");
    expect(labels.get(`bill_payment:${bill}`)).toBe("8841 from Northwind Software");
    expect(labels.get("bill:3")).toBeNull(); // deleted, or never a record
    expect(labels.get("payment:1")).toBeNull();
    expect(labels.get("opening_balance:1")).toBeNull();
  });

  it("test_a_page_of_100_entries_names_its_records_in_one_read_for_each_kind", async () => {
    const t = books();
    const deal = t.make.deal();
    const supplier = t.make.organization("Northwind Software");
    const made: [number, number][] = [];
    for (let number = 1; number <= 50; number++) {
      made.push([
        t.make.invoice(deal, { status: "issued", number: `INV-${String(number).padStart(4, "0")}` }),
        makeBill(t, supplier, `B${number}`),
      ]);
    }
    for (const [invoice, bill] of made) {
      post.invoiceIssued(t.database, {
        invoiceId: invoice,
        subtotalCents: 5,
        taxCents: 0,
        totalCents: 5,
        number: "INV-0001",
        ...at("2026-06-01"),
      });
      post.billAdded(t.database, {
        billId: bill,
        totalCents: 5,
        category: "other",
        billNumber: "B-1",
        supplier: null,
        ...at("2026-06-02"),
      });
    }
    const statements: string[] = [];
    const prepare = t.database.prepare.bind(t.database);
    t.database.prepare = (sql: string) => {
      statements.push(sql);
      return prepare(sql);
    };
    const reply = await entries(t, { limit: 100, from: "2026-06-01", to: "2026-06-30" });
    expect(found(reply)).toHaveLength(100);
    expect(found(reply).every((entry) => entry.label)).toBe(true);
    // The page, the count, the lines, then a name for invoices and a name for bills.
    expect(statements).toHaveLength(5);
  });
});
