/** A new in-memory app with the one user and two organizations, for the tests of an area. */
import { createApp, type App } from "./app.js";
import { openDatabase, type Database } from "./database.js";
import type { Clock } from "./http.js";
import { addUser } from "./sample.js";

/** A reply as the test reads it: any shape, checked by the expectations. */
export type Json = ReturnType<typeof JSON.parse>;

export const TODAY = "2026-10-31";
export const NOW = new Date("2026-10-31T15:00:00Z");

export function clockOn(today = TODAY): Clock {
  return { today: () => today, now: () => new Date(`${today}T15:00:00Z`) };
}

export type TestApp = App & { database: Database };

export function newApp(today = TODAY): TestApp {
  const clock = clockOn(today);
  const database = openDatabase(":memory:");
  addUser(database, clock.now());
  const at = "2025-01-01 00:00:00.000000";
  for (const name of ["Northwind Software", "Wayfarer Travel"]) {
    database.prepare("INSERT INTO organizations (name, created_at, updated_at) VALUES (?, ?, ?)").run(name, at, at);
  }
  database.prepare("INSERT INTO company_settings (id, created_at, updated_at) VALUES (1, ?, ?)").run(at, at);
  return { ...createApp(database, clock), database };
}

export const NEW_BILL = {
  organization_id: 1,
  bill_number: "NS-1",
  bill_date: "2026-10-01",
  amount_cents: 10000,
  tax_cents: 500,
  category: "software",
};

export async function addBill(app: App, bill: Record<string, unknown> = {}): Promise<Json> {
  const reply = await app.request("POST", "/api/bills", { ...NEW_BILL, ...bill });
  if (reply.status !== 201) throw new Error(JSON.stringify(reply.body));
  return reply.body as Json;
}
