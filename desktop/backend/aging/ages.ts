/** How late money is, and the rows of the aged balances report, as plain functions of values. */
import { daysBetween } from "../dates.js";

export type Part = "not_due" | "1_30" | "31_60" | "61_90" | "over_90";
/** In order, the same keys as the dashboard's How late. */
export const PARTS: Part[] = ["not_due", "1_30", "31_60", "61_90", "over_90"];

/** Each part's last day past due, so the next part starts the day after. */
const LAST_DAYS: [Part, number][] = [
  ["not_due", 0],
  ["1_30", 30],
  ["31_60", 60],
  ["61_90", 90],
];

/** Not yet due is 0 days past due or less, such as an item due on the day or after it. */
export function partOf(daysPastDue: number): Part {
  for (const [part, lastDay] of LAST_DAYS) if (daysPastDue <= lastDay) return part;
  return "over_90";
}

/** One open invoice or bill, with what's owed on it on the chosen day. */
export type Owed = {
  id: number;
  organizationId: number;
  organization: string;
  number: string;
  dueOn: string;
  cents: number;
};

export type Item = { id: number; number: string; due_on: string; days_past_due: number; part: Part; cents: bigint };
export type Sum = { cents: bigint; count: number };

export type Totals = { parts: Record<Part, Sum>; total: bigint };
export type Row = Totals & { id: number; name: string; items: Item[]; oldest: number };

const emptyTotals = (): Totals => ({
  parts: Object.fromEntries(PARTS.map((part) => [part, { cents: 0n, count: 0 }])) as Record<Part, Sum>,
  total: 0n,
});

function add(totals: Totals, item: Item): void {
  totals.parts[item.part].cents += item.cents;
  totals.parts[item.part].count += 1;
  totals.total += item.cents;
}

export function itemOf(owed: Owed, on: string): Item {
  const days = daysBetween(owed.dueOn, on);
  return {
    id: owed.id,
    number: owed.number,
    due_on: owed.dueOn,
    days_past_due: days,
    part: partOf(days),
    cents: BigInt(owed.cents),
  };
}

const folded = (name: string) => name.toLocaleUpperCase().toLowerCase();
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** A row for each organization with something owed, oldest first, then largest, then by name; and the totals of all. */
export function aged(owing: Owed[], on: string): { rows: Row[]; totals: Totals } {
  const rows = new Map<number, Row>();
  const totals = emptyTotals();
  for (const owed of owing) {
    const item = itemOf(owed, on);
    let row = rows.get(owed.organizationId);
    if (row === undefined) {
      row = { ...emptyTotals(), id: owed.organizationId, name: owed.organization, items: [], oldest: 0 };
      rows.set(owed.organizationId, row);
    }
    row.items.push(item);
    row.oldest = Math.max(row.oldest, item.days_past_due, 0);
    add(row, item);
    add(totals, item);
  }
  for (const row of rows.values()) {
    row.items.sort((a, b) => compare(a.due_on, b.due_on) || compare(a.number, b.number));
  }
  const ordered = [...rows.values()].sort(
    (a, b) =>
      b.oldest - a.oldest ||
      (a.total === b.total ? 0 : a.total > b.total ? -1 : 1) ||
      compare(folded(a.name), folded(b.name)) ||
      a.id - b.id,
  );
  return { rows: ordered, totals };
}
