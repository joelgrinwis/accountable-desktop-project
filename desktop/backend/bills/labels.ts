/** A bill's name for the books' entries: its number and supplier, for many bills in one read. */
import type { Database } from "../database.js";
import { all, marks } from "../sql.js";

/** Such as "8841 from Northwind Software", for each bill among the ids that still exists. */
export function billLabels(database: Database, ids: number[]): Map<number, string> {
  if (ids.length === 0) return new Map();
  const rows = all<{ id: number; bill_number: string; name: string }>(
    database,
    `SELECT bills.id, bills.bill_number, organizations.name FROM bills
     JOIN organizations ON organizations.id = bills.organization_id WHERE bills.id IN (${marks(ids.length)})`,
    ...ids,
  );
  return new Map(rows.map((row) => [row.id, `${row.bill_number} from ${row.name}`]));
}
