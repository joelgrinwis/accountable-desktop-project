import { describe, expect, it, vi } from "vitest";

import { emptyApp, type Body, type TestApp } from "./area-testing.js";
import { MAX_ID } from "./common.js";

// Rules every route has to keep. The routes come from the app itself, so a route added later is held to them
// without anyone remembering to add it here.

const TOO_BIG = MAX_ID + 1;
const NOT_RECORDS: [string, unknown][] = [
  ["null", null],
  ["[]", []],
  ['"text"', "text"],
  ["12", 12],
];

type Route = { method: string; pattern: string };
const routes: Route[] = emptyApp().app.router.patterns();
const ROUTES = routes.filter(({ pattern }) => pattern !== "/api/me");
const WRITES = ROUTES.filter(({ method }) => method === "POST" || method === "PATCH");
// A route named by an account's key and not a record's id: it refuses a key that isn't one of the twelve with a 404.
const KEYED = [{ method: "GET", pattern: "/api/books/accounts/{key}/ledger" }];
const RECORD_ROUTES = ROUTES.filter(({ method, pattern }) => {
  return pattern.includes("{") && !KEYED.some((keyed) => keyed.method === method && keyed.pattern === pattern);
});
const READS = ROUTES.filter(({ method, pattern }) => method === "GET" && !pattern.includes("{"));
const TIMELINES = ROUTES.filter(({ pattern }) => pattern.endsWith("/timeline"));
const name = ({ method, pattern }: Route) => `${method} ${pattern}`;

const withId = (pattern: string, value: unknown) => pattern.replace(/\{[^}]+\}/g, String(value));

// A body each route can read, so a test of its id or its record reaches the route's own checks rather than
// stopping at a field the body needs. The rest take {}.
const SAMPLE_BODIES: Record<string, Body> = {
  "POST /api/deals/{id}/move": { stage: "new" },
  "POST /api/invoices": { deal_id: 1 },
  "POST /api/invoices/from-quote/{quote_id}": {},
  "POST /api/invoices/{invoice_id}/payments": { paid_on: "2026-10-01", amount_cents: 100, method: "card" },
};
const sampleBody = (route: Route): Body => SAMPLE_BODIES[name(route)] ?? {};

/** The text a route's body takes, dates and choices included, as the routes were found to read it. */
const BODY_TEXT: [string, string, string[]][] = [
  ["POST", "/api/organizations", ["name", "website", "industry", "notes"]],
  ["PATCH", "/api/organizations/{id}", ["name", "website", "industry", "notes"]],
  ["POST", "/api/contacts", ["name", "email", "phone", "job_title", "status"]],
  ["PATCH", "/api/contacts/{id}", ["name", "email", "phone", "job_title", "status"]],
  ["POST", "/api/deals", ["name", "stage", "close_date"]],
  ["PATCH", "/api/deals/{id}", ["name", "stage", "close_date"]],
  ["POST", "/api/deals/{id}/move", ["stage"]],
  ["POST", "/api/activities", ["type", "description", "occurred_at", "follow_up_date"]],
  ["PATCH", "/api/activities/{id}", ["type", "description", "occurred_at", "follow_up_date"]],
  ["POST", "/api/products", ["name", "description"]],
  ["PATCH", "/api/products/{product_id}", ["name", "description"]],
  [
    "PATCH",
    "/api/settings",
    ["company_name", "address", "email", "phone", "tax_label", "tax_rate", "logo", "accent_color"],
  ],
  ["POST", "/api/quotes", ["valid_until"]],
  ["PATCH", "/api/quotes/{quote_id}", ["valid_until"]],
  ["PATCH", "/api/invoices/{invoice_id}", ["bill_to"]],
  ["POST", "/api/invoices/{invoice_id}/issue", ["bill_to"]],
  ["POST", "/api/invoices/{invoice_id}/payments", ["reference", "method", "paid_on"]],
  ["POST", "/api/bills", ["bill_number", "notes"]],
  ["PATCH", "/api/bills/{bill_id}", ["bill_number", "notes"]],
];
const BODY_FIELDS = BODY_TEXT.flatMap(([method, pattern, fields]) => fields.map((field) => [method, pattern, field]));

/** The text a route's query takes. */
const QUERY_TEXT: [string, string, string][] = [
  ["GET", "/api/aged-balances/customers", "on"],
  ["GET", "/api/aged-balances/suppliers", "on"],
  ["GET", "/api/books/balances", "on"],
  ["GET", "/api/books/entries", "account"],
  ["GET", "/api/books/entries", "from"],
  ["GET", "/api/books/entries", "to"],
  ["GET", "/api/books/entries", "q"],
  ["GET", "/api/books/entries", "kind"],
  ["GET", "/api/books/months", "from"],
  ["GET", "/api/books/months", "to"],
  ["GET", "/api/books/profit-and-loss", "period"],
  ["GET", "/api/books/profit-and-loss", "on"],
  ["GET", "/api/books/profit-and-loss/entries", "figure"],
  ["GET", "/api/books/profit-and-loss/entries", "from"],
  ["GET", "/api/books/profit-and-loss/entries", "to"],
  ["GET", "/api/cash-flow/expected", "month"],
  ["GET", "/api/search", "q"],
];

