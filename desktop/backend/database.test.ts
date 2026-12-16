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

describe("the database, as the Python tests held it", () => {
  it("test_foreign_keys_are_on_for_every_connection", () => {
    for (let connection = 0; connection < 3; connection++) {
      const database = openDatabase(":memory:");
      expect(database.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
    }
  });

  for (const [text, lowered] of [
    ["ÉMILE", "émile"],
    ["ÇA VA", "ça va"],
    ["ΕΛΈΝΗ", "ελένη"],
    ["ŁÓDŹ", "łódź"],
    ["Harbor & Pine", "harbor & pine"],
  ] as const) {
    it(`test_lower_knows_every_language[${text}]`, () => {
      const database = openDatabase(":memory:");
      expect(database.prepare("SELECT lower(?) AS lowered").get(text)).toEqual({ lowered });
    });
  }

  it("test_lower_leaves_blanks_blank", () => {
    const database = openDatabase(":memory:");
    expect(database.prepare("SELECT lower(NULL) AS lowered").get()).toEqual({ lowered: null });
  });

  it("test_lower_finds_a_record_in_any_case", () => {
    const database = openDatabase(":memory:");
    const at = "2026-10-31 15:00:00.000000";
    for (const name of ["Émile Zola Imports", "Harbor & Pine"])
      database.prepare("INSERT INTO organizations (name, created_at, updated_at) VALUES (?, ?, ?)").run(name, at, at);
    const found = database
      .prepare("SELECT name, lower(website) AS website FROM organizations WHERE lower(name) LIKE '%' || ? || '%'")
      .all("émile");
    expect(found).toEqual([{ name: "Émile Zola Imports", website: null }]);
  });
});
