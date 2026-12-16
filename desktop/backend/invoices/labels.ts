import type { Database } from "../database.js";
import { rows } from "../common.js";

/** An invoice's name for the books' entries: its number. A draft has none, and a deleted one is missing. */
export function labels(database: Database, ids: number[]): Map<number, string> {
  if (ids.length === 0) return new Map();
  const found = rows<{ id: number; number: string | null }>(
    database,
    `SELECT id, number FROM invoices WHERE id IN (${ids.map(() => "?").join(",")})`,
    ...ids,
  );
  return new Map(found.filter((row) => row.number).map((row) => [row.id, row.number!]));
}
