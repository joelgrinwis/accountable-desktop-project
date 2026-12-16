import type { Database } from "./database.js";
import { USER } from "./user.js";
import { type Clock, HttpError } from "./http.js";

export type Row = Record<string, unknown> & { id: number };
export type Values = Record<string, unknown>;
type Param = string | number | bigint | null | Uint8Array;

export const MAX_VALUE = 1_000_000_000_000;
export const MAX_CENTS = MAX_VALUE * 100;
export const MAX_ID = 2 ** 31 - 1;

export function rows<T = Row>(database: Database, sql: string, ...params: Param[]): T[] {
  return database.prepare(sql).all(...params) as unknown as T[];
}

export function one<T = Row>(database: Database, sql: string, ...params: Param[]): T | undefined {
  return database.prepare(sql).get(...params) as unknown as T | undefined;
}

export function run(database: Database, sql: string, ...params: Param[]): number {
  return Number(database.prepare(sql).run(...params).lastInsertRowid);
}

export function scalar<T = number>(database: Database, sql: string, ...params: Param[]): T | null {
  const row = database.prepare(sql).get(...params) as Record<string, T> | undefined;
  return row === undefined ? null : (Object.values(row)[0] ?? null);
}

/** INSERT or UPDATE from an object of columns, returning the new id for an insert. */
export function insert(database: Database, table: string, values: Values): number {
  const names = Object.keys(values);
  const sql = `INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`;
  return run(database, sql, ...names.map((name) => values[name] as Param));
}

export function update(database: Database, table: string, where: string, values: Values, ...params: Param[]): void {
  const names = Object.keys(values);
  if (names.length === 0) return;
  run(
    database,
    `UPDATE ${table} SET ${names.map((name) => `${name} = ?`).join(", ")} WHERE ${where}`,
    ...names.map((name) => values[name] as Param),
    ...params,
  );
}

// ---- time: stored as SQLAlchemy stored it, sent as the Python API sent it ----

/** A moment as the database keeps it: YYYY-MM-DD HH:MM:SS.ffffff in UTC. */
export function stored(at: Date): string {
  const text = at.toISOString();
  return `${text.slice(0, 10)} ${text.slice(11, 19)}.${text.slice(20, 23)}000`;
}

/** A stored moment as the API sends it: ISO with a Z, and a fraction only when there is one. */
export function sent(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const [day, time] = String(value).split(" ");
  const [clock, fraction = ""] = time!.split(".");
  const micro = fraction.padEnd(6, "0").slice(0, 6);
  return `${day}T${clock}${/^0*$/.test(micro) ? "" : `.${micro}`}Z`;
}

export function addDays(day: string, days: number): string {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

export function daysBetween(later: string, earlier: string): number {
  return Math.round((Date.parse(`${later}T00:00:00Z`) - Date.parse(`${earlier}T00:00:00Z`)) / 86_400_000);
}

export function localDay(at: Date): string {
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
}

// ---- who ----

export type Person = { id: string; name: string };

export function person(id: unknown, name: unknown, email: unknown): Person | null {
  if (id === null || id === undefined || email === null || email === undefined) return null;
  const shown = typeof name === "string" && name.trim() ? name.trim() : String(email);
  return { id: String(id), name: shown };
}

export const WITH_NAMES_COLUMNS = `
  added_by.name AS created_by_name, added_by.email AS created_by_email,
  changed_by.name AS updated_by_name, changed_by.email AS updated_by_email`;

export function withNames(table: string): { columns: string; joins: string } {
  return {
    columns: WITH_NAMES_COLUMNS,
    joins: `LEFT JOIN users added_by ON ${table}.created_by = added_by.id
            LEFT JOIN users changed_by ON ${table}.updated_by = changed_by.id`,
  };
}

export function authorship(row: Row): Values {
  return {
    created_at: sent(row.created_at),
    created_by: person(row.created_by, row.created_by_name, row.created_by_email),
    updated_at: sent(row.updated_at),
    updated_by: person(row.updated_by, row.updated_by_name, row.updated_by_email),
  };
}

export function added(at: Date): Values {
  return { created_by: USER.id, created_at: stored(at), updated_by: USER.id, updated_at: stored(at) };
}

export function changed(at: Date): Values {
  return { updated_by: USER.id, updated_at: stored(at) };
}

/** The fields a save would really alter. A save that alters nothing isn't a change. */
export function alterations(fields: Values, current: Row): Values {
  return Object.fromEntries(Object.entries(fields).filter(([name, value]) => current[name] !== value));
}

// ---- transactions and the clock ----

export function writing<T>(database: Database, work: () => T): T {
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    database.exec("COMMIT");
    return result;
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

export type Moment = { today: string; now: Date };
export function moment(clock: Clock): Moment {
  return { today: clock.today(), now: clock.now() };
}

// ---- refusals ----

export const notFound = (what: string): HttpError => new HttpError(404, `${what} not found`);
export const conflict = (message: string): HttpError => new HttpError(409, message);
export const invalid = (fields: Record<string, string>): HttpError => new HttpError(422, "Check the form.", fields);

/** A path id such as {product_id}: a whole number from 1 to MAX_ID, or a 422 as the framework gave. */
export function pathId(value: string | undefined, name = "id"): number {
  if (value === undefined || !/^\d+$/.test(value) || Number(value) < 1 || Number(value) > MAX_ID) {
    throw new HttpError(422, "Check the form.", { [name]: "Check this field" });
  }
  return Number(value);
}

export function queryId(query: URLSearchParams, name: string): number | null {
  const value = query.get(name);
  if (value === null) return null;
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > MAX_ID) {
    throw new HttpError(422, "Check the form.", { [name]: "Check this field" });
  }
  return Number(value);
}
