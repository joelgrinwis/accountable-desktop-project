import type { Context } from "./http.js";
import { HttpError } from "./http.js";

export const MAX_ID = 2 ** 31 - 1;
export const CHECK_THE_FORM = "Check the form.";

/** A 422 with a message beside each bad field. */
export function fieldError(fields: Record<string, string>): HttpError {
  return new HttpError(422, CHECK_THE_FORM, fields);
}

/** A record's number from the address, or the 422 FastAPI gave for one that isn't a whole number from 1 to MAX_ID. */
export function pathId(context: Context, name: string): number {
  const text = context.params[name]!;
  const value = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  if (!(value >= 1 && value <= MAX_ID)) throw fieldError({ [name]: "Check this field" });
  return value;
}

function integerQuery(context: Context, name: string, fallback: number, least: number, most: number): number {
  const text = context.query.get(name);
  if (text === null) return fallback;
  const value = /^-?\d+$/.test(text) ? Number(text) : Number.NaN;
  if (!(value >= least && value <= most)) throw fieldError({ [name]: "Check this field" });
  return value;
}

export function pageOf(context: Context, defaultLimit: number): { limit: number; offset: number } {
  return {
    limit: integerQuery(context, "limit", defaultLimit, 1, 500),
    offset: integerQuery(context, "offset", 0, 0, MAX_ID),
  };
}

export type Person = { id: string; name: string };

/** A reply's person, or null for a record from before sign-in. */
export function person(id: string | null, name: string | null, email: string | null): Person | null {
  if (id === null || email === null) return null;
  return { id, name: (name ?? "").trim() || email };
}

/** A time from the database as the reply gives it: ISO with a Z, and no fraction when it is zero. */
export function utcTime(stored: string): string {
  const [day, time = "00:00:00"] = stored.split(" ");
  const [whole, fraction = ""] = time.split(".");
  const micros = fraction.padEnd(6, "0");
  return `${day}T${whole}${/^0*$/.test(micros) ? "" : `.${micros}`}Z`;
}

export const maybeUtcTime = (stored: string | null) => (stored === null ? null : utcTime(stored));

type Authored = {
  created_at: string;
  created_by: string | null;
  created_by_name: string | null;
  created_by_email: string | null;
  updated_at: string;
  updated_by: string | null;
  updated_by_name: string | null;
  updated_by_email: string | null;
};

/** The SQL that adds who added and who last changed each row of a table, for authorship(). */
export const WITH_NAMES = (table: string) => ({
  columns: `a.name AS created_by_name, a.email AS created_by_email, c.name AS updated_by_name, c.email AS updated_by_email`,
  joins: `LEFT JOIN users a ON a.id = ${table}.created_by LEFT JOIN users c ON c.id = ${table}.updated_by`,
});

export function authorship(row: Authored) {
  return {
    created_at: utcTime(row.created_at),
    created_by: person(row.created_by, row.created_by_name, row.created_by_email),
    updated_at: utcTime(row.updated_at),
    updated_by: person(row.updated_by, row.updated_by_name, row.updated_by_email),
  };
}

export type Row = Record<string, string | number | null>;