const UNSTORABLE_TEXT = { "a NUL character": "Harbor\u0000Pine", "half of a two-part character": "\ud800" };

const send = (t: TestApp, method: string, url: string, body?: unknown) => t.app.request(method, url, body);

describe("every route", () => {
  it("test_the_routes_were_found", () => {
    const has = (list: Route[], method: string, pattern: string) =>
      list.some((route) => route.method === method && route.pattern === pattern);
    expect(has(ROUTES, "POST", "/api/deals/{id}/move")).toBe(true);
    expect(has(ROUTES, "GET", "/api/meta")).toBe(true);
    expect(has(ROUTES, "GET", "/api/search")).toBe(true);
    expect(has(READS, "GET", "/api/settings")).toBe(true);
    expect(has(WRITES, "PATCH", "/api/settings")).toBe(true);
    expect(has(ROUTES, "PATCH", "/api/products/{product_id}")).toBe(true);
    expect(has(READS, "GET", "/api/invoices/money")).toBe(true);
    expect(has(WRITES, "POST", "/api/invoices/{invoice_id}/void")).toBe(true);
    expect(has(WRITES, "POST", "/api/invoices/from-quote/{quote_id}")).toBe(true);
    expect(has(RECORD_ROUTES, "DELETE", "/api/invoices/{invoice_id}/payments/{payment_id}")).toBe(true);
    expect(has(RECORD_ROUTES, "DELETE", "/api/invoices/{invoice_id}")).toBe(true);
    expect(has(RECORD_ROUTES, "GET", "/api/invoices/{invoice_id}/pdf")).toBe(true);
    expect(has(READS, "GET", "/api/settings/logo")).toBe(true);
    expect(withId("/api/invoices/{invoice_id}/payments/{payment_id}", 7)).toBe("/api/invoices/7/payments/7");
    expect(ROUTES.filter(({ method, pattern }) => method === "DELETE" && pattern.startsWith("/api/products"))).toEqual(
      [],
    );
    for (const [method, pattern] of [
      ["GET", "/api/quotes"],
      ["POST", "/api/quotes"],
      ["GET", "/api/quotes/new/{deal_id}"],
      ["GET", "/api/quotes/{quote_id}"],
      ["PATCH", "/api/quotes/{quote_id}"],
      ["POST", "/api/quotes/{quote_id}/send"],
      ["POST", "/api/quotes/{quote_id}/accept"],
      ["POST", "/api/quotes/{quote_id}/decline"],
      ["POST", "/api/quotes/{quote_id}/copy"],
      ["GET", "/api/quotes/{quote_id}/pdf"],
    ] as const)
      expect(has(ROUTES, method, pattern), `${method} ${pattern}`).toBe(true);
    expect(ROUTES.filter(({ method, pattern }) => method === "DELETE" && pattern.startsWith("/api/quotes"))).toEqual(
      [],
    );
    expect(has(RECORD_ROUTES, "DELETE", "/api/bills/{bill_id}")).toBe(true);
    for (const pattern of ["/api/bills/dashboard", "/api/cash-flow", "/api/cash-flow/expected"])
      expect(has(READS, "GET", pattern), pattern).toBe(true);
    for (const pattern of [
      "/api/aged-balances/customers",
      "/api/aged-balances/suppliers",
      "/api/books/balances",
      "/api/books/months",
      "/api/books/entries",
      "/api/books/profit-and-loss",
      "/api/books/profit-and-loss/entries",
    ])
      expect(has(READS, "GET", pattern), pattern).toBe(true);
    expect(has(ROUTES, KEYED[0]!.method, KEYED[0]!.pattern)).toBe(true);
    expect(has(RECORD_ROUTES, KEYED[0]!.method, KEYED[0]!.pattern)).toBe(false);
    for (const [method, pattern, field] of [...BODY_FIELDS, ...QUERY_TEXT]) {
      const found = ROUTES.some((route) => route.method === method && route.pattern === pattern);
      expect(found, `${method} ${pattern} ${field}`).toBe(true);
    }
    expect(RECORD_ROUTES.length).toBeGreaterThan(15);
  });

  for (const route of RECORD_ROUTES) {
    for (const value of [TOO_BIG, -TOO_BIG, "1000000000000000000000000000000", 0, -1, "abc", "1.5"]) {
      it(`test_an_id_that_cant_be_a_record_is_refused[${name(route)}-${value}]`, async () => {
        const t = emptyApp();
        const reply = await send(t, route.method, withId(route.pattern, value), sampleBody(route));
        expect(reply.status).toBe(422);
      });
    }

    it(`test_the_largest_possible_id_is_simply_missing[${name(route)}]`, async () => {
      const t = emptyApp();
      const reply = await send(t, route.method, withId(route.pattern, MAX_ID), sampleBody(route));
      expect(reply.status).toBe(404);
    });
  }

  for (const value of ["bank", "1", "Cash", "cash%00"]) {
    it(`test_a_key_that_is_not_an_account_is_simply_missing[${value}]`, async () => {
      const t = emptyApp();
      const reply = await send(t, KEYED[0]!.method, withId(KEYED[0]!.pattern, value));
      expect(reply.status).toBe(404);
    });
  }

  for (const route of WRITES) {
    for (const [label, body] of NOT_RECORDS) {
      it(`test_no_write_crashes_on_a_body_that_isnt_a_record[${name(route)}-${label}]`, async () => {
        const t = emptyApp();
        const reply = await send(t, route.method, withId(route.pattern, 1), body);
        expect([404, 422]).toContain(reply.status);
      });
    }
  }

  for (const [method, pattern, field] of BODY_FIELDS) {
    for (const [kind, text] of Object.entries(UNSTORABLE_TEXT)) {
      it(`test_text_the_database_cant_store_is_refused_in_every_body[${method} ${pattern}-${field}-${kind}]`, async () => {
        const t = emptyApp();
        const reply = await send(t, method!, withId(pattern!, 1), { [field!]: text });
        expect(reply.status).toBe(422);
        expect(Object.keys((reply.body as Body).fields as Body)).toContain(field);
      });
    }
  }

  for (const [method, pattern, field] of QUERY_TEXT) {
    it(`test_a_nul_character_is_refused_in_every_query[${method} ${pattern}-${field}]`, async () => {
      const t = emptyApp();
      const reply = await send(
        t,
        method,
        `${withId(pattern, 1)}?${new URLSearchParams({ [field]: UNSTORABLE_TEXT["a NUL character"] })}`,
      );
      expect(reply.status).toBe(422);
      expect(Object.keys((reply.body as Body).fields as Body)).toContain(field);
    });
  }

  for (const route of TIMELINES) {
    for (const query of [
      "limit=0",
      "limit=-1",
      "limit=501",
      "limit=abc",
      "offset=-1",
      "offset=abc",
      `offset=${TOO_BIG}`,
      `limit=${TOO_BIG}`,
    ]) {
      it(`test_a_bad_timeline_page_is_refused[${route.pattern}-${query}]`, async () => {
        const t = emptyApp();
        t.make.organization();
        t.make.contact();
        t.make.deal();
        expect((await t.get(`${withId(route.pattern, 1)}?${query}`)).status).toBe(422);
      });
    }
  }

  for (const path of ["/api/docs", "/api/redoc", "/api/openapi.json", "/api/nothing-here", "/api"]) {
    it(`test_nothing_else_is_served_under_api[${path}]`, async () => {
      const t = emptyApp();
      const reply = await t.get(path);
      expect([reply.status, reply.body]).toEqual([404, { detail: "Not Found" }]);
    });
  }

  it("test_a_crash_answers_in_plain_json_and_gives_nothing_away", async () => {
    const t = emptyApp();
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    // A database that fell over: the reads can't be answered.
    t.database.close();
    const reply = await t.get("/api/dashboard");
    quiet.mockRestore();
    expect([reply.status, reply.body]).toEqual([500, { detail: "Something went wrong." }]);
  });

  // A trigger stands in for a failure partway through winning a deal: it stops the contact's update, which
  // comes after the deal's and the stage change's.
  const failAtTheContact = (t: TestApp) =>
    t.database.exec(
      "CREATE TRIGGER partway BEFORE UPDATE ON contacts BEGIN SELECT RAISE(ABORT, 'partway through'); END",
    );

  it("test_a_failed_write_changes_nothing", async () => {
    const t = emptyApp();
    const contact = t.make.contact();
    const made = t.make.deal("Annual support", { main_contact_id: contact });
    failAtTheContact(t);
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);

    expect((await t.post(`/api/deals/${made}/move`, { stage: "won" })).status).toBe(500);
    quiet.mockRestore();
    expect((await t.get(`/api/deals/${made}`)).body.stage).toBe("new");
    expect((await t.get(`/api/deals/${made}/timeline`)).body.total).toBe(0);
  });

  it("test_a_write_still_works_after_one_has_failed", async () => {
    // A failure must let go of the write lock, or every later save would hang.
    const t = emptyApp();
    const contact = t.make.contact();
    const made = t.make.deal("Annual support", { main_contact_id: contact });
    failAtTheContact(t);
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await t.post(`/api/deals/${made}/move`, { stage: "won" })).status).toBe(500);
    quiet.mockRestore();
    t.database.exec("DROP TRIGGER partway");
    expect((await t.post(`/api/deals/${made}/move`, { stage: "won" })).status).toBe(200);
  });
});
