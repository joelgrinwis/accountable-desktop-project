import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { Make } from "./area-testing.js";
import { SAMPLE_COMPANY, openingDay } from "./company/sample.js";
import { SAMPLE_LOGO } from "./company/sample-logo.js";
import { take } from "./company/documents.js";
import { inTransaction, type Database } from "./database.js";
import { startAgain, type DataStart } from "./restart.js";
import { startBackend } from "./start.js";
import { clockOn } from "./testing.js";
import { USER } from "./user.js";

// What the CLI's seed and empty commands did, now done by File > Start again from sample data… and Start empty…
// (the warning in front is the menu's own dialog, which the end-to-end tests answer).

const clock = clockOn("2026-11-05");
const AT = "2026-11-05 15:00:00.000000";
const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const again = (database: Database, kind: DataStart) => startAgain(database, kind, clock);
const count = (database: Database, table: string) =>
  (database.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
const takeNumber = (database: Database, kind: "quote" | "invoice") =>
  inTransaction(database, () => take(database, kind).number);

/** Every table that starting again clears: all but the people and the company settings and logo. */
const wiped = (database: Database): string[] =>
  (
    database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as {
      name: string;
    }[]
  )
    .map((row) => row.name)
    .filter((name) => !["users", "company_settings", "company_logo"].includes(name));
const counts = (database: Database) =>
  Object.fromEntries(wiped(database).map((table) => [table, count(database, table)]));
const EMPTY = (database: Database) => Object.fromEntries(wiped(database).map((table) => [table, 0]));

/** An app that has been emptied, then given one of each: an organization, a contact, a deal, an activity, a product, a bill and a quote. */
function withRecords(): Database {
  const { database } = startBackend(":memory:", clock);
  again(database, "empty");
  // The settings the sample company set stay on empty, and the books' opening balance with them: take it off.
  database.exec("DELETE FROM journal_lines; DELETE FROM journal_entries");
  database.exec("UPDATE company_settings SET opening_balance_cents = NULL, opening_balance_on = NULL");
  const make = new Make(database);
  const organization = make.organization();
  const contact = make.contact("Sam Carter", { organization_id: organization });
  const deal = make.deal("Annual support", { organization_id: organization, main_contact_id: contact });
  database
    .prepare(
      "INSERT INTO activities (type, deal_id, description, occurred_at, follow_up_done, created_at, updated_at) VALUES ('note', ?, 'Spoke', ?, 0, ?, ?)",
    )
    .run(deal, AT, AT, AT);
  const product = make.product();
  database
    .prepare(
      `INSERT INTO bills (organization_id, bill_number, bill_number_key, bill_date, due_date, amount_cents, tax_cents, category, created_at, updated_at)
       VALUES (?, 'INV-0042', 'inv-0042', '2026-11-05', '2026-12-05', 124000, 0, 'software', ?, ?)`,
    )
    .run(organization, AT, AT);
  const number = takeNumber(database, "quote");
  const quote = database
    .prepare(
      "INSERT INTO quotes (number, deal_id, status, quote_date, valid_until, subtotal_cents, created_at, updated_at) VALUES (?, ?, 'draft', '2026-11-05', '2026-11-05', 4950, ?, ?)",
    )
    .run(number, deal, AT, AT).lastInsertRowid;
  database
    .prepare(
      "INSERT INTO quote_lines (quote_id, position, product_id, name, quantity, unit_price_cents, created_at, updated_at) VALUES (?, 1, ?, 'Pro license', 1, 4950, ?, ?)",
    )
    .run(quote, product, AT, AT);
  return database;
}

const OUR_OWN = {
  company_name: "Our Real Company",
  tax_rate: 6000,
  quote_prefix: "Q-",
  opening_balance_cents: -125_000,
  opening_balance_on: "2026-03-01",
};
const OPENING_BALANCE = ["opening_balance_cents", "opening_balance_on"];

const theSettings = (database: Database): Record<string, unknown> => {
  const row = database.prepare("SELECT * FROM company_settings").get() as Record<string, unknown>;
  return Object.fromEntries([...Object.keys(SAMPLE_COMPANY), ...OPENING_BALANCE].map((name) => [name, row[name]]));
};

function withChangedSettings(): Database {
  const database = withRecords();
  database
    .prepare(
      "UPDATE company_settings SET company_name = ?, tax_rate = ?, quote_prefix = ?, opening_balance_cents = ?, opening_balance_on = ?",
    )
    .run(...Object.values(OUR_OWN));
  return database;
}

const books = (database: Database) => {
  const events = (database.prepare("SELECT event FROM journal_entries ORDER BY id").all() as { event: string }[]).map(
    (row) => row.event,
  );
  const lines = database.prepare("SELECT account, debit_cents, credit_cents FROM journal_lines").all() as {
    account: string;
    debit_cents: number;
    credit_cents: number;
  }[];
  const cash = lines
    .filter((line) => line.account === "cash")
    .reduce((sum, line) => sum + line.debit_cents - line.credit_cents, 0);
  const orphans = (
    database
      .prepare("SELECT COUNT(*) AS n FROM journal_lines WHERE entry_id NOT IN (SELECT id FROM journal_entries)")
      .get() as { n: number }
  ).n;
  const debits = lines.reduce((sum, line) => sum + line.debit_cents, 0);
  const credits = lines.reduce((sum, line) => sum + line.credit_cents, 0);
  return { events, cash, orphans, balanced: debits === credits };
};

describe("starting again, as the seed and empty commands did", () => {
  it("test_every_table_but_the_people_and_the_settings_is_wiped", () => {
    const { database } = startBackend(":memory:", clock);
    const tables = Object.keys(EMPTY(database));
    // The check is looking in the right place.
    for (const name of ["stage_changes", "products", "number_counters", "quotes", "quote_lines", "bills"])
      expect(tables).toContain(name);
    for (const name of ["invoices", "invoice_lines", "payments", "journal_entries", "journal_lines"])
      expect(tables).toContain(name);
    for (const name of ["users", "company_settings", "company_logo"]) expect(tables).not.toContain(name);
  });

  it("test_the_wipe_sees_every_areas_tables", () => {
    // The wipe goes by the tables the database holds, so no area's table can be left out.
    const { database } = startBackend(":memory:", clock);
    for (const name of ["activities", "bills", "contacts", "deals", "invoices", "organizations", "products", "quotes"])
      expect(wiped(database)).toContain(name);
  });

  it("test_seed_replaces_everything_with_the_sample_data", () => {
    const database = withRecords();
    again(database, "sample");
    const after = counts(database);
    expect([
      after.organizations,
      after.contacts,
      after.deals,
      after.activities,
      after.products,
      after.quotes,
      after.invoices,
      after.bills,
    ]).toEqual([30, 75, 80, 300, 12, 40, 33, 85]);
    expect(after.quote_lines!).toBeGreaterThan(100);
    expect(after.payments!).toBeGreaterThanOrEqual(30);
  });

  it("test_empty_removes_every_record", () => {
    const database = withRecords();
    expect(count(database, "organizations")).toBe(1);
    again(database, "empty");
    expect(counts(database)).toEqual(EMPTY(database));
  });

  it("test_empty_starts_each_count_again_at_1", () => {
    const { database } = startBackend(":memory:", clock);
    again(database, "empty");
    database.exec("UPDATE company_settings SET quote_prefix = 'QT-', invoice_prefix = 'INV-'");
    for (let n = 0; n < 3; n++) takeNumber(database, "quote");
    takeNumber(database, "invoice");

    again(database, "empty");

    expect([takeNumber(database, "quote"), takeNumber(database, "invoice")]).toEqual(["QT-0001", "INV-0001"]);
  });

  it("test_seed_starts_each_count_again_at_1_so_the_sample_documents_run_from_the_first_number", () => {
    // Seed's 40 sample quotes then take QT-0001 to QT-0040, and its issued invoices INV-0001 on (M8).
    const { database } = startBackend(":memory:", clock);
    again(database, "empty");
    database.exec("UPDATE company_settings SET quote_prefix = 'QT-', invoice_prefix = 'INV-'");
    for (let n = 0; n < 40; n++) takeNumber(database, "invoice");
    takeNumber(database, "quote");

    again(database, "sample");

    const numbers = (
      database.prepare("SELECT number FROM invoices WHERE number IS NOT NULL ORDER BY number").all() as {
        number: string;
      }[]
    ).map((row) => row.number);
    expect(numbers).toEqual(numbers.map((_, index) => `INV-${String(index + 1).padStart(4, "0")}`));
    expect([takeNumber(database, "quote"), takeNumber(database, "invoice")]).toEqual([
      "QT-0041",
      `INV-${String(numbers.length + 1).padStart(4, "0")}`,
    ]);
  });

  it("test_leaves_the_file_and_tables_in_place", () => {
    const folder = mkdtempSync(path.join(tmpdir(), "accountable-"));
    folders.push(folder);
    const file = path.join(folder, "accountable.db");
    const { database } = startBackend(file, clock);
    database.exec("UPDATE company_settings SET opening_balance_cents = NULL, opening_balance_on = NULL");
    const before = statSync(file).ino;
    again(database, "empty");
    expect(statSync(file).ino).toBe(before);
    expect(counts(database)).toEqual(EMPTY(database));
    database.close();
  });

  for (const kind of ["sample", "empty"] as const) {
    it(`test_the_teammates_and_everyone_else_who_signed_in_stay[${kind}]`, () => {
      const database = withRecords();
      database
        .prepare(
          "INSERT INTO users (id, name, email, created_at, updated_at) VALUES ('someone-real', 'Sam Real', 'sam@company.example', ?, ?)",
        )
        .run(AT, AT);
      const before = (database.prepare("SELECT id FROM users ORDER BY id").all() as { id: string }[]).map(
        (row) => row.id,
      );

      again(database, kind);

      const after = (database.prepare("SELECT id FROM users ORDER BY id").all() as { id: string }[]).map(
        (row) => row.id,
      );
      expect(after).toEqual(before);
      expect(after).toContain(USER.id);
    });
  }

  it("test_seed_before_the_first_start_builds_the_database", () => {
    const folder = mkdtempSync(path.join(tmpdir(), "accountable-"));
    folders.push(folder);
    const { database } = startBackend(path.join(folder, "first.db"), clock);
    const after = counts(database);
    expect([after.deals, after.products, after.quotes, after.bills]).toEqual([80, 12, 40, 85]);
    expect((database.prepare("SELECT id FROM users").all() as { id: string }[]).map((row) => row.id)).toEqual([
      USER.id,
    ]);
    database.close();
  });

  it("test_empty_before_the_first_start_leaves_an_empty_database", () => {
    const folder = mkdtempSync(path.join(tmpdir(), "accountable-"));
    folders.push(folder);
    const file = path.join(folder, "first.db");
    const { database } = startBackend(file, clock);
    database.exec("UPDATE company_settings SET opening_balance_cents = NULL, opening_balance_on = NULL");
    again(database, "empty");
    expect(statSync(file).isFile()).toBe(true);
    expect(counts(database)).toEqual(EMPTY(database));
    expect((database.prepare("SELECT id FROM users").all() as { id: string }[]).map((row) => row.id)).toEqual([
      USER.id,
    ]);
    database.close();
  });

  it("test_seed_puts_the_sample_company_back_over_changed_settings", () => {
    // Its opening balance included, as of the first day of the cash flow's first month (B12).
    const database = withChangedSettings();
    again(database, "sample");
    expect(theSettings(database)).toEqual({
      ...SAMPLE_COMPANY,
      opening_balance_cents: 4_000_000,
      opening_balance_on: openingDay("2026-11-05"),
    });
    expect(openingDay("2026-11-05")).toBe("2025-12-01");
  });

  it("test_empty_leaves_the_settings_as_they_were", () => {
    const database = withChangedSettings();
    const before = theSettings(database);
    again(database, "empty");
    expect(theSettings(database)).toEqual(before);
    for (const [name, value] of Object.entries(OUR_OWN)) expect(before[name]).toBe(value);
  });

  it("test_empty_leaves_the_logo_the_design_and_the_accent_color", () => {
    const database = withChangedSettings();
    database.exec("UPDATE company_settings SET invoice_design = 'ledger', accent_color = '#000000'");
    const ours = new TextEncoder().encode("our own logo, as it was saved");
    database.exec("DELETE FROM company_logo");
    database
      .prepare(
        "INSERT INTO company_logo (id, image, media_type, width, height, created_at, updated_at) VALUES (1, ?, 'image/png', 10, 10, ?, ?)",
      )
      .run(ours, AT, AT);

    again(database, "empty");

    const logo = database.prepare("SELECT image FROM company_logo").get() as { image: Uint8Array };
    expect(new TextDecoder().decode(logo.image)).toBe("our own logo, as it was saved");
    expect(database.prepare("SELECT invoice_design, accent_color FROM company_settings").get()).toEqual({
      invoice_design: "ledger",
      accent_color: "#000000",
    });
  });

  it("test_seed_puts_the_sample_logo_design_and_accent_color_back", () => {
    const database = withChangedSettings();
    database.exec("UPDATE company_settings SET invoice_design = 'ledger', accent_color = '#000000'");
    database.exec("DELETE FROM company_logo");
    database
      .prepare(
        "INSERT INTO company_logo (id, image, media_type, width, height, created_at, updated_at) VALUES (1, x'01', 'image/png', 10, 10, ?, ?)",
      )
      .run(AT, AT);

    again(database, "sample");

    const logo = database.prepare("SELECT image FROM company_logo").get() as { image: Uint8Array };
    expect(Buffer.from(logo.image).equals(Buffer.from(SAMPLE_LOGO))).toBe(true);
    expect(database.prepare("SELECT invoice_design, accent_color FROM company_settings").get()).toEqual({
      invoice_design: "banner",
      accent_color: "#0E6B6B",
    });
  });

  it("test_seed_leaves_books_that_balance_with_the_sample_opening_balance", () => {
    const database = withRecords();
    again(database, "sample");
    const held = books(database);
    expect(held.events).toContain("opening_balance_set");
    expect(held.balanced).toBe(true);
    expect(held.orphans).toBe(0);
    expect(count(database, "journal_entries")).toBeGreaterThan(100);
  });

  it("test_empty_leaves_only_the_opening_balances_entry_and_the_books_balance", () => {
    const database = withChangedSettings();
    again(database, "empty");
    expect(books(database)).toMatchObject({
      events: ["opening_balance_set"],
      cash: -125_000,
      orphans: 0,
      balanced: true,
    });
  });

  it("test_empty_run_twice_leaves_cash_as_it_was", () => {
    const database = withChangedSettings();
    again(database, "empty");
    const once = books(database);
    again(database, "empty");
    expect(books(database)).toEqual(once);
  });

  it("test_empty_with_no_opening_balance_leaves_no_entry", () => {
    const database = withRecords();
    again(database, "empty");
    expect(counts(database)).toEqual(EMPTY(database));
  });

  it("test_empty_reposts_the_opening_balance_with_its_description_and_no_document", () => {
    const database = withChangedSettings();
    again(database, "empty");
    const entries = database.prepare("SELECT description, document FROM journal_entries").all();
    expect(entries).toEqual([{ description: "Opening balance set", document: null }]);
  });
});
