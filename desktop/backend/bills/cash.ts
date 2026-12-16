/**
 * The bills' money for the cash flow: the bills marked paid, at their totals with tax, by the day
 * they were paid, and each unpaid bill's total, expected on its due date.
 */
import type { Cash, CashItem, Day } from "../registry.js";
import type { Database } from "../database.js";
import { allBig, all } from "../sql.js";

function moved(database: Database, since: string): Day[] {
  const rows = allBig(
    database,
    `SELECT paid_on, SUM(amount_cents + tax_cents) AS cents, COUNT(*) AS count FROM bills
     WHERE paid_on >= ? GROUP BY paid_on`,
    since,
  );
  return rows.map((row) => ({ on: row.paid_on as string, cents: row.cents as bigint, count: Number(row.count) }));
}

function expected(database: Database): CashItem[] {
  const rows = all<{ id: number; bill_number: string; name: string; due_date: string; cents: number }>(
    database,
    `SELECT bills.id, bills.bill_number, organizations.name, bills.due_date, bills.amount_cents + bills.tax_cents AS cents
     FROM bills JOIN organizations ON organizations.id = bills.organization_id WHERE bills.paid_on IS NULL`,
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.bill_number,
    organization: row.name,
    dueOn: row.due_date,
    paysOn: row.due_date,
    cents: row.cents,
    daysPaidLate: null,
  }));
}

export const BILLS_CASH: Cash = { flow: "out", moved, expected };
