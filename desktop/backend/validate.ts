import { MAX_ID, fieldError } from "./support.js";

/** A value a field refuses. With a message it is the check's own; without one the field's usual message is shown. */
export class Invalid extends Error {}

export const MAX_VALUE = 1_000_000_000_000;
export const MAX_CENTS = MAX_VALUE * 100;
export const NAME_MESSAGE = "Enter a name";
const UNSTORABLE = "Use plain text here";

export type Parser<T> = (value: unknown) => T;
export type Field<T = unknown> = { parse: Parser<T>; required?: boolean; nullable?: boolean; default?: T };

/** Text a database can store: no NUL, and no character with no valid encoding. */
function storable(text: string): string {
  if (text.includes("\0") || !text.isWellFormed()) throw new Invalid(UNSTORABLE);
  return text;
}

const text = (value: unknown): string => {
  if (typeof value !== "string") throw new Invalid();
  return value;
};

export const name: Parser<string> = (value) => {
  const trimmed = text(value).trim();
  if (!trimmed) throw new Invalid(NAME_MESSAGE);
  return storable(trimmed);
};

export const optionalText: Parser<string | null> = (value) => {
  if (value === null) return null;
  return storable(text(value).trim()) || null;
};

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export const email: Parser<string | null> = (value) => {
  const found = optionalText(value);
  if (found !== null && !EMAIL.test(found)) throw new Invalid("Enter a valid email address");
  return found;
};

const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:(?!\d)/i;
const WEBSITE_MESSAGE = "Enter a website address, such as https://example.com";
export const website: Parser<string | null> = (value) => {
  let found = optionalText(value);
  if (found === null) return null;
  if (!HAS_SCHEME.test(found)) found = `https://${found}`;
  // new URL would repair "http:example.com" and "https:////example.com", which are no address.
  if (!/^https?:\/\/[^/]/i.test(found)) throw new Invalid(WEBSITE_MESSAGE);
  try {
    const url = new URL(found);
    if (!["http:", "https:"].includes(url.protocol) || !url.hostname || /\s/.test(found))
      throw new Invalid(WEBSITE_MESSAGE);
  } catch {
    throw new Invalid(WEBSITE_MESSAGE);
  }
  return found;
};

function wholeNumber(value: unknown, strict: boolean): number {
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (!strict && typeof value === "string" && /^\s*[+-]?\d+\s*$/.test(value)) return Number(value);
  throw new Invalid();
}

function inRange(value: number, least: number, most: number): number {
  if (value < least || value > most) throw new Invalid();
  return value;
}

/** A record's id in a body: a whole number from 1 to the largest id. */
export const id: Parser<number> = (value) => inRange(wholeNumber(value, false), 1, MAX_ID);
export const dollars: Parser<number> = (value) => inRange(wholeNumber(value, true), 0, MAX_VALUE);
export const cents: Parser<number> = (value) => inRange(wholeNumber(value, true), 0, MAX_CENTS);
export const probability: Parser<number> = (value) => inRange(wholeNumber(value, true), 0, 100);
export const strictBoolean: Parser<boolean> = (value) => {
  if (typeof value !== "boolean") throw new Invalid();
  return value;
};

export function oneOf<T extends string>(...allowed: readonly T[]): Parser<T> {
  return (value) => {
    if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) throw new Invalid();
    return value as T;
  };
}

/** A calendar day, "YYYY-MM-DD". */
export const day: Parser<string> = (value) => {
  const found = text(value);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(found);
  if (!match) throw new Invalid();
  // Date.UTC reads a year under 100 as 19xx, so the year is set apart.
  const date = new Date(0);
  date.setUTCFullYear(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (date.toISOString().slice(0, 10) !== found || Number(match[1]) < 1) throw new Invalid();
  return found;
};

const TIME = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i;

/** A time with or without a zone, stored in UTC as the database keeps it: a time with no zone is read as UTC. */
export const incomingTime: Parser<string> = (value) => {
  const match = typeof value === "string" ? TIME.exec(value.trim()) : null;
  if (!match) throw new Invalid();
  const [, date, clock = "00:00", seconds = "00", fraction = "", zone = "Z"] = match;
  const offset = zone.toUpperCase() === "Z" ? "Z" : `${zone.slice(0, 3)}:${zone.slice(-2)}`;
  const parsed = new Date(`${date}T${clock}:${seconds}${offset}`);
  // The calendar runs from year 1 to year 9999, as the database's dates do.
  if (Number.isNaN(parsed.getTime()) || parsed.getUTCFullYear() < 1 || parsed.getUTCFullYear() > 9999)
    throw new Invalid();
  const iso = parsed.toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 19)}.${fraction.padEnd(6, "0")}`;
};

export type Schema = Record<string, Field>;
export type Messages = Record<string, string>;

const CHECK_THIS = "Check this field";

function readField(spec: Field, given: unknown, message: string): unknown {
  try {
    return given === null && spec.nullable ? null : spec.parse(given);
  } catch (error) {
    if (!(error instanceof Invalid)) throw error;
    throw new Invalid(error.message || message);
  }
}

/**
 * Reads a request's body against a schema. A new record (`partial` false) gets each field's default, and a
 * field with none must be sent. An edit (`partial` true) keeps only the fields that were sent. A field the
 * schema doesn't name is ignored, which is how who added or changed a record can't be set from outside.
 */
export function readBody(body: unknown, schema: Schema, messages: Messages, partial: boolean): Record<string, unknown> {
  if (body === null || typeof body !== "object" || Array.isArray(body)) throw fieldError({ body: CHECK_THIS });
  const sent = body as Record<string, unknown>;
  const values: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  for (const [field, spec] of Object.entries(schema)) {
    const message = messages[field] ?? CHECK_THIS;
    if (field in sent) {
      try {
        values[field] = readField(spec, sent[field], message);
      } catch (error) {
        errors[field] = (error as Error).message;
      }
    } else if (!partial) {
      if (spec.required) errors[field] = message;
      else values[field] = spec.default ?? null;
    }
  }
  if (Object.keys(errors).length > 0) throw fieldError(errors);
  return values;
}
