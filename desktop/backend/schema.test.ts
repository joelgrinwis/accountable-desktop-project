import { describe, expect, it } from "vitest";

import { openDatabase, type Database } from "./database.js";

// The data file's tables, indexes and rules, which the Python tests held against the migrations (test_migrations).
// A new data file is made from schema.sql, so there are no upgrades from an older file to test.

type Row = Record<string, unknown>;
const WHEN = "2026-10-31 12:00:00.000000";

const tables = (database: Database): string[] =>
  (
    database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as Row[]
  ).map((row) => row.name as string);
const indexes = (database: Database, table: string) =>
  (database.prepare(`PRAGMA index_list("${table}")`).all() as Row[]).map((index) => ({
    name: index.name as string,
    unique: index.unique === 1,
    columns: (database.prepare(`PRAGMA index_info("${index.name}")`).all() as Row[]).map((each) => each.name as string),
  }));
const columnLists = (database: Database, table: string) =>
  indexes(database, table).map((index) => index.columns.join(","));
const foreignKeys = (database: Database, table: string) =>
  (database.prepare(`PRAGMA foreign_key_list("${table}")`).all() as Row[]).map((key) => ({
    column: key.from as string,
    table: key.table as string,
    onDelete: key.on_delete as string,
  }));
const columns = (database: Database, table: string) =>
  Object.fromEntries(
    (database.prepare(`PRAGMA table_info("${table}")`).all() as Row[]).map((column) => [
      column.name,
      [column.type, column.notnull === 0],
    ]),
  );
const refused = (work: () => unknown) => expect(work).toThrow(/constraint/i);

