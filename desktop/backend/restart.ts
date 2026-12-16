import type { Database } from "./database.js";
import { inTransaction } from "./database.js";
import type { Clock } from "./http.js";
import { openingBalance } from "./books/post.js";
import { fillSample } from "./sample.js";

export type DataStart = "sample" | "empty";

/** Work an area does once the tables are empty (the sample data does its own), such as the books posting the opening balance again from the company settings. */
export const AFTER_EMPTY: ((database: Database, clock: Clock) => void)[] = [
  // The books post the opening balance again, if the company settings still hold one.
  (database, clock) => {
    const settings = database
      .prepare('SELECT opening_balance_on AS "on", opening_balance_cents AS cents FROM company_settings WHERE id = 1')
      .get() as { on: string | null; cents: number | null } | undefined;
    if (settings?.on != null && settings.cents != null) {
      openingBalance(database, { on: settings.on, cents: settings.cents, now: clock.now() });
    }
  },
];

/** The people stay, so every record has someone who added it. */
const KEPT_ALWAYS = ["users"];
/** Starting empty leaves the company settings and logo as they are; the sample data puts the sample company back over them. */
const KEPT_WHEN_EMPTY = ["company_settings", "company_logo"];

function tablesToClear(database: Database, kind: DataStart): string[] {
  const kept = kind === "sample" ? KEPT_ALWAYS : [...KEPT_ALWAYS, ...KEPT_WHEN_EMPTY];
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
    const tables = tablesToClear(database, kind);
    for (const table of tables) database.exec(`DELETE FROM "${table}"`);
    const counted = tables.map((table) => `'${table}'`).join(", ");
    database.exec(`DELETE FROM sqlite_sequence WHERE name IN (${counted})`);
    if (kind === "sample") fillSample(database, clock);
    else for (const after of AFTER_EMPTY) after(database, clock);
  });
}
