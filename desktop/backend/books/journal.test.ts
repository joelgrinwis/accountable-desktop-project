/**
 * The journal's reads: the entries' search and filters, a record's entries for a panel, and an account's
 * ledger with its running balance, against a small dataset with known answers.
 */
import { describe, expect, it } from "vitest";

import { emptyApp, NOW, type Body, type TestApp } from "../area-testing.js";
import { fillSample } from "../sample.js";
import * as accounts from "./accounts.js";
import * as post from "./post.js";
import { at, withQuery } from "./testing.js";

const ENTRIES = "/api/books/entries";
const BALANCES = "/api/books/balances";
const ledgerUrl = (key: string) => `/api/books/accounts/${key}/ledger`;

type Params = Record<string, string | number | string[]>;

function bill(t: TestApp, billId: number, total: number, day: string, number: string, supplier = "Northwind Software") {
  post.billAdded(t.database, {
    billId,
    totalCents: total,
    category: "software",
    billNumber: number,
    supplier: supplier === "" ? null : supplier,
    ...at(day),
  });
}

/**
 * Jan 1: $10,000.00 opening balance. Feb 10: INV-0001 for $1,000.00 and $100.00 tax. Mar 5: $600.00 of it paid.
 * Mar 20: bill NW-1, $550.00 with tax, paid Apr 2. Apr 10: bill B-2 for $300.00, then deleted. Oct 31: INV-0002
 * for $200.00 untaxed, issued and then voided. Nov 1: bill B-3 for $5.00, tomorrow's.
 */
function books(): TestApp {
  const t = emptyApp();
  const { database } = t;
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
  bill(t, 1, 55_000, "2026-03-20", "NW-1");
  post.billPaid(database, { billId: 1, totalCents: 55_000, billNumber: "NW-1", ...at("2026-04-02") });
  bill(t, 2, 30_000, "2026-04-10", "B-2", "");
  post.reverse(database, post.billSource(2), { event: "bill_deleted", now: NOW });
  post.invoiceIssued(database, {
    invoiceId: 2,
    subtotalCents: 20_000,
    taxCents: 0,
    totalCents: 20_000,
    number: "INV-0002",
    ...at("2026-10-31"),
  });
  post.reverse(database, post.invoiceSource(2), { event: "invoice_voided", now: NOW });
  bill(t, 3, 500, "2026-11-01", "B-3");
  return t;
}

async function entries(t: TestApp, params: Params = {}): Promise<Body> {
  const reply = await t.get(withQuery(ENTRIES, params));
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  return reply.body;
}

const found = (reply: Body) => reply.entries as Body[];

async function descriptions(t: TestApp, params: Params = {}): Promise<unknown[]> {
  return found(await entries(t, params)).map((entry) => entry.description);
}

