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

export function invoiceIssued(
  _database: Database,
  _entry: {
    invoiceId: number;
    on: string;
    subtotalCents: number;
    taxCents: number;
    totalCents: number;
    number: string;
    now: Date;
  },
): void {}

export function paymentRecorded(
  _database: Database,
  _entry: { paymentId: number; invoiceId: number; on: string; cents: number; number: string; now: Date },
): void {}

export function reverse(_database: Database, _source: Source, _change: { event: string; now: Date }): void {}

export function openingBalance(
  _database: Database,
  _entry: { on: string; cents: number; now: Date; event?: string },
): void {}
