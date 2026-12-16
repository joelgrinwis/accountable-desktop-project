/** What the books' tests share: the journal read straight from its tables, and the four checks on it. */
import { expect } from "vitest";
import { insert } from "../common.js";
import type { Database } from "../database.js";
import { NOW, TODAY, type TestApp } from "../area-testing.js";
import { all, get } from "../sql.js";

export type LineTuple = [account: string, debit: number, credit: number];
export type JournalEntry = {
  id: number;
  entry_date: string;
  kind: string;
  source_id: number;
  event: string;
  link: string;
  description: string;
  document: string | null;
  reverses_id: number | null;
  created_by: string | null;
  lines: LineTuple[];
};

const byLine = (a: LineTuple, b: LineTuple): number =>
  a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1] || a[2] - b[2];

/** The lines in the order the tests compare them: by account, then debit, then credit. */
export const balanced = (...pairs: LineTuple[]): LineTuple[] => [...pairs].sort(byLine);

/** The same lines with the sides swapped, as a reversal has them. */
export const swapped = (lines: LineTuple[]): LineTuple[] =>
  lines.map(([account, debit, credit]): LineTuple => [account, credit, debit]).sort(byLine);

/** Every entry in the order posted, with its lines as (account, debit, credit), sorted. */
export function journal(database: Database): JournalEntry[] {
  const entries = all<Omit<JournalEntry, "lines">>(database, "SELECT * FROM journal_entries ORDER BY id");
  const lines = all<{ entry_id: number; account: string; debit_cents: number; credit_cents: number }>(
    database,
    "SELECT * FROM journal_lines ORDER BY id",
  );
  return entries.map((entry) => ({
    ...entry,
    lines: lines
      .filter((line) => line.entry_id === entry.id)
      .map((line): LineTuple => [line.account, line.debit_cents, line.credit_cents])
      .sort(byLine),
  }));
}

/** What each entry is, without its ids: event, kind, date and lines. */
export const seen = (entries: JournalEntry[]): [string, string, string, LineTuple[]][] =>
  entries.map((entry) => [entry.event, entry.kind, entry.entry_date, entry.lines]);

/** The post helpers' arguments for a day, with the time and the one user. */
export const at = (day: string) => ({ now: NOW, on: day });

/** A bill row put straight in, as the books' checks see bills. */
export function makeBill(t: TestApp, supplier: number, billNumber = "B-1", values: Record<string, unknown> = {}) {
  const stamp = "2026-10-01 00:00:00.000000";
  return insert(t.database, "bills", {
    organization_id: supplier,
    bill_number: billNumber,
    bill_number_key: billNumber.toLowerCase(),
    bill_date: TODAY,
    due_date: TODAY,
    amount_cents: 1000,
    tax_cents: 0,
    category: "software",
    created_at: stamp,
    updated_at: stamp,
    ...values,
  });
}

function sum(database: Database, sql: string, ...params: string[]): number {
  return Number(get<{ total: number | null }>(database, sql, ...params)!.total ?? 0);
}

function balance(database: Database, account: string, debitSide: boolean): number {
  const debits = sum(database, "SELECT SUM(debit_cents) AS total FROM journal_lines WHERE account = ?", account);
  const credits = sum(database, "SELECT SUM(credit_cents) AS total FROM journal_lines WHERE account = ?", account);
  return debitSide ? debits - credits : credits - debits;
}

export function everyEntryBalances(database: Database): void {
  const unbalanced = all(
    database,
    `SELECT journal_entries.id FROM journal_entries JOIN journal_lines ON journal_lines.entry_id = journal_entries.id
     GROUP BY journal_entries.id HAVING SUM(debit_cents) != SUM(credit_cents)`,
  );
  expect(unbalanced).toEqual([]);
  const empty = all(
    database,
    `SELECT journal_entries.id FROM journal_entries LEFT JOIN journal_lines ON journal_lines.entry_id = journal_entries.id
     GROUP BY journal_entries.id HAVING COUNT(journal_lines.entry_id) = 0`,
  );
  expect(empty).toEqual([]);
}

export function theBooksBalance(database: Database): void {
  const debits = sum(database, "SELECT SUM(debit_cents) AS total FROM journal_lines");
  const credits = sum(database, "SELECT SUM(credit_cents) AS total FROM journal_lines");
  expect(debits).toBe(credits);
}

export function receivableIsWhatIssuedInvoicesStillOwe(database: Database): void {
  const billed = sum(database, "SELECT SUM(total_cents) AS total FROM invoices WHERE status = 'issued'");
  const paid = sum(
    database,
    `SELECT SUM(payments.amount_cents) AS total FROM payments
     JOIN invoices ON invoices.id = payments.invoice_id WHERE invoices.status = 'issued'`,
  );
  expect(balance(database, "receivable", true)).toBe(billed - paid);
}

export function payableIsWhatUnpaidBillsTotal(database: Database): void {
  const owed = sum(database, "SELECT SUM(amount_cents + tax_cents) AS total FROM bills WHERE paid_on IS NULL");
  expect(balance(database, "payable", false)).toBe(owed);
}

export const CHECKS = [
  everyEntryBalances,
  theBooksBalance,
  receivableIsWhatIssuedInvoicesStillOwe,
  payableIsWhatUnpaidBillsTotal,
];

/** Runs the four checks on the database as it is now. */
export function hold(database: Database): void {
  for (const check of CHECKS) check(database);
}

/** A trigger that makes every journal write fail, so a change that must post can't. */
export function breakPosting(database: Database): void {
  database.exec("CREATE TRIGGER posting_down BEFORE INSERT ON journal_entries BEGIN SELECT RAISE(ABORT, 'down'); END");
}

/** A path with a query string made from the parameters, repeating those given as a list. */
export function withQuery(path: string, params: Record<string, string | number | string[]> = {}): string {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    for (const each of Array.isArray(value) ? value : [value]) query.append(name, String(each));
  }
  return query.size > 0 ? `${path}?${query}` : path;
}
