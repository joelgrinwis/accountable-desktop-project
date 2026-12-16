import type { Database } from "../database.js";
import { changed, run, update } from "../common.js";
import * as books from "../books/post.js";
import type { Clock } from "../http.js";
import { firstDay, lastMonths } from "../months.js";
import { check } from "./logo.js";
import { ensureRow } from "./settings.js";
import { SAMPLE_LOGO } from "./sample-logo.js";
import { stored } from "../common.js";

export const SAMPLE_COMPANY = {
  company_name: "Plainsong Systems",
  address: "48 Orchard Row, Suite 210\nBrooklyn, NY 11201",
  email: "accounts@plainsong.example",
  phone: "(718) 555-0142",
  tax_label: "Sales tax",
  tax_rate: 8875,
  payment_terms_days: 30,
  quote_prefix: "QT-",
  invoice_prefix: "INV-",
  invoice_design: "banner",
  accent_color: "#0E6B6B",
};

const SAMPLE_OPENING_BALANCE_CENTS = 4_000_000;

/** The first day of the cash flow's first month, so its balance line covers the whole year. */
export const openingDay = (today: string): string => firstDay(lastMonths(today)[0]!);

export function fillCompanySample(database: Database, clock: Clock): void {
  const today = clock.today();
  const now = clock.now();
  ensureRow(database, now);
  update(database, "company_settings", "id = 1", {
    ...SAMPLE_COMPANY,
    opening_balance_cents: SAMPLE_OPENING_BALANCE_CENTS,
    opening_balance_on: openingDay(today),
    ...changed(now),
  });
  books.openingBalance(database, { on: openingDay(today), cents: SAMPLE_OPENING_BALANCE_CENTS, now });
  const checked = check(SAMPLE_LOGO);
  run(database, "DELETE FROM company_logo");
  run(
    database,
    "INSERT INTO company_logo (id, image, media_type, width, height, created_at, updated_at) VALUES (1, ?, ?, ?, ?, ?, ?)",
    SAMPLE_LOGO,
    checked.media_type,
    checked.width,
    checked.height,
    stored(now),
    stored(now),
  );
}
