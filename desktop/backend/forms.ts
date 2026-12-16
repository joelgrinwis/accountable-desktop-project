import { invalid, MAX_CENTS, MAX_ID } from "./common.js";
import { HttpError } from "./http.js";

/** Thrown by a check for a value that is the right kind but breaks a rule, with the rule's own message. */
export class Refusal extends Error {}

export type Check = (value: unknown) => unknown;
export type Spec = Record<string, { check: Check; required?: boolean; message?: string }>;

/** Several bad fields at once, such as the places inside a list of lines. */
export class Problems extends Error {
  constructor(readonly fields: Record<string, string>) {
    super("Check the form.");
  }
}

/** A list of records, each read against its own spec. A line is keyed by its whole place, such as lines.2.quantity. */
export function list(
  name: string,
  spec: Spec,
  messages: Record<string, string>,
  limit: { max: number; message: string; before?: boolean },
): Check {
  return (value) => {
    if (!Array.isArray(value)) throw new Error("not a list");
    if (limit.before && value.length > limit.max) throw new Refusal(limit.message);
    const problems: Record<string, string> = {};
    const items = value.map((item, place) => {
      try {
        return read(item, spec, messages);
      } catch (error) {
        if (error instanceof HttpError && error.fields) {
          const isBody = "body" in error.fields;
          if (isBody) problems[`${name}.${place}`] = messages[name] ?? "Check this field";
          else
            for (const [field, message] of Object.entries(error.fields))
              problems[`${name}.${place}.${field}`] = message;
          return null;
        }
        throw error;
      }
    });
    if (Object.keys(problems).length > 0) throw new Problems(problems);
    if (!limit.before && value.length > limit.max) throw new Refusal(limit.message);
    return items;
  };
}
export const MISSING = Symbol("missing");

export function isStorable(text: string): boolean {
  if (text.includes("\u0000")) return false;
  return !/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(text);
}

const storable = (text: string): string => {
  if (!isStorable(text)) throw new Refusal("Use plain text here");
  return text;
};

/** Reads a JSON body against a spec. Unknown fields are ignored. Fields that were sent are returned; every bad one is reported. */
export function read(body: unknown, spec: Spec, messages: Record<string, string>): Record<string, unknown> {
  const object =
    body !== null && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  if (object === null) throw invalid({ body: "Check this field" });
  const values: Record<string, unknown> = {};
  const problems: Record<string, string> = {};
  for (const [name, field] of Object.entries(spec)) {
    const fallback = field.message ?? messages[name] ?? "Check this field";
    if (!(name in object)) {
      if (field.required) problems[name] = fallback;
      continue;
    }
    try {
      const value = object[name];
      values[name] = typeof value === "string" ? field.check(storable(value)) : field.check(value);
    } catch (error) {
      if (error instanceof Problems) Object.assign(problems, error.fields);
      else problems[name] = error instanceof Refusal ? error.message : fallback;
    }
  }
  if (Object.keys(problems).length > 0) throw invalid(problems);
  return values;
}

export const text: Check = (value) => {
  if (typeof value !== "string") throw new Error("not text");
  return value;
};

/** Spaces at the ends dropped, blank kept as null. */
export const optionalText: Check = (value) => {
  if (value === null) return null;
  const trimmed = (text(value) as string).trim();
  return trimmed === "" ? null : trimmed;
};

export function name(blankMessage: string): Check {
  return (value) => {
    const trimmed = (text(value) as string).trim();
    if (!trimmed) throw new Refusal(blankMessage);
    return trimmed;
  };
}

export function strictInt(min: number, max: number): Check {
  return (value) => {
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw new Error("bad int");
    return value;
  };
}

export const cents = strictInt(0, MAX_CENTS);
export const id = strictInt(1, MAX_ID);
export const boolean: Check = (value) => {
  if (typeof value !== "boolean") throw new Error("not boolean");
  return value;
};

export function nullable(check: Check): Check {
  return (value) => (value === null ? null : check(value));
}

export function isoDate(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("not a date");
  const at = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== value) throw new Error("not a date");
  return value;
}

/** Characters in a string, as Python counts them. */
export const length = (value: string): number => [...value].length;
