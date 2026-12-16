/**
 * Posting to the books: the core every entry goes through, and one helper for each thing an area
 * does to money. An area hands over plain values and posts inside the transaction of the change.
 */
import type { Database } from "../database.js";
import { storedTime } from "../dates.js";
import { all, get, run } from "../sql.js";
import * as accounts from "./accounts.js";
import { describe } from "./describe.js";
import { USER } from "../app.js";

export const INVOICE = "invoice";
export const PAYMENT = "payment";
export const BILL = "bill";
export const BILL_PAYMENT = "bill_payment";
export const OPENING_BALANCE = "opening_balance";
export const KINDS = [INVOICE, PAYMENT, BILL, BILL_PAYMENT, OPENING_BALANCE];

/** The opening balance's source: the settings' one row. */
const SETTINGS_ROW = 1;

export type Line = { account: string; debit: number; credit: number };
export type Source = { kind: string; sourceId: number; link: string };
/** The user is always the one desktop user, unless a caller says otherwise. */
type Who = { user?: string | null; now: Date };

export const billSource = (billId: number): Source => ({ kind: BILL, sourceId: billId, link: `/bills/${billId}` });
export const billPaymentSource = (billId: number): Source => ({
  kind: BILL_PAYMENT,
  sourceId: billId,
  link: `/bills/${billId}`,
});
export const invoiceSource = (invoiceId: number): Source => ({
  kind: INVOICE,
  sourceId: invoiceId,
  link: `/invoices/${invoiceId}`,
});
/** Payments have no page of their own, so a payment opens its invoice's. */
export const paymentSource = (paymentId: number, invoiceId: number): Source => ({
  kind: PAYMENT,
  sourceId: paymentId,
  link: `/invoices/${invoiceId}`,
});
export const OPENING_BALANCE_SOURCE: Source = { kind: OPENING_BALANCE, sourceId: SETTINGS_ROW, link: "/settings" };

type Entry = {
  on: string;
  source: Source;
  event: string;
  lines: Line[];
  reverses: number | null;
  document: string | null;
  description: string;
} & Who;

