import { describe, expect, it } from "vitest";

import { MAX_CENTS } from "../common.js";
import { USER } from "../app.js";
import { emptyApp, fieldsOf, list, NOW_TEXT, type Body, type TestApp } from "../area-testing.js";
import { MAX_NAME_LENGTH } from "./routes.js";

const PRODUCTS = "/api/products";
const ME = { id: USER.id, name: USER.name };
const LATER_TEXT = "2026-10-31T17:00:00Z";
const PRICE_MESSAGE = "Enter a price in dollars and cents, such as 49.50";
const TAKEN = "A product with this name already exists";
const ARCHIVED_TAKEN = "An archived product has this name. Restore it or choose another.";
const TOO_LONG = "Keep the name to 200 characters or fewer";

async function add(t: TestApp, name = "Pro license", values: Body = {}): Promise<Body> {
  const reply = await t.post(PRODUCTS, { name, unit_price_cents: 4950, ...values });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body;
}

const whoAndWhen = (reply: Body) => [reply.created_by, reply.created_at, reply.updated_by, reply.updated_at];
const howMany = (t: TestApp) => (t.database.prepare("SELECT COUNT(*) AS n FROM products").get() as { n: number }).n;
const later = (t: TestApp) => (t.clock.at = new Date("2026-10-31T17:00:00Z"));

describe("adding, reading and editing", () => {
  it("test_an_add_gives_the_product_active_with_who_added_it", async () => {
    const t = emptyApp();
    const added = await add(t, "Pro license", { description: "Per user, per year" });
    expect(added).toEqual({
      id: added.id,
      name: "Pro license",
      description: "Per user, per year",
      unit_price_cents: 4950,
      active: true,
      created_at: NOW_TEXT,
      created_by: ME,
      updated_at: NOW_TEXT,
      updated_by: ME,
    });
    expect((await t.get(`${PRODUCTS}/${added.id}`)).body).toEqual(added);
  });

  it("test_a_description_is_optional_and_blank_is_none", async () => {
    const t = emptyApp();
    expect((await add(t, "Pro license")).description).toBeNull();
    expect((await add(t, "Team license", { description: "   " })).description).toBeNull();
  });

  it("test_an_edit_changes_only_the_fields_sent_and_records_who_made_it", async () => {
    const t = emptyApp();
    const product = await add(t, "Pro license", { description: "Per user, per year" });
    later(t);
    const edited = (await t.patch(`${PRODUCTS}/${product.id}`, { unit_price_cents: 5000 })).body;
    expect([edited.name, edited.description, edited.unit_price_cents]).toEqual([
      "Pro license",
      "Per user, per year",
      5000,
    ]);
    expect(whoAndWhen(edited)).toEqual([ME, NOW_TEXT, ME, LATER_TEXT]);
    expect(whoAndWhen((await t.get(`${PRODUCTS}/${product.id}`)).body)).toEqual(whoAndWhen(edited));
  });

  it("test_a_description_can_be_cleared", async () => {
    const t = emptyApp();
    const product = await add(t, "Pro license", { description: "Per user, per year" });
    expect((await t.patch(`${PRODUCTS}/${product.id}`, { description: null })).body.description).toBeNull();
  });

  it("test_archiving_and_restoring_are_changes_by_whoever_made_them", async () => {
    const t = emptyApp();
    const product = await add(t);
    later(t);
    const archived = (await t.patch(`${PRODUCTS}/${product.id}`, { active: false })).body;
    expect(archived.active).toBe(false);
    expect(whoAndWhen(archived)).toEqual([ME, NOW_TEXT, ME, LATER_TEXT]);
    const restored = (await t.patch(`${PRODUCTS}/${product.id}`, { active: true })).body;
    expect(restored.active).toBe(true);
  });

  it("test_an_archived_product_keeps_its_details_and_can_still_be_edited", async () => {
    const t = emptyApp();
    const product = await add(t, "Pro license", { description: "Per user, per year" });
    await t.patch(`${PRODUCTS}/${product.id}`, { active: false });
    const edited = (await t.patch(`${PRODUCTS}/${product.id}`, { unit_price_cents: 6000 })).body;
    expect([edited.name, edited.description, edited.unit_price_cents, edited.active]).toEqual([
      "Pro license",
      "Per user, per year",
      6000,
      false,
    ]);
  });

  it("test_a_save_that_alters_nothing_isnt_a_change", async () => {
    const t = emptyApp();
    const product = await add(t, "Pro license", { description: "Per user, per year" });
    later(t);
    const same = { name: "Pro license", description: "Per user, per year", unit_price_cents: 4950, active: true };
    const reply = (await t.patch(`${PRODUCTS}/${product.id}`, same)).body;
    expect(whoAndWhen(reply)).toEqual([ME, NOW_TEXT, ME, NOW_TEXT]);
  });

  it("test_the_list_holds_every_product_archived_ones_included_by_name", async () => {
    const t = emptyApp();
    const training = t.make.product("Training day", { unit_price_cents: 125000 });
    const support = t.make.product("Annual support", { unit_price_cents: 360000, description: "Weekdays", active: 0 });
    expect((await t.get(PRODUCTS)).body).toEqual([
      { id: support, name: "Annual support", description: "Weekdays", unit_price_cents: 360000, active: false },
      { id: training, name: "Training day", description: null, unit_price_cents: 125000, active: true },
    ]);
  });

  it("test_a_missing_product_is_a_404", async () => {
    const t = emptyApp();
    expect((await t.get(`${PRODUCTS}/999`)).status).toBe(404);
    expect((await t.patch(`${PRODUCTS}/999`, { active: false })).status).toBe(404);
  });

  it("test_a_product_cant_be_deleted", async () => {
    const t = emptyApp();
    const product = t.make.product();
    expect((await t.delete(`${PRODUCTS}/${product}`)).status).toBe(404);
    expect((await t.get(`${PRODUCTS}/${product}`)).status).toBe(200);
    expect(list(await t.get(PRODUCTS))).toHaveLength(1);
  });

  it("test_a_body_naming_someone_or_a_key_changes_nothing", async () => {
    const t = emptyApp();
    const planted = { created_by: "someone", updated_by: "someone", created_at: "2020-01-01T00:00:00Z", name_key: "x" };
    const added = await add(t, "Pro license", planted);
    expect(whoAndWhen(added)).toEqual([ME, NOW_TEXT, ME, NOW_TEXT]);
    const edited = (await t.patch(`${PRODUCTS}/${added.id}`, { unit_price_cents: 1, ...planted })).body;
    expect(edited.updated_by).toEqual(ME);
    expect((await add(t, "X")).name).toBe("X");
  });
});