describe("search", () => {
  it("test_the_entries_carry_their_description_and_document", async () => {
    const t = books();
    const top = found(await entries(t))[0]!;
    expect([top.description, top.document]).toEqual(["Bill B-3 from Northwind Software", "B-3"]);
    const opening = found(await entries(t, { kind: "opening_balance", source_id: 1 }))[0]!;
    expect([opening.description, opening.document]).toEqual(["Opening balance set", null]);
  });

  it("test_a_search_finds_part_of_a_description_or_a_document_in_any_case", async () => {
    const t = books();
    expect(await descriptions(t, { q: "inv-000" })).toEqual([
      "Invoice INV-0002 voided",
      "Invoice INV-0002 issued",
      "Payment received on INV-0001",
      "Invoice INV-0001 issued",
    ]);
    expect(await descriptions(t, { q: "NORTHWIND" })).toEqual([
      "Bill B-3 from Northwind Software",
      "Bill NW-1 from Northwind Software",
    ]);
    expect(await descriptions(t, { q: "nw-1" })).toEqual(["Bill NW-1 paid", "Bill NW-1 from Northwind Software"]);
    expect((await entries(t, { q: "inv-000" })).total).toBe(4);
  });

  it("test_a_document_number_inside_a_longer_description_is_found", async () => {
    expect(await descriptions(books(), { q: "received on inv" })).toEqual(["Payment received on INV-0001"]);
  });

  it("test_percent_underscore_and_slash_mean_only_themselves", async () => {
    const t = books();
    bill(t, 9, 100, "2026-05-01", "A%B_C/D");
    const only = ["Bill A%B_C/D from Northwind Software"];
    expect(await descriptions(t, { q: "%" })).toEqual(only);
    expect(await descriptions(t, { q: "_" })).toEqual(only);
    expect(await descriptions(t, { q: "/" })).toEqual(only);
    expect(await descriptions(t, { q: "b_c" })).toEqual(only);
    expect(await descriptions(t, { q: "a%c" })).toEqual([]);
    expect(await descriptions(t, { q: "a_b" })).toEqual([]);
  });

  it("test_a_search_folds_case_in_other_languages_as_the_top_bar_does", async () => {
    const t = books();
    bill(t, 9, 100, "2026-05-01", "ÉCOLE-1", "Café Müller");
    const only = ["Bill ÉCOLE-1 from Café Müller"];
    expect(await descriptions(t, { q: "ÉCOLE" })).toEqual(only);
    expect(await descriptions(t, { q: "café" })).toEqual(only);
    expect(await descriptions(t, { q: "müller" })).toEqual(only);
    expect(await descriptions(t, { q: "MÜLLER" })).toEqual(only);
  });

  it("test_a_search_that_finds_nothing_gives_an_empty_page", async () => {
    expect(await entries(books(), { q: "zzz" })).toEqual({ total: 0, entries: [] });
  });

  it.each(["", "   ", "x".repeat(101)])("test_a_search_of_no_text_or_over_100_characters_is_refused", async (value) => {
    const reply = await books().get(withQuery(ENTRIES, { q: value }));
    expect(reply.status).toBe(422);
    expect(Object.keys(reply.body.fields as Body)).toEqual(["q"]);
  });
});

describe("the filters", () => {
  it("test_an_account_keeps_every_line_of_each_entry_that_touches_it", async () => {
    const reply = await entries(books(), { account: "tax_payable" });
    expect(reply.total).toBe(1);
    const [entry] = found(reply);
    expect(new Set((entry!.lines as Body[]).map((line) => line.account))).toEqual(
      new Set(["receivable", "revenue", "tax_payable"]),
    );
  });

  it("test_from_and_to_include_both_days_alone_or_together", async () => {
    const t = books();
    expect(await descriptions(t, { from: "2026-03-05", to: "2026-03-20" })).toEqual([
      "Bill NW-1 from Northwind Software",
      "Payment received on INV-0001",
    ]);
    expect(await descriptions(t, { from: "2026-11-01" })).toEqual(["Bill B-3 from Northwind Software"]);
    expect(await descriptions(t, { to: "2026-01-01" })).toEqual(["Opening balance set"]);
    expect((await entries(t, { from: "2026-12-01" })).total).toBe(0);
    expect((await entries(t, { from: "2026-05-01", to: "2026-04-01" })).total).toBe(0);
  });

  it("test_everything_together_narrows_and_the_total_is_for_paging", async () => {
    const t = books();
    const window = { q: "bill", account: "payable", from: "2026-03-01", to: "2026-04-30" };
    expect(await descriptions(t, window)).toEqual([
      "Bill B-2 deleted",
      "Bill B-2",
      "Bill NW-1 paid",
      "Bill NW-1 from Northwind Software",
    ]);
    const first = await entries(t, { ...window, limit: 2 });
    const second = await entries(t, { ...window, limit: 2, offset: 2 });
    expect([first.total, second.total]).toEqual([4, 4]);
    expect(found(first).map((entry) => entry.description)).toEqual(["Bill B-2 deleted", "Bill B-2"]);
    expect(found(second).map((entry) => entry.description)).toEqual([
      "Bill NW-1 paid",
      "Bill NW-1 from Northwind Software",
    ]);
  });

  it.each<Params>([
    { account: "bank" },
    { from: "2026-02-30" },
    { to: "soon" },
    { limit: 0 },
    { limit: 501 },
    { kind: "deal", source_id: 1 },
  ])("test_a_bad_value_is_a_422", async (params) => {
    expect((await books().get(withQuery(ENTRIES, params))).status).toBe(422);
  });
});

