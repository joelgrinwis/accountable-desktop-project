import type { Database } from "../database.js";
import { ok, type Context, type Reply, type Router, HttpError } from "../http.js";
import {
  alterations,
  changed,
  invalid,
  MAX_CENTS,
  moment,
  one,
  person,
  run,
  scalar,
  sent,
  stored,
  update,
  writing,
  type Row,
  type Values,
} from "../common.js";
import * as books from "../books/post.js";
import * as v from "../forms.js";
import { check as checkLogo, type CheckedLogo } from "./logo.js";
import { numberStartingWith } from "./documents.js";
import { MAX_RATE, PER_PERCENT } from "./tax.js";

export const COMPANY_NAME_MESSAGE = "Enter the company name";
const RATE_RANGE_MESSAGE = "Enter a rate from 0 to 100%";
const RATE_DECIMALS_MESSAGE = "Use at most three decimal places";
const PAYMENT_TERMS_MESSAGE = "Enter a whole number of days from 0 to 365";
const QUOTE_PREFIX_BLANK_MESSAGE = "Enter a prefix, such as QT-";
const INVOICE_PREFIX_BLANK_MESSAGE = "Enter a prefix, such as INV-";
const PREFIX_CHARACTERS_MESSAGE = "Use up to 10 letters, digits and hyphens";
export const CLASH_MESSAGE = "Clashes with the quote prefix. Neither can start with the other, ignoring capitals";
const DESIGN_MESSAGE = "Choose a design";
const ACCENT_FORMAT_MESSAGE = "Enter a color as # and six hex digits, such as #0E6B6B";
const ACCENT_LIGHT_MESSAGE = "Too light to read on white. Choose a darker color";
const LOGO_MESSAGE = "Choose a PNG or JPEG image";
const OPENING_AMOUNT_MESSAGE = "Enter an amount in dollars and cents, such as 25,000.00";
const OPENING_LIMIT_MESSAGE = "Keep the opening balance within $1 trillion either way";
const OPENING_AMOUNT_MISSING_MESSAGE = "Enter the opening balance";
const OPENING_DATE_MESSAGE = "Choose the date of the opening balance";
const OPENING_DATE_FUTURE_MESSAGE = "The date can't be in the future";

export const FIELD_MESSAGES = {
  company_name: COMPANY_NAME_MESSAGE,
  tax_rate: RATE_RANGE_MESSAGE,
  payment_terms_days: PAYMENT_TERMS_MESSAGE,
  quote_prefix: QUOTE_PREFIX_BLANK_MESSAGE,
  invoice_prefix: INVOICE_PREFIX_BLANK_MESSAGE,
  invoice_design: DESIGN_MESSAGE,
  accent_color: ACCENT_FORMAT_MESSAGE,
  logo: LOGO_MESSAGE,
  opening_balance_cents: OPENING_AMOUNT_MESSAGE,
  opening_balance_on: OPENING_DATE_MESSAGE,
};

const DESIGNS = ["classic", "banner", "ledger"];
const refuse = (message: string): never => {
  throw new v.Refusal(message);
};

/** 8.875 is 8875: thousandths of a percent, from text as typed or a JSON number. */
function thousandthsOfText(text: string): number {
  const match = /^(?=\.?[0-9])([0-9]*)(?:\.([0-9]*))?$/.exec(text);
  if (!match) return refuse(RATE_RANGE_MESSAGE);
  const whole = match[1]!.replace(/^0+/, "");
  const places = (match[2] ?? "").replace(/0+$/, "");
  if (whole.length > String(MAX_RATE).length) return refuse(RATE_RANGE_MESSAGE);
  const wholeNumber = Number(whole || "0");
  if (wholeNumber > MAX_RATE || (wholeNumber === MAX_RATE && places)) return refuse(RATE_RANGE_MESSAGE);
  if (places.length > 3) return refuse(RATE_DECIMALS_MESSAGE);
  return wholeNumber * PER_PERCENT + Number(places.padEnd(3, "0"));
}

function thousandths(value: unknown): number {
  if (typeof value === "string") return thousandthsOfText(value.trim());
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0 || Object.is(value, -0) || value > MAX_RATE)
      return refuse(RATE_RANGE_MESSAGE);
    const written = String(value);
    return written.includes("e") ? refuse(RATE_DECIMALS_MESSAGE) : thousandthsOfText(written);
  }
  return refuse(RATE_RANGE_MESSAGE);
}

export function rateText(thousandthsOfPercent: number): string {
  const whole = Math.floor(thousandthsOfPercent / PER_PERCENT);
  const places = String(thousandthsOfPercent % PER_PERCENT)
    .padStart(3, "0")
    .replace(/0+$/, "");
  return places ? `${whole}.${places}` : String(whole);
}

