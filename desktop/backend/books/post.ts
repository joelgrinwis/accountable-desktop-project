import type { Database } from "../database.js";

/**
 * Posting to the books. A stand-in until the books are ported: it posts nothing. The books' change
 * replaces this file and keeps these exports, which invoices, payments and the opening balance call
 * inside their own transactions.
 */
export type Source = { kind: string; sourceId: number; path: string };

export const OPENING_BALANCE_SOURCE: Source = { kind: "opening_balance", sourceId: 1, path: "/settings" };
export const invoiceSource = (invoiceId: number): Source => ({
  kind: "invoice",
  sourceId: invoiceId,
  path: `/invoices/${invoiceId}`,
});
export const paymentSource = (paymentId: number, invoiceId: number): Source => ({
  kind: "payment",
  sourceId: paymentId,
  path: `/invoices/${invoiceId}`,
});

type Entry = {
  on: string;
  now: Date;
};

export function invoiceIssued(
  database: Database,
  entry: Entry & {
    invoiceId: number;
    subtotalCents: number;
    taxCents: number;
    totalCents: number;
    number: string;
  },
): void {
  void [database, entry];
}

export function paymentRecorded(
  database: Database,
  entry: Entry & { paymentId: number; invoiceId: number; cents: number; number: string },
): void {
  void [database, entry];
}

export function reverse(database: Database, source: Source, change: { event: string; now: Date }): void {
  void [database, source, change];
}

export function openingBalance(database: Database, entry: Entry & { cents: number; event?: string }): void {
  void [database, entry];
}