describe("names", () => {
  for (const [held, sent] of [
    ["Pro license", "PRO LICENSE"],
    ["émile", "ÉMILE"],
    ["Straße", "STRASSE"],
    ["Café", "Café"],
    ["Café", "CAFÉ"],
  ] as const) {
    it(`test_a_name_taken_in_any_case_is_refused (${held} / ${sent})`, async () => {
      const t = emptyApp();
      await add(t, held);
      const reply = await t.post(PRODUCTS, { name: sent, unit_price_cents: 1 });
      expect([reply.status, reply.body]).toEqual([422, { detail: "Check the form.", fields: { name: TAKEN } }]);
      expect(howMany(t)).toBe(1);
    });
  }

  it("test_spaces_at_the_ends_are_dropped_before_the_check", async () => {
    const t = emptyApp();
    await add(t);
    expect(fieldsOf(await t.post(PRODUCTS, { name: "  Pro license  ", unit_price_cents: 1 }))).toEqual({ name: TAKEN });
    expect((await add(t, "  Training day  ")).name).toBe("Training day");
  });

  it("test_a_name_has_200_characters_at_most_not_counting_spaces_at_the_ends", async () => {
    const t = emptyApp();
    expect((await add(t, `  ${"x".repeat(MAX_NAME_LENGTH)}  `)).name).toBe("x".repeat(MAX_NAME_LENGTH));
    expect(fieldsOf(await t.post(PRODUCTS, { name: "y".repeat(201), unit_price_cents: 1 }))).toEqual({
      name: TOO_LONG,
    });
    const product = await add(t, "Training day");
    expect(fieldsOf(await t.patch(`${PRODUCTS}/${product.id}`, { name: "y".repeat(201) }))).toEqual({ name: TOO_LONG });
    expect((await t.get(`${PRODUCTS}/${product.id}`)).body.name).toBe("Training day");
    expect(howMany(t)).toBe(2);
  });

  it("test_a_name_an_archived_product_has_says_so", async () => {
    const t = emptyApp();
    t.make.product("Pro license", { active: 0 });
    expect(fieldsOf(await t.post(PRODUCTS, { name: "pro license", unit_price_cents: 1 }))).toEqual({
      name: ARCHIVED_TAKEN,
    });
  });

  it("test_a_rename_to_a_taken_name_is_refused", async () => {
    const t = emptyApp();
    t.make.product("Pro license");
    t.make.product("Old license", { active: 0 });
    const training = t.make.product("Training day");
    expect(fieldsOf(await t.patch(`${PRODUCTS}/${training}`, { name: "PRO LICENSE" }))).toEqual({ name: TAKEN });
    expect(fieldsOf(await t.patch(`${PRODUCTS}/${training}`, { name: "old LICENSE" }))).toEqual({
      name: ARCHIVED_TAKEN,
    });
    expect((await t.get(`${PRODUCTS}/${training}`)).body.name).toBe("Training day");
  });

  it("test_a_product_can_change_the_case_of_its_own_name", async () => {
    const t = emptyApp();
    const product = await add(t);
    const reply = await t.patch(`${PRODUCTS}/${product.id}`, { name: "PRO License" });
    expect([reply.status, reply.body.name]).toEqual([200, "PRO License"]);
    expect(fieldsOf(await t.post(PRODUCTS, { name: "pro license", unit_price_cents: 1 }))).toEqual({ name: TAKEN });
  });

  it("test_a_renamed_product_frees_its_old_name", async () => {
    const t = emptyApp();
    const product = await add(t);
    await t.patch(`${PRODUCTS}/${product.id}`, { name: "Team license" });
    expect((await add(t, "Pro license")).name).toBe("Pro license");
    expect(fieldsOf(await t.post(PRODUCTS, { name: "TEAM license", unit_price_cents: 1 }))).toEqual({ name: TAKEN });
  });

  it("test_the_database_refuses_a_second_product_with_the_same_key", () => {
    const t = emptyApp();
    t.make.product("Pro license");
    expect(() => t.make.product("PRO LICENSE")).toThrow(/UNIQUE|unique/);
  });
});

