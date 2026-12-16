import { describe, expect, it } from "vitest";

import { openDatabase, type Database } from "./database.js";

const AT = "2026-01-01 00:00:00.000000";

type Index = { name: string; unique: number; columns: string[] };
type Key = { table: string; from: string; on_delete: string };

function indexes(database: Database, table: string): Index[] {
  return database
    .prepare(`SELECT name, "unique" FROM pragma_index_list('${table}')`)
    .all()
    .map((index) => ({
      name: String(index.name),
      unique: Number(index.unique),
      columns: database
        .prepare(`SELECT name FROM pragma_index_info('${String(index.name)}') ORDER BY seqno`)
        .all()
        .map((column) => String(column.name)),
    }));
}

function keys(database: Database, table: string): Key[] {
  return database
    .prepare(`SELECT "table", "from", on_delete FROM pragma_foreign_key_list('${table}')`)
    .all()
    .map((key) => ({ table: String(key.table), from: String(key.from), on_delete: String(key.on_delete) }));
}

const columnsOf = (database: Database, table: string): string[][] =>
  indexes(database, table).map((index) => index.columns);

const tables = (database: Database): string[] =>
  database
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all()
    .map((row) => String(row.name));

describe("the schema", () => {
  it("test_the_spec_indexes_exist", () => {
    const database = openDatabase(":memory:");
    const has = (table: string, ...columns: string[]) =>
      expect(columnsOf(database, table), `${table} ${columns.join(",")}`).toContainEqual(columns);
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

  it.each([
    ["test_invoice_numbers_have_a_unique_index", "invoices", ["number"]],
    ["test_product_names_have_a_unique_index", "products", ["name_key"]],
    ["test_each_suppliers_bill_numbers_have_a_unique_index", "bills", ["organization_id", "bill_number_key"]],
    ["test_each_kind_of_document_has_one_counter", "number_counters", ["kind"]],
  ])("%s", (_name, table, columns) => {
    const database = openDatabase(":memory:");
    const found = indexes(database, table).find((index) => index.columns.join() === columns.join());
    expect(found?.unique).toBe(1);
  });

  it("test_a_deal_has_one_accepted_quote_at_most", () => {
    const database = openDatabase(":memory:");
    const index = indexes(database, "quotes").find((one) => one.name === "ix_quotes_one_accepted_per_deal");
    expect([index?.columns, index?.unique]).toEqual([["deal_id"], 1]);
    const sql = database
      .prepare("SELECT sql FROM sqlite_master WHERE name = 'ix_quotes_one_accepted_per_deal'")
      .get() as { sql: string };
    expect(sql.sql).toContain("WHERE status = 'accepted'");
  });

  it("test_every_foreign_key_has_an_index", () => {
    const database = openDatabase(":memory:");
    for (const table of tables(database)) {
      const indexed = columnsOf(database, table).map((columns) => columns[0]);
      for (const key of keys(database, table)) {
        expect(indexed, `${table}.${key.from}`).toContain(key.from);
      }
    }
  });

  it("test_users_and_who_added_each_record_are_built", () => {
    const database = openDatabase(":memory:");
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
      const from = keys(database, record)
        .filter((key) => key.table === "users")
        .map((key) => key.from);
      expect(from, record).toEqual(expect.arrayContaining(["created_by", "updated_by"]));
    }
    expect(keys(database, "stage_changes").map((key) => key.from)).toContain("created_by");
    expect(keys(database, "payments").map((key) => key.from)).toContain("created_by");
    const type = (table: string, column: string) =>
      (
        database.prepare(`SELECT type FROM pragma_table_info('${table}') WHERE name = ?`).get(column) as {
          type: string;
        }
      ).type;
    expect(type("users", "id")).toBe("TEXT");
    expect(type("deals", "value")).toBe("BIGINT");
    expect(type("products", "unit_price_cents")).toBe("BIGINT");
    expect(type("quotes", "subtotal_cents")).toBe("BIGINT");
    expect(type("quote_lines", "unit_price_cents")).toBe("BIGINT");
    expect(type("bills", "amount_cents")).toBe("BIGINT");
    expect(type("bills", "tax_cents")).toBe("BIGINT");
  });

  it("test_a_quote_holds_its_deal_and_its_lines_go_with_it", () => {
    const database = openDatabase(":memory:");
    expect(keys(database, "quotes")).toContainEqual({ table: "deals", from: "deal_id", on_delete: "NO ACTION" });
    expect(keys(database, "quote_lines")).toContainEqual({ table: "quotes", from: "quote_id", on_delete: "CASCADE" });
    expect(keys(database, "quote_lines")).toContainEqual({
      table: "products",
      from: "product_id",
      on_delete: "NO ACTION",
    });
  });

  it("test_an_invoice_holds_its_deal_and_organization_in_the_database_too", () => {
    const database = openDatabase(":memory:");
    const held = Object.fromEntries(keys(database, "invoices").map((key) => [key.table, key.on_delete]));
    expect(held.deals).toBe("NO ACTION");
    expect(held.organizations).toBe("NO ACTION");
    const lines = Object.fromEntries(keys(database, "invoice_lines").map((key) => [key.table, key.on_delete]));
    expect(lines.invoices).toBe("CASCADE");
  });

  it("test_the_database_refuses_a_line_on_neither_side_both_sides_or_an_unknown_account", () => {
    const database = openDatabase(":memory:");
    database
      .prepare(
        "INSERT INTO journal_entries (id, entry_date, kind, source_id, event, link, created_at) VALUES (1, '2026-01-01', 'bill', 1, 'x', '/', ?)",
      )
      .run(AT);
    const insert = database.prepare(
      "INSERT INTO journal_lines (entry_id, account, debit_cents, credit_cents, created_at) VALUES (1, ?, ?, ?, ?)",
    );
    for (const [account, debit, credit] of [
      ["cash", 0, 0],
      ["cash", 5, 5],
      ["cash", -5, 0],
      ["bank", 5, 0],
    ] as const) {
      expect(() => insert.run(account, debit, credit, AT)).toThrow();
    }
    insert.run("cash", 5, 0, AT);
  });

  it("test_an_entry_can_be_reversed_only_once", () => {
    const database = openDatabase(":memory:");
    const insert = database.prepare(
      "INSERT INTO journal_entries (entry_date, kind, source_id, event, link, reverses_id, created_at) VALUES ('2026-01-01', 'bill', 1, 'x', '/', ?, ?)",
    );
    insert.run(null, AT);
    insert.run(1, AT);
    expect(() => insert.run(1, AT)).toThrow();
  });

  it("test_after_the_upgrade_the_database_refuses_half_an_opening_balance", () => {
    const database = openDatabase(":memory:");
    database.prepare("INSERT INTO company_settings (id, created_at, updated_at) VALUES (1, ?, ?)").run(AT, AT);
    expect(() => database.exec("UPDATE company_settings SET opening_balance_cents = 5")).toThrow();
    expect(() => database.exec("UPDATE company_settings SET opening_balance_on = '2025-12-01'")).toThrow();
    database.exec("UPDATE company_settings SET opening_balance_cents = -425000, opening_balance_on = '2025-12-01'");
    expect(database.prepare("SELECT opening_balance_cents AS c FROM company_settings").get()).toEqual({ c: -425000 });
  });

  it("test_the_check_constraints_match", () => {
    const database = openDatabase(":memory:");
    const sql = (table: string) =>
      (database.prepare("SELECT sql FROM sqlite_master WHERE name = ?").get(table) as { sql: string }).sql;
    expect(sql("activities")).toContain("ck_activities_one_parent CHECK ((contact_id IS NULL) != (deal_id IS NULL))");
    expect(sql("company_settings")).toContain("ck_company_settings_one_row CHECK (id = 1)");
    expect(sql("quotes")).toContain("ck_quotes_status CHECK (status IN ('draft', 'sent', 'accepted', 'declined'))");
    expect(sql("bills")).toContain("ck_bills_category CHECK (category IN ('software'");
    expect(sql("journal_lines")).toContain("ck_journal_lines_one_side");
  });
});
