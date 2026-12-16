/**
 * What the areas that move money or name records tell the cash flow and the books, so the cash flow and
 * the books name no area. Each area registers its own where its routes are added.
 */
import type { Database } from "./database.js";
import type { Row } from "./sql.js";

export type Flow = "in" | "out" | "likely";

/** The money that moved on one day, and how many payments or bills it came from. */
export type Day = { on: string; cents: bigint; count: number };

/** One thing still to be paid, as a month's list shows it. */
export type CashItem = {
  id: number;
  name: string;
  organization: string | null;
  dueOn: string;
  /** The day it would be paid, before the forecast moves anything earlier to tomorrow. */
  paysOn: string;
  cents: number;
  daysPaidLate: number | null;
};

export type Cash = {
  flow: Flow;
  /** The days money moved, from the given day on. Undefined for the likely deals. */
  moved?: (database: Database, since: string) => Day[];
  /** What's still to be paid, given the company settings' row. */
  expected: (database: Database, settings: Row) => CashItem[];
};

/** A name for each id that still exists, in one read. */
export type Labels = (database: Database, ids: number[]) => Map<number, string>;

const cash: Cash[] = [];
const labels = new Map<string, Labels>();

export function registerCash(area: Cash): void {
  if (!cash.includes(area)) cash.push(area);
}

export function registerLabels(kind: string, area: Labels): void {
  labels.set(kind, area);
}

/** Every area's cash, in the order they were registered. */
export const allCash = (): readonly Cash[] => cash;
export const allLabels = (): ReadonlyMap<string, Labels> => labels;