describe("prices", () => {
  for (const cents of [0, 1, MAX_CENTS]) {
    it(`test_a_price_from_nothing_to_a_trillion_dollars_is_kept_to_the_cent (${cents})`, async () => {
      const t = emptyApp();
      const product = await add(t, "Pro license", { unit_price_cents: cents });
      expect((await t.get(`${PRODUCTS}/${product.id}`)).body.unit_price_cents).toBe(cents);
    });
  }

  for (const price of [-1, MAX_CENTS + 1, 49.5, "4950", true, null]) {
    it(`test_anything_but_whole_cents_in_range_is_refused (${JSON.stringify(price)})`, async () => {
      const t = emptyApp();
      const expected = { unit_price_cents: PRICE_MESSAGE };
      expect(fieldsOf(await t.post(PRODUCTS, { name: "Pro license", unit_price_cents: price }))).toEqual(expected);
      const product = await add(t, "Training day");
      expect(fieldsOf(await t.patch(`${PRODUCTS}/${product.id}`, { unit_price_cents: price }))).toEqual(expected);
      expect((await t.get(`${PRODUCTS}/${product.id}`)).body.unit_price_cents).toBe(4950);
    });
  }

  it("test_a_product_needs_a_name_and_a_price", async () => {
    const t = emptyApp();
    expect(fieldsOf(await t.post(PRODUCTS, {}))).toEqual({ name: "Enter a name", unit_price_cents: PRICE_MESSAGE });
    expect(fieldsOf(await t.post(PRODUCTS, { name: "  ", unit_price_cents: 1 }))).toEqual({ name: "Enter a name" });
  });

  it("test_a_bad_description_gets_this_areas_message_not_the_crms", async () => {
    const t = emptyApp();
    const body = { name: "Pro license", unit_price_cents: 1, description: 12 };
    expect(fieldsOf(await t.post(PRODUCTS, body))).toEqual({ description: "Check this field" });
    const product = await add(t);
    expect(fieldsOf(await t.patch(`${PRODUCTS}/${product.id}`, { description: ["x"] }))).toEqual({
      description: "Check this field",
    });
  });

  for (const active of ["false", 0, null]) {
    it(`test_active_is_true_or_false (${JSON.stringify(active)})`, async () => {
      const t = emptyApp();
      const product = await add(t);
      expect(fieldsOf(await t.patch(`${PRODUCTS}/${product.id}`, { active }))).toEqual({
        active: "Choose whether the product is active",
      });
    });
  }
});
