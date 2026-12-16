import type { Database } from "../database.js";
import { addDays, daysBetween, rows, type Row, type Values } from "../common.js";
import { ISSUED } from "./figures.js";

/** The invoices' money for the cash flow: the payments received by day, and what is owed on each open invoice. */
export type Day = { on: string; cents: bigint; count: number };
export type CashItem = {
  id: number;
  name: string;
  organization: string | null;
  dueOn: string;
  paysOn: string;
  cents: number;
  daysPaidLate: number | null;
};

export function moved(database: Database, since: string): Day[] {
  return rows<{ paid_on: string; cents: string; count: number }>(
    database,
    "SELECT paid_on, CAST(SUM(amount_cents) AS TEXT) AS cents, COUNT(*) AS count FROM payments WHERE paid_on >= ? GROUP BY paid_on",
    since,
  ).map((row) => ({ on: row.paid_on, cents: BigInt(row.cents), count: row.count }));
}

/** From the due date to the payment that cleared it. Paying on time or early is 0, never below. */
export const daysPaidLate = (dueDate: string, clearedOn: string): number =>
  Math.max(daysBetween(clearedOn, dueDate), 0);

/** To the nearest whole day, a half rounding up, in whole numbers. 0 with nothing to average. */
export function averageDays(days: number[]): number {
  if (days.length === 0) return 0;
  const sum = days.reduce((total, each) => total + each, 0);
  return Math.floor((2 * sum + days.length) / (2 * days.length));
}

export function expected(database: Database): CashItem[] {
  const issued = rows<Row & Values>(
    database,
    `SELECT invoices.id, invoices.number, invoices.organization_id, organizations.name AS organization, invoices.due_date,
            invoices.total_cents, COALESCE(paid.paid, 0) AS paid, paid.last_paid_on
     FROM invoices
     LEFT JOIN (SELECT invoice_id, SUM(amount_cents) AS paid, MAX(paid_on) AS last_paid_on FROM payments GROUP BY invoice_id) paid
       ON paid.invoice_id = invoices.id
     LEFT JOIN organizations ON organizations.id = invoices.organization_id
     WHERE invoices.status = ?`,
    ISSUED,
  );
  const byCustomer = new Map<number | null, number[]>();
  for (const row of issued.filter((each) => (each.paid as number) >= (each.total_cents as number))) {
    const customer = row.organization_id as number | null;
    byCustomer.set(customer, [
      ...(byCustomer.get(customer) ?? []),
      daysPaidLate(row.due_date as string, row.last_paid_on as string),
    ]);
  }
  const everyone = averageDays([...byCustomer.values()].flat());
  const averages = new Map(
    [...byCustomer].filter(([customer]) => customer !== null).map(([customer, late]) => [customer, averageDays(late)]),
  );
  const items: CashItem[] = [];
  for (const row of issued) {
    const owed = (row.total_cents as number) - (row.paid as number);
    if (owed <= 0) continue;
    const average = averages.get(row.organization_id as number | null) ?? everyone;
    items.push({
      id: row.id,
      name: row.number as string,
      organization: row.organization as string | null,
      dueOn: row.due_date as string,
      paysOn: addDays(row.due_date as string, average),
      cents: owed,
      daysPaidLate: average,
    });
  }
  return items;
}
