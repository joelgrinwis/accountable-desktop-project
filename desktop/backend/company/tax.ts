import { MAX_CENTS } from "../common.js";
import * as v from "../validate.js";

export const MAX_QUANTITY = 1_000_000;
export const QUANTITY_MESSAGE = "Enter a whole number from 1 to 1,000,000";
export const MAX_SUBTOTAL_CENTS = MAX_CENTS;
export const SUBTOTAL_MESSAGE = "Keep the subtotal to $1 trillion or less";
export const MAX_TOTAL_CENTS = 2 * MAX_SUBTOTAL_CENTS;
export const MAX_RATE = 100;
export const PER_PERCENT = 1000;

export const quantity = v.strictInt(1, MAX_QUANTITY);

export type Totals = { subtotal_cents: number; tax_cents: number; total_cents: number };
export type Amounted = { quantity: number; unit_price_cents: number };

const ALL = BigInt(MAX_RATE * PER_PERCENT);

export const lineAmount = (line: Amounted): number => line.quantity * line.unit_price_cents;

/** The tax at a rate in thousandths of a percent, to the nearest cent, halves rounding up, in whole numbers. */
export function taxOn(subtotalCents: number, rate: number): number {
  return Number((BigInt(subtotalCents) * BigInt(rate) + ALL / 2n) / ALL);
}

export function subtotal(lines: Iterable<Amounted>): number {
  let sum = 0;
  for (const line of lines) sum += lineAmount(line);
  return sum;
}

export function onSubtotal(subtotalCents: number, rate: number): Totals {
  const tax = taxOn(subtotalCents, rate);
  return { subtotal_cents: subtotalCents, tax_cents: tax, total_cents: subtotalCents + tax };
}

export function totals(lines: Iterable<Amounted>, rate: number): Totals {
  return onSubtotal(subtotal(lines), rate);
}
