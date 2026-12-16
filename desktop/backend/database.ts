import { readFileSync } from "node:fs";
import { mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type Database = DatabaseSync;

const here = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA = path.join(here, "schema.sql");

function hasTables(database: Database): boolean {
  return database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' LIMIT 1").get() !== undefined;
}

/**
 * Opens the app's SQLite file, or a new one, with foreign keys enforced as the Python backend did.
 * A new file gets the tables; the sample data is added by the caller.
 */
export function openDatabase(file: string): Database {
  if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });
  const database = new DatabaseSync(file);
  database.exec("PRAGMA foreign_keys = ON");
  // Takes the place of SQLite's own lower(), which knows only A to Z, so search ignores case in every language (K2).
  database.function("lower", { deterministic: true }, (value) =>
    typeof value === "string" ? value.toLowerCase() : value,
  );
  if (file !== ":memory:") database.exec("PRAGMA journal_mode = DELETE");
  if (!hasTables(database)) database.exec(readFileSync(SCHEMA, "utf8"));
  return database;
}

/** Runs the changes together, or none of them if one throws. */
export function inTransaction<T>(database: Database, change: () => T): T {
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = change();
    database.exec("COMMIT");
    return result;
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}