describe("a record's entries", () => {
  it("test_an_invoices_entries_are_its_issue_and_its_reversal_oldest_first", async () => {
    const list = found(await entries(books(), { kind: "invoice", source_id: 2 }));
    expect(list.map((entry) => entry.description)).toEqual(["Invoice INV-0002 issued", "Invoice INV-0002 voided"]);
    expect(list.map((entry) => entry.reversed_by_id !== null)).toEqual([true, false]);
    expect(list[1]!.reverses_id).toBe(list[0]!.id);
  });

  it("test_a_payments_entries_are_its_own", async () => {
    const t = books();
    const list = found(await entries(t, { kind: "payment", source_id: 1 }));
    expect(list.map((entry) => entry.description)).toEqual(["Payment received on INV-0001"]);
    expect(found(await entries(t, { kind: "payment", source_id: 2 }))).toEqual([]);
  });

  it("test_a_bills_entries_include_its_paid_entries", async () => {
    const t = books();
    const list = found(await entries(t, { kind: "bill", source_id: 1 }));
    expect(list.map((entry) => entry.description)).toEqual(["Bill NW-1 from Northwind Software", "Bill NW-1 paid"]);
    expect((await entries(t, { kind: "bill_payment", source_id: 1 })).total).toBe(1);
  });

  it("test_a_changed_bills_reversals_and_reposts_come_in_order", async () => {
    const t = books();
    post.reverse(t.database, post.billSource(1), { event: "bill_changed", now: NOW });
    post.billAdded(t.database, {
      billId: 1,
      totalCents: 60_000,
      category: "software",
      billNumber: "NW-1b",
      supplier: null,
      event: "bill_changed",
      ...at("2026-03-21"),
    });
    expect(await descriptions(t, { kind: "bill", source_id: 1 })).toEqual([
      "Bill NW-1 from Northwind Software",
      "Bill NW-1 changed",
      "Bill NW-1b changed",
      "Bill NW-1 paid",
    ]);
  });

  it("test_a_deleted_bills_entries_are_still_found_by_its_id", async () => {
    const list = found(await entries(books(), { kind: "bill", source_id: 2 }));
    expect(list.map((entry) => entry.description)).toEqual(["Bill B-2", "Bill B-2 deleted"]);
  });

  it("test_the_opening_balance_never_matches_an_invoice_with_the_same_id", async () => {
    const t = books();
    expect(found(await entries(t, { kind: "invoice", source_id: 1 })).map((entry) => entry.kind)).toEqual(["invoice"]);
    expect(found(await entries(t, { kind: "opening_balance", source_id: 1 })).map((entry) => entry.kind)).toEqual([
      "opening_balance",
    ]);
  });

  it.each<[Params, string]>([
    [{ kind: "invoice" }, "source_id"],
    [{ source_id: 1 }, "kind"],
    [{ kind: "deal", source_id: 1 }, "kind"],
    [{ kind: "invoice", source_id: 0 }, "source_id"],
    [{ kind: "invoice", source_id: "one" }, "source_id"],
  ])("test_a_kind_and_a_source_id_come_together_and_are_valid", async (params, field) => {
    const reply = await books().get(withQuery(ENTRIES, params));
    expect(reply.status).toBe(422);
    expect(Object.keys(reply.body.fields as Body)).toEqual([field]);
  });
});

// The ledger

async function ledger(t: TestApp, key: string, params: Params = {}): Promise<Body> {
  const reply = await t.get(withQuery(ledgerUrl(key), params));
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  return reply.body;
}

const linesOf = (reply: Body) => reply.lines as Body[];