function write(database: Database, entry: Entry): number {
  const at = storedTime(entry.now);
  const { id } = run(
    database,
    `INSERT INTO journal_entries (entry_date, kind, source_id, event, link, description, document, reverses_id, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    entry.on,
    entry.source.kind,
    entry.source.sourceId,
    entry.event,
    entry.source.link,
    entry.description,
    entry.document,
    entry.reverses,
    entry.user ?? USER.id,
    at,
  );
  for (const line of entry.lines) {
    run(
      database,
      "INSERT INTO journal_lines (entry_id, account, debit_cents, credit_cents, created_at) VALUES (?, ?, ?, ?, ?)",
      id,
      line.account,
      line.debit,
      line.credit,
      at,
    );
  }
  return id;
}

/** Writes one balanced entry and gives its id, or writes nothing if every line is 0. */
export function post(
  database: Database,
  args: {
    on: string;
    source: Source;
    event: string;
    lines: Line[];
    document?: string | null;
    supplier?: string | null;
  } & Who,
): number | null {
  const kept = args.lines.filter((line) => line.debit || line.credit);
  if (kept.length === 0) return null;
  const debits = kept.reduce((sum, line) => sum + line.debit, 0);
  const credits = kept.reduce((sum, line) => sum + line.credit, 0);
  if (debits !== credits) throw new Error(`The ${args.event} entry's debits and credits differ`);
  const document = args.document ?? null;
  return write(database, {
    ...args,
    lines: kept,
    reverses: null,
    document,
    description: describe(args.event, document, args.supplier),
  });
}

/**
 * Undoes the source's entry that nothing has reversed yet: the same lines with the sides swapped, on
 * the same date. Does nothing if there's none open.
 */
export function reverse(database: Database, source: Source, args: { event: string } & Who): number | null {
  const open = get<{ id: number; entry_date: string; document: string | null }>(
    database,
    `SELECT id, entry_date, document FROM journal_entries
     WHERE kind = ? AND source_id = ? AND reverses_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM journal_entries AS reversal WHERE reversal.reverses_id = journal_entries.id)
     ORDER BY id DESC LIMIT 1`,
    source.kind,
    source.sourceId,
  );
  if (open === undefined) return null;
  const stored = all<{ account: string; debit_cents: number; credit_cents: number }>(
    database,
    "SELECT account, debit_cents, credit_cents FROM journal_lines WHERE entry_id = ? ORDER BY id",
    open.id,
  );
  return write(database, {
    on: open.entry_date,
    source,
    event: args.event,
    lines: stored.map((line) => ({ account: line.account, debit: line.credit_cents, credit: line.debit_cents })),
    reverses: open.id,
    document: open.document,
    description: describe(args.event, open.document),
    user: args.user,
    now: args.now,
  });
}

export function billAdded(
  database: Database,
  args: {
    billId: number;
    on: string;
    totalCents: number;
    category: string;
    billNumber: string;
    supplier: string | null;
    event?: string;
  } & Who,
): number | null {
  // The total counts tax as part of the expense, since Accountable doesn't claim it back.
  return post(database, {
    on: args.on,
    source: billSource(args.billId),
    event: args.event ?? "bill_added",
    lines: [
      { account: accounts.expenseFor(args.category), debit: args.totalCents, credit: 0 },
      { account: accounts.PAYABLE, debit: 0, credit: args.totalCents },
    ],
    document: args.billNumber,
    supplier: args.supplier,
    user: args.user,
    now: args.now,
  });
}

export function billPaid(
  database: Database,
  args: { billId: number; on: string; totalCents: number; billNumber: string; event?: string } & Who,
): number | null {
  return post(database, {
    on: args.on,
    source: billPaymentSource(args.billId),
    event: args.event ?? "bill_paid",
    lines: [
      { account: accounts.PAYABLE, debit: args.totalCents, credit: 0 },
      { account: accounts.CASH, debit: 0, credit: args.totalCents },
    ],
    document: args.billNumber,
    user: args.user,
    now: args.now,
  });
}

export function invoiceIssued(
  database: Database,
  args: {
    invoiceId: number;
    on: string;
    subtotalCents: number;
    taxCents: number;
    totalCents: number;
    number: string;
  } & Who,
): number | null {
  return post(database, {
    on: args.on,
    source: invoiceSource(args.invoiceId),
    event: "invoice_issued",
    lines: [
      { account: accounts.RECEIVABLE, debit: args.totalCents, credit: 0 },
      { account: accounts.REVENUE_ACCOUNT, debit: 0, credit: args.subtotalCents },
      { account: accounts.TAX_PAYABLE, debit: 0, credit: args.taxCents },
    ],
    document: args.number,
    user: args.user,
    now: args.now,
  });
}

export function paymentRecorded(
  database: Database,
  args: { paymentId: number; invoiceId: number; on: string; cents: number; number: string } & Who,
): number | null {
  return post(database, {
    on: args.on,
    source: paymentSource(args.paymentId, args.invoiceId),
    event: "payment_recorded",
    lines: [
      { account: accounts.CASH, debit: args.cents, credit: 0 },
      { account: accounts.RECEIVABLE, debit: 0, credit: args.cents },
    ],
    document: args.number,
    user: args.user,
    now: args.now,
  });
}

/** Below zero the sides swap: an overdrawn account debits Owner's equity and credits Cash. */
export function openingBalance(
  database: Database,
  args: { on: string; cents: number; event?: string } & Who,
): number | null {
  const amount = Math.abs(args.cents);
  const positive = args.cents >= 0;
  return post(database, {
    on: args.on,
    source: OPENING_BALANCE_SOURCE,
    event: args.event ?? "opening_balance_set",
    lines: [
      { account: accounts.CASH, debit: positive ? amount : 0, credit: positive ? 0 : amount },
      { account: accounts.OWNERS_EQUITY, debit: positive ? 0 : amount, credit: positive ? amount : 0 },
    ],
    user: args.user,
    now: args.now,
  });
}
