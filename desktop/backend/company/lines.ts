import type { Database } from "../database.js";
import { insert, rows, run, update, type Row } from "../common.js";
import * as tax from "./tax.js";

export type LineReply = {
  id: number;
  product_id: number;
  name: string;
  description: string | null;
  quantity: number;
  unit_price_cents: number;
  amount_cents: number;
};

export function lineReply(row: Row): LineReply {
  const quantity = row.quantity as number;
  const price = row.unit_price_cents as number;
  return {
    id: row.id,
    product_id: row.product_id as number,
    name: row.name as string,
    description: row.description as string | null,
    quantity,
    unit_price_cents: price,
    amount_cents: tax.lineAmount({ quantity, unit_price_cents: price }),
  };
}

export function documentFigures(lines: Row[], rate: number): { lines: LineReply[]; totals: tax.Totals } {
  const replies = lines.map(lineReply);
  return { lines: replies, totals: tax.totals(replies, rate) };
}

export type LineToSave = {
  id: number | null;
  product_id: number;
  name: string;
  description: string | null;
  quantity: number;
  unit_price_cents: number;
};

export const savedLine = (row: Row): LineToSave => ({
  id: row.id,
  product_id: row.product_id as number,
  name: row.name as string,
  description: row.description as string | null,
  quantity: row.quantity as number,
  unit_price_cents: row.unit_price_cents as number,
});

export type LinesTable = { table: "quote_lines" | "invoice_lines"; document: "quote_id" | "invoice_id" };
export const QUOTE_LINES: LinesTable = { table: "quote_lines", document: "quote_id" };
export const INVOICE_LINES: LinesTable = { table: "invoice_lines", document: "invoice_id" };

export function linesOf(database: Database, where: LinesTable, documentId: number): Row[] {
  return rows(database, `SELECT * FROM ${where.table} WHERE ${where.document} = ? ORDER BY position`, documentId);
}

const written = (line: LineToSave): string =>
  JSON.stringify([line.id, line.product_id, line.name, line.description, line.quantity, line.unit_price_cents]);

/** Whether saving these lines would leave them as they are, so the save isn't a change. */
export function sameLines(saved: Row[], lines: LineToSave[]): boolean {
  return JSON.stringify(saved.map((row) => written(savedLine(row)))) === JSON.stringify(lines.map(written));
}

/** Removes the lines left out, saves the kept ones in their new places, and adds the new ones. */
export function writeLines(
  database: Database,
  where: LinesTable,
  documentId: number,
  lines: LineToSave[],
  stamp: string,
): void {
  const kept = lines.filter((line) => line.id !== null).map((line) => line.id as number);
  run(
    database,
    `DELETE FROM ${where.table} WHERE ${where.document} = ?${kept.length ? ` AND id NOT IN (${kept.map(() => "?").join(",")})` : ""}`,
    documentId,
    ...kept,
  );
  const stampColumn = where.table === "quote_lines" ? { updated_at: stamp } : {};
  for (const [index, line] of lines.entries()) {
    const values = {
      position: index + 1,
      description: line.description,
      quantity: line.quantity,
      unit_price_cents: line.unit_price_cents,
      ...stampColumn,
    };
    if (line.id !== null) update(database, where.table, "id = ?", values, line.id);
    else
      insert(database, where.table, {
        ...values,
        [where.document]: documentId,
        product_id: line.product_id,
        name: line.name,
        created_at: stamp,
      });
  }
}