describe("the data file's tables", () => {
  const database = openDatabase(":memory:");

  it("test_the_spec_indexes_exist", () => {
    const has = (table: string, ...names: string[]) => expect(columnLists(database, table)).toContain(names.join(","));
    has("deals", "stage", "position");
    has("contacts", "organization_id");
    has("deals", "organization_id");
    has("deals", "main_contact_id");
    has("activities", "contact_id");
    has("activities", "deal_id");
    has("activities", "occurred_at");
    has("activities", "follow_up_date");
    has("stage_changes", "deal_id");
    has("stage_changes", "changed_at");
    has("quotes", "deal_id");
    has("quote_lines", "quote_id", "position");
    has("quote_lines", "product_id");
    has("bills", "due_date");
    has("bills", "bill_date");
    has("invoices", "due_date");
    has("payments", "paid_on");
  });

  it("test_invoice_numbers_have_a_unique_index", () => {
    expect(indexes(database, "invoices").find((index) => index.columns.join() === "number")?.unique).toBe(true);
  });

  it("test_product_names_have_a_unique_index", () => {
    expect(indexes(database, "products").find((index) => index.columns.join() === "name_key")?.unique).toBe(true);
  });

  it("test_each_suppliers_bill_numbers_have_a_unique_index", () => {
    const found = indexes(database, "bills").find(
      (index) => index.columns.join() === "organization_id,bill_number_key",
    );
    expect(found?.unique).toBe(true);
  });

  it("test_each_kind_of_document_has_one_counter", () => {
    expect(indexes(database, "number_counters").find((index) => index.columns.join() === "kind")?.unique).toBe(true);
  });

  it("test_a_deal_has_one_accepted_quote_at_most", () => {
    // Unique for accepted quotes only, so a deal can have any number of the others (Q23).
    const found = indexes(database, "quotes").find((index) => index.name === "ix_quotes_one_accepted_per_deal");
    expect([found?.columns, found?.unique]).toEqual([["deal_id"], true]);
    const sql = (
      database.prepare("SELECT sql FROM sqlite_master WHERE name = 'ix_quotes_one_accepted_per_deal'").get() as Row
    ).sql as string;
    expect(sql).toContain("WHERE status = 'accepted'");
  });

  it("test_every_foreign_key_has_an_index", () => {
    for (const table of tables(database)) {
      const indexed = new Set(columnLists(database, table).map((names) => names.split(",")[0]));
      for (const key of foreignKeys(database, table))
        expect(indexed.has(key.column), `${table}.${key.column}`).toBe(true);
    }
  });

  it("test_users_and_who_added_each_record_are_built", () => {
    expect(columns(database, "users").id).toEqual(["TEXT", false]);
    expect(columns(database, "users").email).toEqual(["TEXT", false]);
    const user = (table: string, column: string) =>
      expect(foreignKeys(database, table), `${table}.${column}`).toContainEqual({
        column,
        table: "users",
        onDelete: "NO ACTION",
      });
    for (const record of [
      "organizations",
      "contacts",
      "deals",
      "activities",
      "products",
      "quotes",
      "bills",
      "invoices",
    ]) {
      user(record, "created_by");
      user(record, "updated_by");
    }
    user("stage_changes", "created_by");
    user("payments", "created_by");
    expect(columns(database, "deals").value).toEqual(["BIGINT", false]);
    expect(columns(database, "products").unit_price_cents).toEqual(["BIGINT", false]);
    expect(columns(database, "quotes").subtotal_cents).toEqual(["BIGINT", false]);
    expect(columns(database, "quote_lines").unit_price_cents).toEqual(["BIGINT", false]);
    expect(columns(database, "bills").amount_cents).toEqual(["BIGINT", false]);
    expect(columns(database, "bills").tax_cents).toEqual(["BIGINT", false]);
  });

  it("test_a_quote_holds_its_deal_and_its_lines_go_with_it", () => {
    expect(foreignKeys(database, "quotes")).toContainEqual({
      column: "deal_id",
      table: "deals",
      onDelete: "NO ACTION",
    });
    expect(foreignKeys(database, "quote_lines")).toContainEqual({
      column: "quote_id",
      table: "quotes",
      onDelete: "CASCADE",
    });
    expect(foreignKeys(database, "quote_lines")).toContainEqual({
      column: "product_id",
      table: "products",
      onDelete: "NO ACTION",
    });
  });

  it("test_an_invoice_holds_its_deal_and_organization_in_the_database_too", () => {
    // No delete rule, so the database refuses a held delete should one get past the route (D4).
    const keys = Object.fromEntries(foreignKeys(database, "invoices").map((key) => [key.table, key.onDelete]));
    expect([keys.deals, keys.organizations]).toEqual(["NO ACTION", "NO ACTION"]);
    const lines = Object.fromEntries(foreignKeys(database, "invoice_lines").map((key) => [key.table, key.onDelete]));
    expect(lines.invoices).toBe("CASCADE");
  });

  it("test_the_check_constraints_match", () => {
    const checks = (table: string) =>
      [
        ...(
          (database.prepare("SELECT sql FROM sqlite_master WHERE name = ?").get(table) as Row).sql as string
        ).matchAll(/CONSTRAINT (ck_\w+) CHECK \((.*)\)(?:,|\n)/g),
      ].map((match) => [match[1], match[2]]);
    expect(checks("activities")).toEqual([["ck_activities_one_parent", "(contact_id IS NULL) != (deal_id IS NULL)"]]);
    expect(checks("company_settings").map(([name]) => name)).toEqual(
      expect.arrayContaining(["ck_company_settings_one_row", "ck_company_settings_opening_balance_together"]),
    );
    expect(checks("quotes")).toEqual([["ck_quotes_status", "status IN ('draft', 'sent', 'accepted', 'declined')"]]);
    expect(checks("bills")).toEqual([
      ["ck_bills_category", "category IN ('software', 'contractors', 'travel', 'office', 'marketing', 'other')"],
    ]);
    expect(checks("company_logo")).toEqual([["ck_company_logo_one_row", "id = 1"]]);
  });

  it("test_every_numbered_table_is_set_never_to_reuse_an_id", () => {
    // Users keep the id they were given, so only the numbered tables need this.
    for (const name of tables(database).filter((each) => each !== "users")) {
      const sql = (database.prepare("SELECT sql FROM sqlite_master WHERE name = ?").get(name) as Row).sql as string;
      expect(sql, name).toContain("AUTOINCREMENT");
    }
  });

  it("test_a_new_database_starts_with_the_blank_settings_before_the_sample_data", () => {
    const fresh = openDatabase(":memory:");
    expect(fresh.prepare("SELECT COUNT(*) AS n FROM company_settings").get()).toEqual({ n: 0 });
  });

  for (const [label, half] of [
    ["cents", "opening_balance_cents = -425000"],
    ["day", "opening_balance_on = '2025-12-01'"],
  ]) {
    it(`test_after_the_upgrade_the_database_refuses_half_an_opening_balance[${label}]`, () => {
      const settings = openDatabase(":memory:");
      settings.prepare("INSERT INTO company_settings (id, created_at, updated_at) VALUES (1, ?, ?)").run(WHEN, WHEN);
      refused(() => settings.exec(`UPDATE company_settings SET ${half}`));
      settings.exec("UPDATE company_settings SET opening_balance_cents = -425000, opening_balance_on = '2025-12-01'");
      expect(
        settings
          .prepare("SELECT opening_balance_cents AS cents, opening_balance_on AS day FROM company_settings")
          .get(),
      ).toEqual({
        cents: -425000,
        day: "2025-12-01",
      });
    });
  }

  it("test_the_database_refuses_a_line_on_neither_side_both_sides_or_an_unknown_account", () => {
    const books = openDatabase(":memory:");
    books.exec(
      `INSERT INTO journal_entries (entry_date, kind, source_id, event, link, created_at) VALUES ('2026-01-01', 'bill', 1, 'x', '/', '${WHEN}')`,
    );
    for (const [account, debit, credit] of [
      ["cash", 0, 0],
      ["cash", 5, 5],
      ["cash", -5, 0],
      ["bank", 5, 0],
    ] as const)
      refused(() =>
        books
          .prepare(
            "INSERT INTO journal_lines (entry_id, account, debit_cents, credit_cents, created_at) VALUES (1, ?, ?, ?, ?)",
          )
          .run(account, debit, credit, WHEN),
      );
  });

  it("test_an_entry_can_be_reversed_only_once", () => {
    const books = openDatabase(":memory:");
    const add = (reverses: number | null) =>
      books
        .prepare(
          "INSERT INTO journal_entries (entry_date, kind, source_id, event, link, reverses_id, created_at) VALUES ('2026-01-01', 'bill', 1, 'x', '/', ?, ?)",
        )
        .run(reverses, WHEN);
    add(null);
    add(1);
    refused(() => add(1));
  });

  it("test_after_the_upgrade_the_database_gives_a_quote_one_invoice", () => {
    const store = openDatabase(":memory:");
    store.exec(
      `INSERT INTO deals (name, stage, value, probability, close_date, position, created_at, updated_at) VALUES ('D', 'won', 1, 100, '2026-10-31', 0, '${WHEN}', '${WHEN}');
       INSERT INTO quotes (number, deal_id, status, quote_date, valid_until, subtotal_cents, created_at, updated_at) VALUES ('QT-0001', 1, 'accepted', '2026-10-31', '2026-10-31', 1, '${WHEN}', '${WHEN}')`,
    );
    const invoice = (quote: number | null) =>
      store
        .prepare(
          "INSERT INTO invoices (deal_id, quote_id, status, created_at, updated_at) VALUES (1, ?, 'draft', ?, ?)",
        )
        .run(quote, WHEN, WHEN);
    invoice(1);
    invoice(null);
    invoice(null);
    refused(() => invoice(1));
    refused(() => invoice(9999));
  });

  it("test_after_the_upgrade_the_database_keeps_bill_numbers_apart_and_holds_suppliers", () => {
    const store = openDatabase(":memory:");
    store.exec(`INSERT INTO organizations (name, created_at, updated_at) VALUES ('Northwind', '${WHEN}', '${WHEN}')`);
    const bill = (number: string) =>
      store
        .prepare(
          `INSERT INTO bills (organization_id, bill_number, bill_number_key, bill_date, due_date, amount_cents, tax_cents, category, created_at, updated_at)
           VALUES (1, ?, ?, '2026-10-31', '2026-11-30', 100, 0, 'software', ?, ?)`,
        )
        .run(number, number.toLowerCase(), WHEN, WHEN);
    bill("INV-0042");
    refused(() => bill("inv-0042"));
    refused(() => store.exec("DELETE FROM organizations"));
    expect(store.prepare("SELECT COUNT(*) AS n FROM organizations").get()).toEqual({ n: 1 });
  });
});
