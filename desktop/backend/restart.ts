import type { Database } from "./database.js";
import { inTransaction } from "./database.js";
import type { Clock } from "./http.js";
import { fillSample } from "./sample.js";

export type DataStart = "sample" | "empty";

/** Work an area does once the tables are empty (the sample data does its own), such as the books posting the opening balance again from the company settings. */
export const AFTER_EMPTY: ((database: Database, clock: Clock) => void)[] = [];

/** The people stay, so every record has someone who added it. */
const KEPT_ALWAYS = ["users"];
/**
 * The company settings and logo are kept too. The Python backend's sample data put the sample company's
 * back over them; when the company area brings its sample data, it takes these two out of this list.
 */
const KEPT_WHEN_EMPTY = ["company_settings", "company_logo"];

function tablesToClear(database: Database): string[] {
  const kept = [...KEPT_ALWAYS, ...KEPT_WHEN_EMPTY];
  const rows = database
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all() as { name: string }[];
  return rows.map((row) => row.name).filter((name) => !kept.includes(name));
}

/**
 * Removes every record, then adds the sample data or leaves the tables empty, all or nothing.
 * Numbers start again at 1, because the counters and the row numbers go too (B15).
 * An area's sample data must not open a transaction of its own.
 */
export function startAgain(database: Database, kind: DataStart, clock: Clock): void {
  inTransaction(database, () => {
    // Checked when the change is done, so the tables can be emptied in any order.
    database.exec("PRAGMA defer_foreign_keys = ON");
    const tables = tablesToClear(database);
    for (const table of tables) database.exec(`DELETE FROM "${table}"`);
    const counted = tables.map((table) => `'${table}'`).join(", ");
    database.exec(`DELETE FROM sqlite_sequence WHERE name IN (${counted})`);
    if (kind === "sample") fillSample(database, clock);
    else for (const after of AFTER_EMPTY) after(database, clock);
  });
}
