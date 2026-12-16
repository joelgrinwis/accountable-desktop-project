import { describe, expect, it } from "vitest";

import { createApp } from "./app.js";
import { emptyApp, type TestApp } from "./area-testing.js";
import { MAX_CENTS } from "./common.js";
import { activity, deal } from "./crm/testing.js";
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

// The top bar's search (K1, K2, K4, K5), moved from the Python tests with their names.
describe("the top bar's search", () => {
  const SEARCH = "/api/search";
  const empty = { count: 0, results: [] };
  type Group = { count: number; results: Record<string, unknown>[] };

  const search = async (t: TestApp, text: string): Promise<Record<string, Group>> => {
    const reply = await t.get(`${SEARCH}?q=${encodeURIComponent(text)}`);
    expect(reply.status, JSON.stringify(reply.body)).toBe(200);
    return reply.body as unknown as Record<string, Group>;
  };
  const names = async (t: TestApp, text: string, kind = "organizations") =>
    (await search(t, text))[kind]!.results.map((result) => result.name);

  it("test_each_kind_is_found_by_part_of_its_name_in_any_case", async () => {
    const t = emptyApp();
    const harbor = t.make.organization("Harbor & Pine", { industry: "Logistics" });
    const sam = t.make.contact("Sam Harbinger", { organization_id: harbor });
    const made = deal(t, "Harbor refit", { organization_id: harbor, main_contact_id: sam, stage: "proposal" });
    const survey = t.make.product("Harbor survey", { unit_price_cents: 125050 });
    t.make.organization("Elm Street Bakery");

    expect(await search(t, "HARB")).toEqual({
      organizations: { count: 1, results: [{ id: harbor, name: "Harbor & Pine", industry: "Logistics" }] },
      contacts: {
        count: 1,
        results: [{ id: sam, name: "Sam Harbinger", organization_name: "Harbor & Pine" }],
      },
      deals: {
        count: 1,
        results: [{ id: made, name: "Harbor refit", stage: "proposal", organization_name: "Harbor & Pine" }],
      },
      products: { count: 1, results: [{ id: survey, name: "Harbor survey", unit_price_cents: 125050 }] },
    });
  });

  it("test_no_match_gives_empty_groups", async () => {
    const t = emptyApp();
    t.make.organization("Harbor & Pine");
    expect(await search(t, "harbour")).toEqual({
      organizations: empty,
      contacts: empty,
      deals: empty,
      products: empty,
    });
  });

  it("test_only_names_are_searched_and_never_activities", async () => {
    const t = emptyApp();
    const organization = t.make.organization("Quiet Co", { industry: "Harbor services", notes: "Harbor" });
    const contact = t.make.contact("Sam Carter", { organization_id: organization, email: "harbor@example.com" });
    activity(t, { contact_id: contact, description: "Harbor visit" });
    expect(Object.values(await search(t, "harbor")).every((group) => group.count === 0)).toBe(true);
  });

  it("test_blank_links_show_as_none", async () => {
    const t = emptyApp();
    const contact = t.make.contact("Orphan Contact");
    deal(t, "Orphan Deal", { main_contact_id: contact });
    t.make.organization("Orphan Org");
    const found = await search(t, "orphan");
    expect(found.organizations!.results[0]!.industry).toBeNull();
    expect(found.contacts!.results[0]!.organization_name).toBeNull();
    expect(found.deals!.results[0]!.organization_name).toBeNull();
  });

  it("test_accented_letters_match_in_any_case", async () => {
    const t = emptyApp();
    t.make.organization("Émile Zola Books");
    t.make.organization("Ørsted Wind");
    expect(await names(t, "émile")).toEqual(["Émile Zola Books"]);
    expect(await names(t, "ÉMILE")).toEqual(["Émile Zola Books"]);
    expect(await names(t, "øRSTED")).toEqual(["Ørsted Wind"]);
  });

  for (const [text, found] of [
    ["%", ["100% Organic"]],
    ["_", ["Snake_case Ltd"]],
    ["/", ["A/B Testing"]],
    ["0%", ["100% Organic"]],
    ["e_c", ["Snake_case Ltd"]],
  ] as const) {
    it(`test_wildcards_and_the_escape_character_match_only_themselves[${text}-${found}]`, async () => {
      const t = emptyApp();
      for (const name of ["100% Organic", "Snake_case Ltd", "A/B Testing", "Plain Name", "Snakes case"])
        t.make.organization(name);
      expect(await names(t, text)).toEqual(found);
    });
  }

  it("test_spaces_at_either_end_are_ignored", async () => {
    const t = emptyApp();
    t.make.organization("Harbor & Pine");
    expect(await names(t, "  harbor  ")).toEqual(["Harbor & Pine"]);
    expect(await names(t, "r & p")).toEqual(["Harbor & Pine"]);
    expect(await names(t, "harbor  pine")).toEqual([]);
  });

  it("test_names_that_start_with_the_text_come_first_then_the_rest_alphabetically", async () => {
    const t = emptyApp();
    for (const name of ["Bay Harbor", "harbor east", "Old Harbor", "Harbor & Pine", "Alpha Harbor"])
      t.make.organization(name);
    expect(await names(t, "harbor")).toEqual([
      "Harbor & Pine",
      "harbor east",
      "Alpha Harbor",
      "Bay Harbor",
      "Old Harbor",
    ]);
  });

  it("test_accented_names_sort_among_their_plain_letters", async () => {
    const t = emptyApp();
    for (const name of ["Mile End", "Émile", "Gilead"]) t.make.organization(name);
    expect(await names(t, "ile")).toEqual(["Émile", "Gilead", "Mile End"]);
  });

  it("test_each_group_shows_five_with_the_count_of_all", async () => {
    const t = emptyApp();
    const organization = t.make.organization("Harbor & Pine");
    for (const letter of "GFEDCBA") t.make.contact(`${letter} Sam`, { organization_id: organization });
    const found = (await search(t, "sam")).contacts!;
    expect(found.count).toBe(7);
    expect(found.results.map((result) => result.name)).toEqual(["A Sam", "B Sam", "C Sam", "D Sam", "E Sam"]);
  });

  it("test_the_same_name_twice_keeps_the_older_first", async () => {
    const t = emptyApp();
    const first = t.make.organization("Twin");
    const second = t.make.organization("Twin");
    expect((await search(t, "twin")).organizations!.results.map((result) => result.id)).toEqual([first, second]);
  });

  for (const query of ["", "?q=", "?q=%20%20%20", `?q=${"a".repeat(101)}`, `?q=%20${"a".repeat(101)}%20`]) {
    it(`test_a_blank_or_over_long_search_is_refused[${query.slice(0, 12)}]`, async () => {
      const t = emptyApp();
      const reply = await t.get(`${SEARCH}${query}`);
      expect(reply.status).toBe(422);
      expect(Object.keys(reply.body.fields as object)).toEqual(["q"]);
    });
  }

  it("test_the_longest_search_works_with_spaces_around_it", async () => {
    const t = emptyApp();
    const longName = "a".repeat(100);
    t.make.organization(longName);
    expect(await names(t, `  ${longName}  `)).toEqual([longName]);
  });

  for (const query of ["%00", "harb%00or", "%20%00%20"]) {
    it(`test_a_search_holding_a_nul_character_is_refused[${query}]`, async () => {
      const t = emptyApp();
      const reply = await t.get(`${SEARCH}?q=${query}`);
      expect(reply.status).toBe(422);
      expect(reply.body.fields).toEqual({ q: "Use plain text here" });
    });
  }

  it("test_text_with_no_valid_encoding_finds_nothing_rather_than_failing", async () => {
    const t = emptyApp();
    expect((await t.get(`${SEARCH}?q=%FF%FE`)).status).toBe(200);
  });

  // Products (K1, K4, K5, G10)

  it("test_the_groups_come_in_order_with_products_fourth", async () => {
    const t = emptyApp();
    expect(Object.keys(await search(t, "harbor"))).toEqual(["organizations", "contacts", "deals", "products"]);
  });

  it("test_a_product_is_found_by_part_of_its_name_in_any_case_with_its_price_in_cents", async () => {
    const t = emptyApp();
    const survey = t.make.product("Rooftop survey", { unit_price_cents: 125050 });
    t.make.product("Label printer", { unit_price_cents: 28995 });
    expect((await search(t, "TOP SUR")).products).toEqual({
      count: 1,
      results: [{ id: survey, name: "Rooftop survey", unit_price_cents: 125050 }],
    });
  });

  it("test_the_largest_price_comes_back_exactly", async () => {
    const t = emptyApp();
    t.make.product("Everything", { unit_price_cents: MAX_CENTS });
    expect((await search(t, "everything")).products!.results[0]!.unit_price_cents).toBe(MAX_CENTS);
  });

  it("test_archived_products_are_left_out_of_the_results_and_the_count", async () => {
    const t = emptyApp();
    t.make.product("Label printer", { active: 0 });
    const kept = t.make.product("Label maker");
    expect((await search(t, "label")).products).toEqual({
      count: 1,
      results: [{ id: kept, name: "Label maker", unit_price_cents: 4950 }],
    });
  });

  it("test_a_products_description_isnt_searched", async () => {
    const t = emptyApp();
    t.make.product("Training day", { description: "On site, at the harbor" });
    expect((await search(t, "harbor")).products!.count).toBe(0);
  });

  it("test_products_show_five_with_the_count_of_all_in_order", async () => {
    const t = emptyApp();
    for (const name of ["Pro seat", "Basic seat", "Seat pack", "Extra seat", "Team seat", "Annual seat"])
      t.make.product(name);
    const found = (await search(t, "seat")).products!;
    expect(found.count).toBe(6);
    expect(found.results.map((result) => result.name)).toEqual([
      "Seat pack",
      "Annual seat",
      "Basic seat",
      "Extra seat",
      "Pro seat",
    ]);
  });

  // Bills (K1)

  it("test_a_bills_number_and_notes_find_nothing", async () => {
    // Bills are found from their own table's search, not the top bar's.
    const t = emptyApp();
    const supplier = t.make.organization("Northwind Software");
    const reply = await t.post("/api/bills", {
      organization_id: supplier,
      bill_number: "HARBOR-0042",
      bill_date: "2026-10-01",
      amount_cents: 124000,
      tax_cents: 0,
      category: "software",
      notes: "Harbor office rent",
    });
    expect(reply.status, JSON.stringify(reply.body)).toBe(201);
    expect(await search(t, "harbor")).toEqual({
      organizations: empty,
      contacts: empty,
      deals: empty,
      products: empty,
    });
  });
});
