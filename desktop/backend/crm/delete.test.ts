import { describe, expect, it } from "vitest";

import { HOLDS } from "../app.js";
import { emptyApp, NOW, TODAY, type Body, type TestApp } from "../area-testing.js";
import { stored } from "../common.js";
import type { Hold } from "../http.js";
import { listed, plural } from "./writes.js";
import { ACTIVITIES, activity, CONTACTS, DEALS, deal, get, ORGS, withHolds } from "./testing.js";

const count = (t: TestApp, table: string, where = "1 = 1", ...params: number[]): number =>
  (t.database.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get(...params) as { n: number }).n;

describe("deleting records", () => {
  it("test_deleting_an_organization_keeps_its_contacts_and_deals", async () => {
    const t = emptyApp();
    const organization = t.make.organization();
    const contacts = [0, 1, 2, 3].map((n) => t.make.contact(`Contact ${n}`, { organization_id: organization }));
    const deals = [0, 1, 2].map((n) => deal(t, `Deal ${n}`, { organization_id: organization }));

    const impact = (await t.get(`${ORGS}/${organization}/delete-impact`)).body;
    expect(impact).toEqual({ contacts: 4, deals: 3, held_by: [] });

    expect((await t.delete(`${ORGS}/${organization}`)).status).toBe(204);

    expect((await t.get(`${ORGS}/${organization}`)).status).toBe(404);
    expect(contacts.length).toBe(impact.contacts);
    expect(contacts.every((contact) => get(t, "contacts", contact).organization_id === null)).toBe(true);
    expect(deals.every((id) => get(t, "deals", id).organization_id === null)).toBe(true);
  });

  it("test_deleting_a_contact_keeps_their_deals_and_removes_their_activities", async () => {
    const t = emptyApp();
    const contact = t.make.contact();
    const deals = [0, 1].map((n) => deal(t, `Deal ${n}`, { main_contact_id: contact }));
    for (let n = 0; n < 3; n++) activity(t, { contact_id: contact });

    const impact = (await t.get(`${CONTACTS}/${contact}/delete-impact`)).body;
    expect(impact).toEqual({ deals: 2, activities: 3 });

    expect((await t.delete(`${CONTACTS}/${contact}`)).status).toBe(204);

    expect(deals.every((id) => get(t, "deals", id).main_contact_id === null)).toBe(true);
    expect(count(t, "activities")).toBe(0);
  });

  it("test_a_deals_activities_stay_when_its_main_contact_goes", async () => {
    const t = emptyApp();
    const contact = t.make.contact();
    const made = deal(t, "Annual support", { main_contact_id: contact });
    activity(t, { deal_id: made });
    activity(t, { contact_id: contact });

    await t.delete(`${CONTACTS}/${contact}`);

    expect(count(t, "activities", "deal_id = ?", made)).toBe(1);
    expect(count(t, "activities")).toBe(1);
  });

  it("test_deleting_a_deal_removes_its_activities_and_stage_changes", async () => {
    const t = emptyApp();
    const made = deal(t);
    const other = deal(t, "Other");
    activity(t, { deal_id: made });
    activity(t, { deal_id: made });
    activity(t, { deal_id: other });
    await t.post(`${DEALS}/${made}/move`, { stage: "qualified" });

    const impact = (await t.get(`${DEALS}/${made}/delete-impact`)).body;
    expect(impact).toEqual({ activities: 2, stage_changes: 1, won: false, value: 10000, held_by: [] });

    expect((await t.delete(`${DEALS}/${made}`)).status).toBe(204);

    expect(count(t, "activities")).toBe(1);
    expect(count(t, "stage_changes")).toBe(0);
  });

  it("test_deleting_a_won_deal_says_so_and_its_revenue_leaves_the_dashboard", async () => {
    const t = emptyApp();
    const made = deal(t, "Annual support", { stage: "won", value: 7000, close_date: TODAY });
    expect((await t.get("/api/dashboard")).body.revenue_this_month).toBe(7000);

    const impact = (await t.get(`${DEALS}/${made}/delete-impact`)).body;
    expect(impact.won).toBe(true);
    expect(impact.value).toBe(7000);

    await t.delete(`${DEALS}/${made}`);
    expect((await t.get("/api/dashboard")).body.revenue_this_month).toBe(0);
  });

  it("test_deleting_an_activity_removes_it_from_timelines_and_the_dashboard", async () => {
    const t = emptyApp();
    const contact = t.make.contact();
    const made = deal(t, "Annual support", { main_contact_id: contact });
    const logged = activity(t, { deal_id: made, follow_up_date: "2026-11-05", occurred_at: stored(NOW) });

    expect((await t.get(`${CONTACTS}/${contact}/timeline`)).body.total).toBe(1);
    expect(((await t.get("/api/dashboard")).body.follow_ups as Body).upcoming).toBe(1);

    expect((await t.delete(`${ACTIVITIES}/${logged}`)).status).toBe(204);

    expect((await t.get(`${CONTACTS}/${contact}/timeline`)).body.total).toBe(0);
    expect((await t.get(`${DEALS}/${made}/timeline`)).body.total).toBe(0);
    const dashboard = (await t.get("/api/dashboard")).body;
    expect((dashboard.follow_ups as Body).upcoming).toBe(0);
    expect(dashboard.recent).toEqual([]);
  });

  it("test_a_won_deal_stays_counted_after_its_organization_and_contact_go", async () => {
    const t = emptyApp();
    const organization = t.make.organization();
    const contact = t.make.contact("Sam Carter", { organization_id: organization });
    deal(t, "Annual support", {
      stage: "won",
      value: 9000,
      close_date: TODAY,
      organization_id: organization,
      main_contact_id: contact,
    });

    await t.delete(`${ORGS}/${organization}`);
    await t.delete(`${CONTACTS}/${contact}`);

    const dashboard = (await t.get("/api/dashboard")).body;
    expect(dashboard.revenue_this_month).toBe(9000);
    expect(dashboard.deals_won_this_month).toBe(1);
  });
});