async function running(t: TestApp, key: string) {
  return linesOf(await ledger(t, key)).map((line) => [
    line.description,
    line.debit_cents,
    line.credit_cents,
    line.balance_cents,
  ]);
}

async function balancesOf(t: TestApp, key: string) {
  return linesOf(await ledger(t, key)).map((line) => line.balance_cents);
}

describe("the ledger", () => {
  it("test_cash_runs_up_from_its_first_line_newest_first", async () => {
    const t = books();
    expect(await running(t, "cash")).toEqual([
      ["Bill NW-1 paid", 0, 55_000, "1005000"],
      ["Payment received on INV-0001", 60_000, 0, "1060000"],
      ["Opening balance set", 1_000_000, 0, "1000000"],
    ]);
    expect((await ledger(t, "cash")).balance_cents).toBe("1005000");
  });

  it("test_a_liabilitys_balance_rises_with_a_credit", async () => {
    const t = books();
    expect(await running(t, "payable")).toEqual([
      ["Bill B-3 from Northwind Software", 0, 500, "500"],
      ["Bill B-2 deleted", 30_000, 0, "0"],
      ["Bill B-2", 0, 30_000, "30000"],
      ["Bill NW-1 paid", 55_000, 0, "0"],
      ["Bill NW-1 from Northwind Software", 0, 55_000, "55000"],
    ]);
    expect((await ledger(t, "payable")).balance_cents).toBe("500");
  });

  it("test_equity_revenue_and_expense_accounts_follow_their_own_sides", async () => {
    const t = books();
    expect(await balancesOf(t, "owners_equity")).toEqual(["1000000"]);
    expect(await balancesOf(t, "revenue")).toEqual(["100000", "120000", "100000"]);
    expect(await balancesOf(t, "expense_software")).toEqual(["55500", "55000", "85000", "55000"]);
  });

  it("test_an_assets_balance_rises_with_a_debit_and_falls_with_a_credit", async () => {
    const t = books();
    expect(await balancesOf(t, "receivable")).toEqual(["50000", "70000", "50000", "110000"]);
    expect((await ledger(t, "receivable")).balance_cents).toBe("50000");
  });

  it("test_an_overdrawn_cash_account_shows_below_zero", async () => {
    const t = emptyApp();
    post.billPaid(t.database, { billId: 1, totalCents: 500, billNumber: "B-1", ...at("2026-01-05") });
    post.openingBalance(t.database, { cents: -300, ...at("2026-01-06") });
    const cash = await ledger(t, "cash");
    expect(linesOf(cash).map((line) => line.balance_cents)).toEqual(["-800", "-500"]);
    expect(cash.balance_cents).toBe("-800");
    expect((await ledger(t, "payable")).balance_cents).toBe("-500");
  });

  it("test_a_later_page_has_the_same_balances_as_the_first", async () => {
    const t = books();
    const everything = linesOf(await ledger(t, "payable"));
    const first = await ledger(t, "payable", { limit: 2 });
    const second = await ledger(t, "payable", { limit: 2, offset: 2 });
    expect([...linesOf(first), ...linesOf(second)]).toEqual(everything.slice(0, 4));
    expect([first.balance_cents, second.balance_cents]).toEqual(["500", "500"]);
    expect([first.total, second.total]).toEqual([5, 5]);
  });

  it("test_the_newest_balance_is_the_balance_in_the_books_for_every_account_on_the_sample_data", async () => {
    const t = emptyApp();
    fillSample(t.database, t.clock);
    const latest = found(await entries(t, { limit: 500 }))
      .map((entry) => entry.entry_date as string)
      .sort()
      .at(-1)!;
    const reply = (await t.get(withQuery(BALANCES, { on: latest }))).body;
    const books = Object.fromEntries(
      (reply.accounts as Body[]).map((account) => [account.key as string, account.balance_cents]),
    );
    expect(new Set(Object.keys(books))).toEqual(new Set(accounts.KEYS));
    for (const key of accounts.KEYS) {
      const one = await ledger(t, key, { limit: 1 });
      expect(one.balance_cents, key).toBe(books[key]);
      if (linesOf(one).length > 0) expect(linesOf(one)[0]!.balance_cents, key).toBe(books[key]);
      else expect(books[key], key).toBe("0");
    }
  });

  it("test_an_account_with_no_lines_is_zero_with_no_lines", async () => {
    expect(await ledger(emptyApp(), "expense_travel")).toEqual({
      key: "expense_travel",
      name: "Travel",
      type: "expense",
      balance_cents: "0",
      total: 0,
      last_entry_date: null,
      lines: [],
    });
  });

  it("test_a_line_says_whether_it_reverses_or_was_reversed", async () => {
    const lines = linesOf(await ledger(books(), "revenue"));
    const flags = Object.fromEntries(lines.map((line) => [line.description, [line.is_reversal, line.is_reversed]]));
    expect(flags).toEqual({
      "Invoice INV-0002 voided": [true, false],
      "Invoice INV-0002 issued": [false, true],
      "Invoice INV-0001 issued": [false, false],
    });
  });

  it("test_a_line_gives_its_document_and_the_page_that_opens_it", async () => {
    const t = books();
    const [opening] = linesOf(await ledger(t, "owners_equity"));
    expect([opening!.document, opening!.link, opening!.entry_date]).toEqual([null, "/settings", "2026-01-01"]);
    expect([opening!.kind, opening!.event]).toEqual(["opening_balance", "opening_balance_set"]);
    const cash = await ledger(t, "cash");
    const payment = linesOf(cash)[1]!;
    expect([payment.document, payment.link]).toEqual(["INV-0001", "/invoices/1"]);
    expect(cash.last_entry_date).toBe("2026-04-02");
  });

  it("test_sums_past_2_to_the_53_are_exact_digits", async () => {
    const t = emptyApp();
    const big = 2 ** 53 / 2 + 1;
    for (let number = 0; number < 3; number++) bill(t, number + 1, big, "2026-03-01", `B-${number}`);
    const reply = await ledger(t, "payable");
    const exact = (times: bigint) => String(times * BigInt(big));
    expect(linesOf(reply).map((line) => line.balance_cents)).toEqual([exact(3n), exact(2n), exact(1n)]);
    expect(reply.balance_cents).toBe(exact(3n));
    expect(exact(3n)).toBe("13510798882111491");
  });

  it("test_an_unknown_key_is_a_404_and_a_bad_limit_a_422", async () => {
    const t = books();
    expect((await t.get(ledgerUrl("bank"))).status).toBe(404);
    expect((await t.get(withQuery(ledgerUrl("cash"), { limit: 0 }))).status).toBe(422);
    expect((await t.get(withQuery(ledgerUrl("cash"), { offset: -1 }))).status).toBe(422);
  });

  it("test_the_ledger_reads_with_the_same_queries_whatever_the_page", async () => {
    const t = books();
    const statements: string[] = [];
    const prepare = t.database.prepare.bind(t.database);
    t.database.prepare = (sql: string) => {
      statements.push(sql);
      return prepare(sql);
    };
    const counts: number[] = [];
    for (const params of [{}, { limit: 1 }, { limit: 1, offset: 3 }] as Params[]) {
      statements.length = 0;
      await ledger(t, "payable", params);
      counts.push(statements.length);
    }
    expect(counts[0]).toBe(counts[1]);
    expect(counts[1]).toBe(counts[2]);
    expect(counts[0]).toBeLessThanOrEqual(2);
  });
});

// Nothing changes entries (J6)

describe("nothing changes entries", () => {
  it.each(
    ["POST", "PUT", "PATCH", "DELETE"].flatMap((method) =>
      [ENTRIES, ledgerUrl("cash")].map((path) => [method, path] as const),
    ),
  )("test_nothing_writes_through_the_entries_or_the_ledger", async (method, path) => {
    const { app } = emptyApp();
    expect((await app.request(method, path, {})).status).toBe(404);
  });
});
