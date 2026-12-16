import { describe, expect, it } from "vitest";

import { USER } from "./app.js";
import { openDatabase } from "./database.js";
import type { Clock } from "./http.js";
import { AFTER_EMPTY } from "./restart.js";
import { startBackend } from "./start.js";
import { startAgain } from "./restart.js";

const CLOCK: Clock = { today: () => "2026-10-31", now: () => new Date("2026-10-31T15:00:00Z") };

const count = (database: ReturnType<typeof openDatabase>, table: string) =>
  (database.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;

function addRecords(database: ReturnType<typeof openDatabase>): void {
  const at = "2026-10-31 15:00:00";
  database
    .prepare("INSERT INTO organizations (name, created_at, updated_at) VALUES ('Typed In Ltd', ?, ?)")
    .run(at, at);
  database
    .prepare("INSERT INTO number_counters (kind, last_number, created_at, updated_at) VALUES ('typed_in', 5, ?, ?)")
    .run(at, at);
  database
    .prepare(
      "INSERT OR IGNORE INTO company_settings (id, company_name, created_at, updated_at) VALUES (1, 'Plainsong', ?, ?)",
    )
    .run(at, at);
}

function backendFor() {
  const { database } = startBackend(":memory:", CLOCK);
  return { database, startAgain: (kind: "sample" | "empty") => startAgain(database, kind, CLOCK) };
}

describe("starting again", () => {
  it("starts a new file with the one user, who is kept", () => {
    const store = backendFor();
    expect(store.database.prepare("SELECT name FROM users").all()).toEqual([{ name: USER.name }]);
  });

  it("starting empty removes the records and the counters, and keeps the user and the company settings", () => {
    const store = backendFor();
    addRecords(store.database);
    store.startAgain("empty");
    expect(count(store.database, "organizations")).toBe(0);
    expect(count(store.database, "number_counters")).toBe(0);
    expect(count(store.database, "users")).toBe(1);
    expect(count(store.database, "company_settings")).toBe(1);
  });

  it("numbers records from 1 again", () => {
    const store = backendFor();
    addRecords(store.database);
    store.startAgain("empty");
    addRecords(store.database);
    const row = store.database.prepare("SELECT id FROM organizations").get();
    expect(row).toEqual({ id: 1 });
  });

  it("starting from the sample data removes what was entered and keeps the one user", () => {
    const store = backendFor();
    addRecords(store.database);
    const before = count(store.database, "organizations");
    store.startAgain("sample");
    expect(count(store.database, "organizations")).toBe(before - 1);
    expect(store.database.prepare("SELECT 1 FROM organizations WHERE name = 'Typed In Ltd'").get()).toBeUndefined();
    expect(count(store.database, "users")).toBe(1);
    expect(count(store.database, "company_settings")).toBe(1);
  });

  it("runs what the areas add after emptying", () => {
    const store = backendFor();
    const ran: string[] = [];
    AFTER_EMPTY.push(() => ran.push("books"));
    store.startAgain("empty");
    AFTER_EMPTY.pop();
    expect(ran).toEqual(["books"]);
  });

  it("changes nothing if putting the data back fails", () => {
    const store = backendFor();
    addRecords(store.database);
    const before = count(store.database, "organizations");
    AFTER_EMPTY.push(() => {
      throw new Error("broken");
    });
    expect(() => store.startAgain("empty")).toThrow("broken");
    AFTER_EMPTY.pop();
    expect(count(store.database, "organizations")).toBe(before);
  });
});