function prefix(blank: string): v.Check {
  return (value) => {
    const trimmed = (v.text(value) as string).trim();
    if (!trimmed) return refuse(blank);
    if (!/^[A-Za-z0-9-]{1,10}$/.test(trimmed)) return refuse(PREFIX_CHARACTERS_MESSAGE);
    return trimmed;
  };
}

function linear(channel: number): number {
  const value = channel / 255;
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

export function contrastWithWhite(color: string): number {
  const [red, green, blue] = [1, 3, 5].map((start) => parseInt(color.slice(start, start + 2), 16)) as [
    number,
    number,
    number,
  ];
  return 1.05 / (0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue) + 0.05);
}

const accent: v.Check = (value) => {
  const trimmed = (v.text(value) as string).trim();
  if (!/^#[0-9A-Fa-f]{6}$/.test(trimmed)) return refuse(ACCENT_FORMAT_MESSAGE);
  if (contrastWithWhite(trimmed) < 4.5) return refuse(ACCENT_LIGHT_MESSAGE);
  return trimmed.toUpperCase();
};

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const email: v.Check = (value) => {
  const trimmed = v.optionalText(value) as string | null;
  if (trimmed !== null && !EMAIL.test(trimmed)) return refuse("Enter a valid email address");
  return trimmed;
};

const logoFile: v.Check = (value) => {
  if (value === null) return null;
  if (typeof value !== "string" || value.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value))
    return refuse(LOGO_MESSAGE);
  return Buffer.from(value, "base64");
};

const openingCents: v.Check = (value) => {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isInteger(value)) throw new Error("not whole cents");
  if (Math.abs(value) > MAX_CENTS) return refuse(OPENING_LIMIT_MESSAGE);
  return value;
};

const SPEC: v.Spec = {
  company_name: { check: v.name(COMPANY_NAME_MESSAGE) },
  address: { check: v.optionalText },
  email: { check: email },
  phone: { check: v.optionalText },
  tax_label: { check: v.optionalText },
  tax_rate: { check: thousandths },
  payment_terms_days: { check: v.strictInt(0, 365) },
  quote_prefix: { check: prefix(QUOTE_PREFIX_BLANK_MESSAGE) },
  invoice_prefix: { check: prefix(INVOICE_PREFIX_BLANK_MESSAGE) },
  invoice_design: {
    check: (value) => {
      if (typeof value !== "string" || !DESIGNS.includes(value)) throw new Error("not a design");
      return value;
    },
  },
  accent_color: { check: accent },
  logo: { check: logoFile },
  opening_balance_cents: { check: openingCents },
  opening_balance_on: { check: v.nullable(v.isoDate) },
};

type SettingsRow = Row & Values;

function read(database: Database): SettingsRow {
  if (scalar(database, "SELECT 1 FROM company_settings WHERE id = 1") === null) ensureRow(database);
  return one<SettingsRow>(
    database,
    `SELECT company_settings.*, users.name AS updated_by_name, users.email AS updated_by_email,
            company_logo.media_type AS logo_media_type, company_logo.width AS logo_width, company_logo.height AS logo_height
     FROM company_settings
     LEFT JOIN users ON company_settings.updated_by = users.id
     LEFT JOIN company_logo ON company_logo.id = company_settings.id
     WHERE company_settings.id = 1`,
  )!;
}

/** The one settings row a new database starts with. */
export function ensureRow(database: Database, at = new Date()): void {
  const when = stored(at);
  run(database, "INSERT OR IGNORE INTO company_settings (id, created_at, updated_at) VALUES (1, ?, ?)", when, when);
}

function reply(row: SettingsRow) {
  return {
    company_name: row.company_name,
    address: row.address,
    email: row.email,
    phone: row.phone,
    tax_label: row.tax_label,
    tax_rate: rateText(row.tax_rate as number),
    payment_terms_days: row.payment_terms_days,
    quote_prefix: row.quote_prefix,
    invoice_prefix: row.invoice_prefix,
    invoice_design: row.invoice_design,
    accent_color: row.accent_color,
    logo:
      row.logo_media_type === null
        ? null
        : { media_type: row.logo_media_type, width: row.logo_width, height: row.logo_height },
    opening_balance_cents: row.opening_balance_cents,
    opening_balance_on: row.opening_balance_on,
    updated_at: sent(row.updated_at),
    updated_by: person(row.updated_by, row.updated_by_name, row.updated_by_email),
  };
}

