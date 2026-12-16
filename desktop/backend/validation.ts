import { HttpError } from "./http.js";
import { isRealDay } from "./dates.js";

export const MAX_ID = 2 ** 31 - 1;
export const MAX_CENTS = 1_000_000_000_000 * 100;
export const CHECK_THIS_FIELD = "Check this field";

/** The bad fields of a request, each with one message, the first one found. */
export class Problems {
  readonly fields: Record<string, string> = {};

  add(field: string, message: string): void {
    this.fields[field] ??= message;
  }

  throwIfAny(): void {
    if (Object.keys(this.fields).length > 0) throw new HttpError(422, "Check the form.", this.fields);
  }
}

/** A whole number in the range, as a number or as digits, or undefined. */
export function wholeNumber(value: unknown, min: number, max: number): number | undefined {
  const number = typeof value === "string" && /^\s*[+-]?\d+\s*$/.test(value) ? Number(value) : value;
  return typeof number === "number" && Number.isInteger(number) && number >= min && number <= max ? number : undefined;
}

/** A path's id, or a 422 beside the path's own name. */
export function pathId(params: Record<string, string>, name: string): number {
  const id = wholeNumber(params[name], 1, MAX_ID);
  if (id === undefined) throw new HttpError(422, "Check the form.", { [name]: CHECK_THIS_FIELD });
  return id;
}

export function validDay(value: unknown): string | undefined {
  return typeof value === "string" && isRealDay(value) ? value : undefined;
}

/** Text a database can store: no NUL and no unpaired surrogate. */
export function isStorable(text: string): boolean {
  return (
    !text.includes("\u0000") && !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(text)
  );
}

/** Blank text is none, as the forms mean it. */
export function optionalText(value: string | null): string | null {
  return value === null ? null : value.trim() || null;
}

export function bodyObject(body: unknown, problems: Problems): Record<string, unknown> {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    problems.add("body", CHECK_THIS_FIELD);
    return {};
  }
  return body as Record<string, unknown>;
}
