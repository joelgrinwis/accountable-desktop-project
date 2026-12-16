/** The rules of the profit and loss page, on plain values: no database and no clock. All whole-number arithmetic. */
import { lastDayOfMonth } from "../dates.js";
import * as accounts from "./accounts.js";

export type PeriodKind = "month" | "quarter" | "year";
export const KINDS: PeriodKind[] = ["month", "quarter", "year"];
const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const MONTHS_IN: Record<PeriodKind, number> = { month: 1, quarter: 3, year: 12 };

export type ChangeKind = "percent" | "points" | "new" | "none";
export type Change = { kind: ChangeKind; value: number | null };
export type Period = { kind: PeriodKind; first: string; last: string };

const pad = (value: number, size = 2) => String(value).padStart(size, "0");

export function labelOf(period: Period): string {
  const year = Number(period.first.slice(0, 4));
  const month = Number(period.first.slice(5, 7));
  if (period.kind === "month") return `${MONTH_NAMES[month - 1]} ${year}`;
  if (period.kind === "quarter") return `Q${Math.floor((month - 1) / 3) + 1} ${year}`;
  return String(year);
}

/** The period starting in the month `counted` (months since year 0). */
function span(kind: PeriodKind, counted: number): Period {
  const year = Math.floor(counted / 12);
  const month = counted % 12;
  const end = counted + MONTHS_IN[kind] - 1;
  const endYear = Math.floor(end / 12);
  const endMonth = end % 12;
  return {
    kind,
    first: `${pad(year, 4)}-${pad(month + 1)}-01`,
    last: `${pad(endYear, 4)}-${pad(endMonth + 1)}-${pad(lastDayOfMonth(endYear, endMonth + 1))}`,
  };
}

const countedOf = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;

export function periodContaining(kind: PeriodKind, day: string): Period {
  const month = countedOf(day);
  return span(kind, month - (month % MONTHS_IN[kind]));
}

/** The period of the same kind just before, or null before year 1. */
export function before(period: Period): Period | null {
  const counted = countedOf(period.first) - MONTHS_IN[period.kind];
  return counted >= 12 ? span(period.kind, counted) : null;
}

/** The period of the same kind just after, or null past year 9999. */
export function after(period: Period): Period | null {
  const counted = countedOf(period.first) + MONTHS_IN[period.kind];
  return counted < 9999 * 12 + 12 ? span(period.kind, counted) : null;
}

/** numerator / denominator, a half rounding away from zero. The denominator is above 0. */
function halfAway(numerator: bigint, denominator: bigint): bigint {
  const abs = numerator < 0n ? -numerator : numerator;
  const rounded = (2n * abs + denominator) / (2n * denominator);
  return numerator >= 0n ? rounded : -rounded;
}

/** Profit as tenths of a percent of revenue, or null when there is no revenue. */
export function marginTenths(profit: bigint, revenue: bigint): number | null {
  return revenue <= 0n ? null : Number(halfAway(profit * 1000n, revenue));
}

export function change(earlier: bigint, now: bigint): Change {
  if (earlier === 0n) return now === 0n ? { kind: "none", value: null } : { kind: "new", value: null };
  const abs = earlier < 0n ? -earlier : earlier;
  return { kind: "percent", value: Number(halfAway((now - earlier) * 100n, abs)) };
}

export function marginChange(earlier: number | null, now: number | null): Change {
  if (now === null) return { kind: "none", value: null };
  if (earlier === null) return { kind: "new", value: null };
  return { kind: "points", value: now - earlier };
}

/** An account's debits and credits, by its key. */
export type Totals = Map<string, [bigint, bigint]>;
export const ACCOUNTS = [accounts.REVENUE_ACCOUNT, ...accounts.EXPENSE_ACCOUNTS];
export const FIGURES = ["revenue", "expenses", "profit", ...accounts.EXPENSE_ACCOUNTS];

/** The accounts an entry needs a line in to be behind a figure. */
export function figureAccounts(figure: string): string[] {
  if (figure === "revenue") return [accounts.REVENUE_ACCOUNT];
  if (figure === "expenses") return accounts.EXPENSE_ACCOUNTS;
  if (figure === "profit") return ACCOUNTS;
  return [figure];
}

export type Figures = {
  revenue: bigint;
  /** Each expense account's, in the chart's order. */
  categories: bigint[];
  expenses: bigint;
  profit: bigint;
  /** In tenths of a percent. */
  margin: number | null;
};

export function figuresOf(totals: Totals): Figures {
  const of = (key: string) => accounts.balance(key, ...(totals.get(key) ?? [0n, 0n]));
  const revenue = of(accounts.REVENUE_ACCOUNT);
  const categories = accounts.EXPENSE_ACCOUNTS.map(of);
  const expenses = categories.reduce((sum, cents) => sum + cents, 0n);
  const profit = revenue - expenses;
  return { revenue, categories, expenses, profit, margin: marginTenths(profit, revenue) };
}

/** What the lines in `totals` add to a figure, with the figure's sign. */
export function amountOf(figure: string, totals: Totals): bigint {
  const found = figuresOf(totals);
  if (figure === "revenue") return found.revenue;
  if (figure === "expenses") return found.expenses;
  if (figure === "profit") return found.profit;
  return found.categories[accounts.EXPENSE_ACCOUNTS.indexOf(figure)]!;
}

export type Changes = {
  revenue: Change;
  categories: Change[];
  expenses: Change;
  profit: Change;
  margin: Change;
};

export function changesBetween(earlier: Figures, now: Figures): Changes {
  return {
    revenue: change(earlier.revenue, now.revenue),
    categories: now.categories.map((cents, index) => change(earlier.categories[index]!, cents)),
    expenses: change(earlier.expenses, now.expenses),
    profit: change(earlier.profit, now.profit),
    margin: marginChange(earlier.margin, now.margin),
  };
}