function writeLogo(database: Database, sentValues: Values, checked: CheckedLogo | null, now: Date): boolean {
  if (!("logo" in sentValues)) return false;
  const data = sentValues.logo as Buffer | null;
  const saved = scalar<Uint8Array>(database, "SELECT image FROM company_logo WHERE id = 1");
  if (data !== null && saved !== null && Buffer.from(saved).equals(data)) return false;
  if (data === null && saved === null) return false;
  run(database, "DELETE FROM company_logo");
  if (data !== null && checked !== null) {
    run(
      database,
      "INSERT INTO company_logo (id, image, media_type, width, height, created_at, updated_at) VALUES (1, ?, ?, ?, ?, ?, ?)",
      data,
      checked.media_type,
      checked.width,
      checked.height,
      stored(now),
      stored(now),
    );
  }
  return true;
}

const clash = (quote: string, invoice: string): boolean => {
  const [a, b] = [quote.toLowerCase(), invoice.toLowerCase()];
  return a.startsWith(b) || b.startsWith(a);
};

function openingBalanceProblems(after: Values, savedOn: string | null, today: string): Record<string, string> {
  const cents = after.opening_balance_cents;
  const on = after.opening_balance_on as string | null;
  if (cents !== null && on === null) return { opening_balance_on: OPENING_DATE_MESSAGE };
  if (on !== null && cents === null) return { opening_balance_cents: OPENING_AMOUNT_MISSING_MESSAGE };
  if (on !== null && on !== savedOn && on > today) return { opening_balance_on: OPENING_DATE_FUTURE_MESSAGE };
  return {};
}

function refuseWhatBreaksTheRules(database: Database, saved: SettingsRow, fields: Values, today: string): void {
  const after: Values = { ...saved, ...fields };
  const problems: Record<string, string> = {};
  if (after.company_name === null) problems.company_name = COMPANY_NAME_MESSAGE;
  if (clash(after.quote_prefix as string, after.invoice_prefix as string)) problems.invoice_prefix = CLASH_MESSAGE;
  for (const [field, other] of [
    ["quote_prefix", "invoice"],
    ["invoice_prefix", "quote"],
  ] as const) {
    if (field in problems || after[field] === saved[field]) continue;
    const taken = numberStartingWith(database, other, after[field] as string);
    if (taken !== null) problems[field] = `Clashes with ${other} ${taken}, which starts with it, ignoring capitals`;
  }
  Object.assign(problems, openingBalanceProblems(after, saved.opening_balance_on as string | null, today));
  if (Object.keys(problems).length > 0) throw invalid(problems);
}

function postOpeningBalance(database: Database, before: SettingsRow, after: SettingsRow, now: Date): void {
  if (
    before.opening_balance_cents === after.opening_balance_cents &&
    before.opening_balance_on === after.opening_balance_on
  )
    return;
  const had = before.opening_balance_cents !== null;
  const has = after.opening_balance_cents !== null;
  if (had) {
    books.reverse(database, books.OPENING_BALANCE_SOURCE, {
      event: has ? "opening_balance_changed" : "opening_balance_cleared",
      now,
    });
  }
  if (has) {
    books.openingBalance(database, {
      on: after.opening_balance_on as string,
      cents: after.opening_balance_cents as number,
      now,
      event: had ? "opening_balance_changed" : "opening_balance_set",
    });
  }
}

function save(context: Context): Reply {
  const sentValues = v.read(context.body, SPEC, FIELD_MESSAGES);
  const { today, now } = moment(context.clock);
  const checked = sentValues.logo ? checkLogo(sentValues.logo as Buffer) : null;
  const fields = Object.fromEntries(Object.entries(sentValues).filter(([name]) => name !== "logo"));
  return writing(context.database, () => {
    const saved = read(context.database);
    refuseWhatBreaksTheRules(context.database, saved, fields, today);
    const altered = alterations(fields, saved);
    if (writeLogo(context.database, sentValues, checked, now) || Object.keys(altered).length > 0) {
      update(context.database, "company_settings", "id = 1", { ...altered, ...changed(now) });
    }
    postOpeningBalance(context.database, saved, read(context.database), now);
    return ok(reply(read(context.database)));
  });
}

function logo(context: Context): Reply {
  const found = one<{ id: number; image: Uint8Array; media_type: string }>(
    context.database,
    "SELECT id, image, media_type FROM company_logo",
  );
  if (!found) throw new HttpError(404, "No logo");
  // The picture itself, with its type, as a browser would be given it.
  return {
    status: 200,
    body: new Uint8Array(found.image),
    headers: { "content-type": found.media_type, "x-content-type-options": "nosniff" },
  };
}

export function settingsRoutes(router: Router): void {
  router.get("/api/settings", (context) => ok(reply(read(context.database))));
  router.add("PATCH", "/api/settings", save);
  router.get("/api/settings/logo", logo);
}
