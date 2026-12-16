import { describe, expect, it } from "vitest";

import { createApp } from "./app.js";
import { CRM_SEARCH_KINDS } from "./crm/search.js";
import { openDatabase } from "./database.js";
import { Router } from "./http.js";
import { searchRoutes } from "./search.js";
import { fillSample } from "./sample.js";

const clock = { today: () => "2026-10-31", now: () => new Date("2026-10-31T15:00:00Z") };

function searchApp() {
  const database = openDatabase(":memory:");
  fillSample(database, clock);
  const router = new Router();
  searchRoutes(router, CRM_SEARCH_KINDS);
  return (url: string) => router.dispatch({ database, clock, holds: [] }, "GET", url);
}

describe("search", () => {
  it("puts names that start with the text first, then the rest alphabetically", async () => {
    const reply = await searchApp()("/api/search?q=har");
    const names = (reply.body as { organizations: { results: { name: string }[] } }).organizations.results.map(
      (each) => each.name,
    );
    expect(names[0]).toBe("Harbor & Pine");
  });

  it("finds a percent sign only where there is one", async () => {
    const reply = await searchApp()("/api/search?q=%25");
    expect((reply.body as { deals: { count: number } }).deals.count).toBe(0);
  });

  it("refuses an empty text with a message beside q", async () => {
    const reply = await searchApp()("/api/search?q=%20");
    expect(reply).toEqual({
      status: 422,
      body: { detail: "Check the form.", fields: { q: "Search for 1 to 100 characters" } },
    });
  });

  it("is part of the app, with the products' kind after the CRM's", async () => {
    const database = openDatabase(":memory:");
    const app = createApp(database, clock);
    expect(app.router.patterns().some((route) => route.pattern === "/api/search")).toBe(true);
    const at = "2026-10-31 15:00:00.000000";
    const columns = "created_at, updated_at";
    database.exec(
      `INSERT INTO products (name, name_key, unit_price_cents, active, ${columns}) VALUES
       ('Pro license', 'pro license', 4950, 1, '${at}', '${at}'),
       ('Old license', 'old license', 100, 0, '${at}', '${at}')`,
    );
    const reply = await app.request("GET", "/api/search?q=license");
    expect(Object.keys(reply.body as object)).toEqual(["organizations", "contacts", "deals", "products"]);
    expect((reply.body as { products: unknown }).products).toEqual({
      count: 1,
      results: [{ id: 1, name: "Pro license", unit_price_cents: 4950 }],
    });
  });
});
