import type { Database } from "../database.js";
import { one, run, scalar, type Row, type Values } from "../common.js";

export type DocumentKind = "quote" | "invoice";
export const DIGITS = 4;

export type Settings = Row & {
  company_name: string | null;
  address: string | null;
  email: string | null;
  phone: string | null;
  tax_label: string | null;
  tax_rate: number;
  payment_terms_days: number;
  quote_prefix: string;
  invoice_prefix: string;
  invoice_design: string;
  accent_color: string;
  opening_balance_cents: number | null;
  opening_balance_on: string | null;
  updated_at: string;
  updated_by: string | null;
};

export type Company = { name: string | null; address: string | null; email: string | null; phone: string | null };

export function currentSettings(database: Database): Settings {
  const found = one<Settings>(database, "SELECT * FROM company_settings WHERE id = 1");
  if (found) return found;
  // A new database starts with the one row, as the Python migration added it.
  const at = new Date().toISOString().replace("T", " ").replace("Z", "000").slice(0, 26);
  run(database, "INSERT INTO company_settings (id, created_at, updated_at) VALUES (1, ?, ?)", at, at);
  return one<Settings>(database, "SELECT * FROM company_settings WHERE id = 1")!;
}

/** The company's details and the tax as the settings have them, named as a quote or invoice fixes them. */
export function detailsNow(settings: Settings): Values {
  return {
    company_name: settings.company_name,
    company_address: settings.address,
    company_email: settings.email,
    company_phone: settings.phone,
    tax_label: settings.tax_label,
    tax_rate: settings.tax_rate,
  };
}

export function companyIn(details: Values): Company {
  return {
    name: details.company_name as string | null,
    address: details.company_address as string | null,
    email: details.company_email as string | null,
    phone: details.company_phone as string | null,
  };
}

export type Logo = { image: Uint8Array; media_type: string; width: number; height: number };

export function currentLogo(database: Database): Logo | null {
  return one<Logo & { id: number }>(database, "SELECT id, image, media_type, width, height FROM company_logo") ?? null;
}

export type Taken = { number: string; count: number };

/** The next number for a quote or invoice. Take it inside the transaction that saves the document. */
export function take(database: Database, kind: DocumentKind): Taken {
  const last = scalar(database, "SELECT last_number FROM number_counters WHERE kind = ?", kind);
  const count = last === null ? 1 : last + 1;
  if (last === null) {
    const at = new Date().toISOString().replace("T", " ").replace("Z", "000");
    run(
      database,
      "INSERT INTO number_counters (kind, last_number, created_at, updated_at) VALUES (?, ?, ?, ?)",
      kind,
      count,
      at,
      at,
    );
  } else run(database, "UPDATE number_counters SET last_number = ? WHERE kind = ?", count, kind);
  const prefix = currentSettings(database)[kind === "quote" ? "quote_prefix" : "invoice_prefix"];
  return { number: `${prefix}${String(count).padStart(DIGITS, "0")}`, count };
}

const NUMBER_COLUMNS: Record<DocumentKind, string> = { quote: "quotes", invoice: "invoices" };

/** The first number of this kind that starts with the prefix, ignoring capitals, or null. */
export function numberStartingWith(database: Database, kind: DocumentKind, prefix: string): string | null {
  const escaped = prefix.toLowerCase().replace(/[\\%_]/g, (character) => `\\${character}`);
  return scalar<string>(
    database,
    `SELECT number FROM ${NUMBER_COLUMNS[kind]} WHERE lower(number) LIKE ? ESCAPE '\\' ORDER BY number LIMIT 1`,
    `${escaped}%`,
  );
}