// These stand in for a later area's records, such as a deal's invoices or an organization's
// bills, so the checks don't rest on any one area: a deal's activities, and an organization's
// contacts and deals.
const STAND_IN_HOLDS: Hold[] = [
  { held: "deals", table: "activities", column: "deal_id", noun: "activity" },
  { held: "organizations", table: "contacts", column: "organization_id", noun: "contact" },
  { held: "organizations", table: "deals", column: "organization_id", noun: "deal" },
];

async function addQuote(t: TestApp, dealId: number): Promise<number> {
  const reply = await t.post("/api/quotes", { deal_id: dealId });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body.id as number;
}

describe("what holds a record", () => {
  it("test_quotes_and_invoices_hold_deals_and_invoices_and_bills_hold_organizations", () => {
    // Each area's holds join the app's, so this checks that each is there, not that they're the only holds.
    const given = HOLDS.map((hold) => [hold.held, hold.noun]);
    expect(given).toContainEqual(["deals", "quote"]);
    expect(given).toContainEqual(["organizations", "bill"]);
    const invoices = HOLDS.filter((hold) => hold.noun === "invoice").map((hold) => [hold.column, hold.held]);
    expect(invoices).toEqual([
      ["deal_id", "deals"],
      ["organization_id", "organizations"],
    ]);
  });

  it("test_a_deal_with_quotes_cant_be_deleted", async () => {
    const t = emptyApp();
    const made = deal(t);
    for (let n = 0; n < 2; n++) await addQuote(t, made);

    expect((await t.get(`${DEALS}/${made}/delete-impact`)).body.held_by).toEqual([{ noun: "quote", count: 2 }]);
    const refused = await t.delete(`${DEALS}/${made}`);
    expect([refused.status, refused.body]).toEqual([
      409,
      { detail: "This deal has 2 quotes, so it can't be deleted." },
    ]);
    expect((await t.get(`${DEALS}/${made}`)).status).toBe(200);
    expect(count(t, "quotes")).toBe(2);
  });

  it("test_an_organization_whose_deals_have_quotes_still_deletes_leaving_the_deals_and_quotes", async () => {
    const t = emptyApp();
    const organization = t.make.organization();
    const made = deal(t, "Annual support", { organization_id: organization });
    const quote = await addQuote(t, made);

    expect((await t.get(`${ORGS}/${organization}/delete-impact`)).body.held_by).toEqual([]);
    expect((await t.delete(`${ORGS}/${organization}`)).status).toBe(204);

    expect(get(t, "deals", made).organization_id).toBeNull();
    const prepared = (await t.get(`/api/quotes/${quote}`)).body.prepared_for as Body;
    expect(prepared.organization).toBeNull();
  });

  it("test_a_deal_with_only_a_draft_cant_be_deleted", async () => {
    const t = emptyApp();
    const made = deal(t, "Annual support", { stage: "won" });
    t.make.invoice(made);
    t.make.invoice(made);

    expect((await t.get(`${DEALS}/${made}/delete-impact`)).body.held_by).toEqual([{ noun: "invoice", count: 2 }]);
    const refused = await t.delete(`${DEALS}/${made}`);
    expect([refused.status, refused.body]).toEqual([
      409,
      { detail: "This deal has 2 invoices, so it can't be deleted." },
    ]);
    expect(count(t, "invoices")).toBe(2);
  });

  it("test_an_organization_with_an_issued_invoice_cant_be_deleted", async () => {
    const t = emptyApp();
    const organization = t.make.organization();
    const made = deal(t, "Annual support", { stage: "won" });
    t.make.invoice(made, { status: "issued", organization_id: organization, number: "INV-0001" });

    const impact = (await t.get(`${ORGS}/${organization}/delete-impact`)).body;
    expect(impact.held_by).toEqual([{ noun: "invoice", count: 1 }]);
    const refused = await t.delete(`${ORGS}/${organization}`);
    expect([refused.status, refused.body]).toEqual([
      409,
      { detail: "This organization has 1 invoice, so it can't be deleted." },
    ]);
  });

  it("test_a_draft_doesnt_hold_its_deals_organization", async () => {
    // Only an issued invoice belongs to an organization (V11), so a draft holds its deal alone.
    const t = emptyApp();
    const organization = t.make.organization();
    const made = deal(t, "Annual support", { stage: "won", organization_id: organization });
    t.make.invoice(made);
    expect((await t.delete(`${ORGS}/${organization}`)).status).toBe(204);
    expect((await t.get(`${DEALS}/${made}`)).body.organization_id).toBeNull();
  });

  it("test_the_database_refuses_a_held_delete_that_gets_past_the_route", () => {
    const t = emptyApp();
    const made = deal(t, "Annual support", { stage: "won" });
    t.make.invoice(made);
    expect(() => t.database.prepare("DELETE FROM deals WHERE id = ?").run(made)).toThrow(/constraint/i);
  });

  it("test_a_hold_holds_the_table_its_link_points_at", () => {
    expect(STAND_IN_HOLDS.map((hold) => hold.held)).toEqual(["deals", "organizations", "organizations"]);
  });

  it("test_a_held_deal_says_what_holds_it_and_cant_be_deleted", async () => {
    const t = emptyApp();
    const held = withHolds(t, STAND_IN_HOLDS);
    const made = deal(t);
    activity(t, { deal_id: made });
    activity(t, { deal_id: made });

    expect((await held.get(`${DEALS}/${made}/delete-impact`)).body.held_by).toEqual([{ noun: "activity", count: 2 }]);

    const refused = await held.delete(`${DEALS}/${made}`);
    expect([refused.status, refused.body]).toEqual([
      409,
      { detail: "This deal has 2 activities, so it can't be deleted." },
    ]);
    expect((await held.get(`${DEALS}/${made}`)).status).toBe(200);
    expect(count(t, "activities")).toBe(2);
  });

  it("test_a_held_organization_names_each_kind_that_holds_it", async () => {
    const t = emptyApp();
    const held = withHolds(t, STAND_IN_HOLDS);
    const organization = t.make.organization();
    t.make.contact("Sam Carter", { organization_id: organization });
    deal(t, "One", { organization_id: organization });
    deal(t, "Two", { organization_id: organization });

    const impact = (await held.get(`${ORGS}/${organization}/delete-impact`)).body;
    expect(impact.held_by).toEqual([
      { noun: "contact", count: 1 },
      { noun: "deal", count: 2 },
    ]);

    const refused = await held.delete(`${ORGS}/${organization}`);
    expect(refused.status).toBe(409);
    expect(refused.body.detail).toBe("This organization has 1 contact and 2 deals, so it can't be deleted.");
    expect((await held.get(`${ORGS}/${organization}`)).status).toBe(200);
  });

  it("test_only_what_points_at_a_record_holds_it", async () => {
    const t = emptyApp();
    const held = withHolds(t, STAND_IN_HOLDS);
    const heldDeal = deal(t, "Held");
    const freeDeal = deal(t, "Free");
    activity(t, { deal_id: heldDeal });
    const organization = t.make.organization();

    expect((await held.get(`${DEALS}/${freeDeal}/delete-impact`)).body.held_by).toEqual([]);
    expect((await held.delete(`${DEALS}/${freeDeal}`)).status).toBe(204);
    // A deal's hold is on deals only, so an organization with none of its own goes.
    expect((await held.delete(`${ORGS}/${organization}`)).status).toBe(204);
    expect((await held.get(`${DEALS}/${heldDeal}`)).status).toBe(200);
  });

  it("test_a_missing_record_is_still_a_404_with_holds_given", async () => {
    const t = emptyApp();
    const held = withHolds(t, STAND_IN_HOLDS);
    expect((await held.delete(`${DEALS}/999`)).status).toBe(404);
    expect((await held.get(`${ORGS}/999/delete-impact`)).status).toBe(404);
  });

  for (const [items, said] of [
    [["2 quotes"], "2 quotes"],
    [["2 quotes", "1 invoice"], "2 quotes and 1 invoice"],
    [["2 quotes", "1 invoice", "3 bills"], "2 quotes, 1 invoice and 3 bills"],
  ] as const) {
    it(`test_what_holds_a_record_is_listed_as_a_sentence_says_it[${said}]`, () => {
      expect(listed([...items])).toBe(said);
    });
  }

  for (const [number, noun, said] of [
    [1, "invoice", "1 invoice"],
    [3, "invoice", "3 invoices"],
    [1, "activity", "1 activity"],
    [2, "activity", "2 activities"],
  ] as const) {
    it(`test_each_count_has_its_noun_in_the_plural_where_it_needs_one[${said}]`, () => {
      expect(plural(number, noun)).toBe(said);
    });
  }
});
