import { describe, expect, it } from "vitest";

import { inTransaction, openDatabase } from "./database.js";

const TABLES = [
  "activities",
  "bills",
  "company_logo",
  "company_settings",
  "contacts",
  "deals",
  "invoice_lines",
  "invoices",
  "journal_entries",
  "journal_lines",
  "organizations",
  "payments",
  "products",
  "quote_lines",
  "quotes",
  "stage_changes",
  "users",
];

describe("the database", () => {
  it("starts with every table the Python backend had", () => {
    const database = openDatabase(":memory:");
    const names = database
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((row) => row.name);
    expect(names).toEqual(expect.arrayContaining(TABLES));
  });

  it("enforces foreign keys", () => {
    const database = openDatabase(":memory:");
    expect(() =>
      database.exec(
        "INSERT INTO contacts (name, organization_id, status, created_at, updated_at) VALUES ('A', 99, 'lead', 'x', 'x')",
      ),
    ).toThrow();
  });

  it("undoes a change that throws", () => {
    const database = openDatabase(":memory:");
    expect(() =>
      inTransaction(database, () => {
        database.exec("INSERT INTO organizations (name, created_at, updated_at) VALUES ('A', 'x', 'x')");
        throw new Error("no");
      }),
    ).toThrow("no");
    expect(database.prepare("SELECT count(*) AS n FROM organizations").get()).toEqual({ n: 0 });
  });
});
