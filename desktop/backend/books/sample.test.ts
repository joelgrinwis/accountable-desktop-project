import { describe, expect, it } from "vitest";

import { USER } from "../app.js";
import { addDays, DAYS, monthOf, monthsBack, seededOn, type Row, type Seeded } from "../sample-data/testing.js";
import * as accounts from "./accounts.js";

// The sample books, for each of the days the data is seeded on. Ported from the books part of Python's test_sample_data.
// There is one user, so "put down to a made up teammate" became "put down to the one user".

function entriesOf(seeded: Seeded, kind: string): Map<number, Row[]> {
  const found = new Map<number, Row[]>();
  for (const entry of seeded.rows("journal_entries"))
    if (entry.kind === kind) found.set(entry.source_id, [...(found.get(entry.source_id) ?? []), entry]);
  return found;
}

/** The balance sheet's 12 stops: the last day of each of the 11 months before this one, then today. */
function stopsOf(today: string): string[] {
  const stops = [today];
  let first = `${monthOf(today)}-01`;
  for (let step = 0; step < 11; step += 1) {
    const last = addDays(first, -1);
    stops.push(last);
    first = `${monthOf(last)}-01`;
  }
  return stops.sort();
}

describe.each(DAYS)("the sample books, seeded on %s", (day) => {
  const seeded = seededOn(day);
  const entries = seeded.rows("journal_entries");
  const lines = seeded.rows("journal_lines");
  const dated = new Map(entries.map((entry) => [entry.id, entry.entry_date as string]));

  it("test_the_four_checks_held_on_every_seeding_day", () => {
    // The four checks of the books are run by checks.test.ts on this data; here the day has entries to check.
    expect(entries.length).toBeGreaterThan(0);
    const sums = { debit: 0, credit: 0 };
    for (const line of lines) {
      sums.debit += Number(line.debit_cents);
      sums.credit += Number(line.credit_cents);
    }
    expect(sums.debit).toBe(sums.credit);
    for (const entry of entries) {
      const own = lines.filter((line) => line.entry_id === entry.id);
      expect(
        own.reduce((sum, line) => sum + Number(line.debit_cents) - Number(line.credit_cents), 0),
        entry.id,
      ).toBe(0);
    }
  });

  it("test_each_issued_and_void_invoice_has_its_issue_entry_and_a_void_one_its_reversal", () => {
    const found = entriesOf(seeded, "invoice");
    const issued = seeded.rows("invoices").filter((row) => row.status === "issued" || row.status === "void");
    expect(new Set(found.keys())).toEqual(new Set(issued.map((row) => row.id)));
    for (const row of issued) {
      const [first, ...reversal] = found.get(row.id)!;
      expect([first!.event, first!.entry_date, first!.created_by]).toEqual([
        "invoice_issued",
        row.issue_date,
        row.issued_by,
      ]);
      expect(reversal.map((entry) => entry.event)).toEqual(row.status === "void" ? ["invoice_voided"] : []);
      for (const entry of reversal) expect([entry.entry_date, entry.reverses_id]).toEqual([row.issue_date, first!.id]);
    }
  });

  it("test_drafts_have_no_entry", () => {
    const drafts = seeded
      .rows("invoices")
      .filter((row) => row.status === "draft")
      .map((row) => row.id);
    expect(drafts.length).toBeGreaterThan(0);
    const found = entriesOf(seeded, "invoice");
    for (const id of drafts) expect(found.has(id)).toBe(false);
  });

  it("test_each_payment_each_bill_and_each_paid_bill_has_its_entry_put_down_to_the_one_user", () => {
    const payments = seeded.rows("payments");
    const paymentEntries = entriesOf(seeded, "payment");
    expect(new Set(paymentEntries.keys())).toEqual(new Set(payments.map((row) => row.id)));
    for (const row of payments) {
      const [entry, ...others] = paymentEntries.get(row.id)!;
      expect(others).toEqual([]);
      expect([entry!.entry_date, entry!.created_by]).toEqual([row.paid_on, row.created_by]);
    }
    const bills = seeded.rows("bills");
    const billEntries = entriesOf(seeded, "bill");
    const paidEntries = entriesOf(seeded, "bill_payment");
    expect(new Set(billEntries.keys())).toEqual(new Set(bills.map((row) => row.id)));
    expect(new Set(paidEntries.keys())).toEqual(
      new Set(bills.filter((row) => row.paid_on !== null).map((row) => row.id)),
    );
    for (const row of bills) {
      expect(billEntries.get(row.id)![0]!.entry_date).toBe(row.bill_date);
      if (row.paid_on !== null) expect(paidEntries.get(row.id)![0]!.entry_date).toBe(row.paid_on);
    }
    expect(new Set(entries.map((entry) => entry.created_by))).toEqual(new Set([USER.id]));
  });

  it("test_the_opening_balance_is_posted_to_the_one_user_on_its_date", () => {
    const [entry, ...others] = entriesOf(seeded, "opening_balance").get(1)!;
    expect(others).toEqual([]);
    const settings = seeded.rows("company_settings")[0]!;
    expect([entry!.entry_date, entry!.created_by]).toEqual([settings.opening_balance_on, USER.id]);
  });

  it("test_the_books_cash_today_equals_the_cash_flows_to_the_cent", async () => {
    // No sample payment or paid bill is before the opening balance's date, so the two count the same money.
    const openingDay = seeded.rows("company_settings")[0]!.opening_balance_on as string;
    const movedCash = new Set(lines.filter((line) => line.account === "cash").map((line) => line.entry_id));
    expect(entries.filter((entry) => movedCash.has(entry.id) && entry.entry_date < openingDay)).toEqual([]);
    const cash = lines
      .filter((line) => line.account === "cash" && dated.get(line.entry_id)! <= day)
      .reduce((sum, line) => sum + BigInt(line.debit_cents) - BigInt(line.credit_cents), 0n);
    const flow = await seeded.get("/api/cash-flow");
    expect(String(cash)).toBe(String(flow.cash_today));
  });

  it("test_every_sample_entry_has_a_description_and_all_but_the_opening_balance_have_a_document", () => {
    const numbers = new Map(seeded.rows("invoices").map((row) => [row.id, row.number]));
    const billNumbers = new Map(seeded.rows("bills").map((row) => [row.id, row.bill_number]));
    const payToInvoice = new Map(seeded.rows("payments").map((row) => [row.id, numbers.get(row.invoice_id)]));
    const expected: Record<string, Map<number, string>> = {
      invoice: numbers,
      payment: payToInvoice as Map<number, string>,
      bill: billNumbers,
      bill_payment: billNumbers,
    };
    for (const entry of entries) {
      expect(entry.description).toBeTruthy();
      if (entry.kind === "opening_balance") expect(entry.document).toBeNull();
      else {
        expect(entry.document).toBe(expected[entry.kind]!.get(entry.source_id));
        expect(String(entry.description)).toContain(entry.document);
      }
    }
  });

  it("test_every_balance_sheet_stop_has_every_account_above_zero_and_the_sides_equal", () => {
    // Cash, Receivable, Payable, Tax payable, Owner's equity and Profit to date at each of the 12 stops.
    for (const stop of stopsOf(day)) {
      const debits = new Map<string, bigint>();
      const credits = new Map<string, bigint>();
      for (const line of lines) {
        if (dated.get(line.entry_id)! > stop) continue;
        debits.set(line.account, (debits.get(line.account) ?? 0n) + BigInt(line.debit_cents));
        credits.set(line.account, (credits.get(line.account) ?? 0n) + BigInt(line.credit_cents));
      }
      const balance: Record<string, bigint> = {};
      for (const key of accounts.KEYS)
        balance[key] = accounts.balance(key, debits.get(key) ?? 0n, credits.get(key) ?? 0n);
      const expenses = accounts.KEYS.filter((key) => key.startsWith("expense_")).reduce(
        (sum, key) => sum + balance[key]!,
        0n,
      );
      const profit = balance.revenue! - expenses;
      for (const key of ["cash", "receivable", "payable", "tax_payable", "owners_equity"])
        expect(balance[key]! > 0n, `${stop}: ${key}`).toBe(true);
      expect(profit > 0n, `${stop}: profit ${profit}`).toBe(true);
      expect(balance.cash! + balance.receivable!, stop).toBe(
        balance.payable! + balance.tax_payable! + balance.owners_equity! + profit,
      );
    }
  });

  it("test_each_of_the_last_12_months_has_revenue_and_expenses_so_the_profit_and_loss_chart_is_full", () => {
    const revenue = new Map<string, number>();
    const expenses = new Map<string, number>();
    for (const line of lines) {
      const month = monthOf(dated.get(line.entry_id)!);
      if (line.account === "revenue")
        revenue.set(month, (revenue.get(month) ?? 0) + Number(line.credit_cents) - Number(line.debit_cents));
      else if (String(line.account).startsWith("expense_"))
        expenses.set(month, (expenses.get(month) ?? 0) + Number(line.debit_cents) - Number(line.credit_cents));
    }
    for (const month of monthsBack(day, 12)) {
      expect(revenue.get(month) ?? 0, `No revenue in ${month}`).toBeGreaterThan(0);
      expect(expenses.get(month) ?? 0, `No expenses in ${month}`).toBeGreaterThan(0);
    }
  });
});
