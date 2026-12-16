import { describe, expect, it } from "vitest";

import { USER } from "../app.js";
import { emptyApp, NOW, type Body, type TestApp } from "../area-testing.js";
import { stored } from "../common.js";
import { activity, at, ACTIVITIES, CONTACTS, DEALS, deal, ORGS } from "./testing.js";

const entries = async (t: TestApp, path: string): Promise<Body[]> =>
  (await t.get(`${path}/timeline`)).body.entries as Body[];
const descriptions = async (t: TestApp, path: string): Promise<unknown[]> =>
  (await entries(t, path)).map((entry) => entry.description);
const daysAgo = (days: number) => stored(new Date(NOW.getTime() - days * 86_400_000));
const move = (t: TestApp, id: number, stage: string) => t.post(`${DEALS}/${id}/move`, { stage });

describe("timelines", () => {
  it("test_deal_timeline_shows_its_activities_and_stage_changes", async () => {
    const t = emptyApp();
    const made = deal(t);
    deal(t, "Other");
    activity(t, { deal_id: made, description: "First note", occurred_at: daysAgo(2) });
    await move(t, made, "qualified");

    expect(await descriptions(t, `${DEALS}/${made}`)).toEqual(["Moved from New to Qualified", "First note"]);
  });

  it("test_contact_timeline_adds_the_deals_where_they_are_the_main_contact", async () => {
    const t = emptyApp();
    const contact = t.make.contact();
    const theirs = deal(t, "Annual support", { main_contact_id: contact });
    const someoneElses = deal(t, "Not theirs");
    activity(t, { contact_id: contact, description: "On the contact", occurred_at: daysAgo(3) });
    activity(t, { deal_id: theirs, description: "On their deal", occurred_at: daysAgo(2) });
    activity(t, { deal_id: someoneElses, description: "Not on theirs", occurred_at: daysAgo(1) });
    await move(t, theirs, "proposal");

    expect(await descriptions(t, `${CONTACTS}/${contact}`)).toEqual([
      "Moved from New to Proposal",
      "On their deal",
      "On the contact",
    ]);
  });

  it("test_organization_timeline_shows_everything_once", async () => {
    const t = emptyApp();
    const organization = t.make.organization();
    const contact = t.make.contact("Sam Carter", { organization_id: organization });
    const made = deal(t, "Annual support", { organization_id: organization, main_contact_id: contact });
    activity(t, { contact_id: contact, description: "On the contact" });
    activity(t, { deal_id: made, description: "On the deal, reached two ways" });
    await move(t, made, "qualified");

    const found = await descriptions(t, `${ORGS}/${organization}`);
    expect([...found].sort()).toEqual([
      "Moved from New to Qualified",
      "On the contact",
      "On the deal, reached two ways",
    ]);
  });

  it("test_organization_timeline_includes_a_contacts_deal_at_another_organization", async () => {
    const t = emptyApp();
    const organization = t.make.organization();
    const contact = t.make.contact("Sam Carter", { organization_id: organization });
    const made = deal(t, "Annual support", { main_contact_id: contact });
    activity(t, { deal_id: made, description: "Their deal elsewhere" });

    expect(await descriptions(t, `${ORGS}/${organization}`)).toEqual(["Their deal elsewhere"]);
  });

  it("test_timelines_are_newest_first", async () => {
    const t = emptyApp();
    const made = deal(t);
    for (const days of [3, 1, 2])
      activity(t, { deal_id: made, description: `${days} days ago`, occurred_at: daysAgo(days) });
    expect(await descriptions(t, `${DEALS}/${made}`)).toEqual(["1 days ago", "2 days ago", "3 days ago"]);
  });

  it("test_paging_stays_stable_when_entries_share_a_time", async () => {
    const t = emptyApp();
    const made = deal(t);
    const logged = Array.from({ length: 25 }, () => activity(t, { deal_id: made, occurred_at: stored(NOW) }));

    const seen: number[] = [];
    for (let offset = 0; offset < 25; offset += 10) {
      const reply = (await t.get(`${DEALS}/${made}/timeline?limit=10&offset=${offset}`)).body;
      expect(reply.total).toBe(25);
      seen.push(...(reply.entries as Body[]).map((entry) => entry.id as number));
    }

    expect([...seen].sort((a, b) => a - b)).toEqual([...logged].sort((a, b) => a - b));
  });

  it("test_timelines_default_to_fifty_entries", async () => {
    const t = emptyApp();
    const made = deal(t);
    for (let n = 0; n < 55; n++) activity(t, { deal_id: made });
    const reply = (await t.get(`${DEALS}/${made}/timeline`)).body;
    expect(reply.entries as Body[]).toHaveLength(50);
    expect(reply.total).toBe(55);
  });

  it("test_changing_a_deals_main_contact_moves_its_entries", async () => {
    const t = emptyApp();
    const first = t.make.contact("First");
    const second = t.make.contact("Second");
    const made = deal(t, "Annual support", { main_contact_id: first });
    activity(t, { deal_id: made, description: "On the deal" });

    expect(await descriptions(t, `${CONTACTS}/${first}`)).toEqual(["On the deal"]);

    await t.patch(`${DEALS}/${made}`, { main_contact_id: second });

    expect(await descriptions(t, `${CONTACTS}/${first}`)).toEqual([]);
    expect(await descriptions(t, `${CONTACTS}/${second}`)).toEqual(["On the deal"]);
  });

  it("test_stage_change_entries_say_what_they_are_and_have_no_activity_route", async () => {
    const t = emptyApp();
    const made = deal(t);
    await move(t, made, "qualified");
    const entry = (await entries(t, `${DEALS}/${made}`))[0]!;

    expect(entry.kind).toBe("stage_change");
    expect(entry.type).toBeNull();
    expect(entry.about).toEqual({ kind: "deal", id: made, name: "Annual support" });
    expect((await t.patch(`${ACTIVITIES}/${entry.id}`, { description: "Hacked" })).status).toBe(404);
    expect((await t.delete(`${ACTIVITIES}/${entry.id}`)).status).toBe(404);
  });

  it("test_the_stage_change_wording_is_the_specs", async () => {
    const t = emptyApp();
    const made = deal(t, "Annual support", { stage: "proposal" });
    await move(t, made, "negotiation");
    expect(await descriptions(t, `${DEALS}/${made}`)).toEqual(["Moved from Proposal to Negotiation"]);
  });

  it("test_a_stage_change_shows_on_all_three_timelines", async () => {
    const t = emptyApp();
    const organization = t.make.organization();
    const contact = t.make.contact("Sam Carter", { organization_id: organization });
    const made = deal(t, "Annual support", { organization_id: organization, main_contact_id: contact });
    await move(t, made, "qualified");
    const wording = ["Moved from New to Qualified"];
    expect(await descriptions(t, `${DEALS}/${made}`)).toEqual(wording);
    expect(await descriptions(t, `${CONTACTS}/${contact}`)).toEqual(wording);
    expect(await descriptions(t, `${ORGS}/${organization}`)).toEqual(wording);
  });

  it("test_done_follow_ups_stay_on_the_timeline", async () => {
    const t = emptyApp();
    const made = deal(t);
    const logged = activity(t, { deal_id: made, follow_up_date: "2026-11-02" });
    await t.patch(`${ACTIVITIES}/${logged}`, { follow_up_done: true });

    const entry = (await entries(t, `${DEALS}/${made}`))[0]!;
    expect(entry.follow_up_date).toBe("2026-11-02");
    expect(entry.follow_up_done).toBe(true);
  });

  it("test_each_entry_links_to_what_it_belongs_to", async () => {
    const t = emptyApp();
    const contact = t.make.contact();
    const made = deal(t, "Annual support", { main_contact_id: contact });
    activity(t, { contact_id: contact, description: "On contact", occurred_at: daysAgo(1) });
    activity(t, { deal_id: made, description: "On deal" });

    const found = Object.fromEntries(
      (await entries(t, `${CONTACTS}/${contact}`)).map((entry) => [entry.description, entry.about]),
    );
    expect(found["On contact"]).toEqual({ kind: "contact", id: contact, name: "Sam Carter" });
    expect(found["On deal"]).toEqual({ kind: "deal", id: made, name: "Annual support" });
  });

  it("test_an_entry_on_a_deal_keeps_the_deals_name_when_its_contact_is_a_main_contact_elsewhere", async () => {
    const t = emptyApp();
    const contact = t.make.contact();
    deal(t, "A different deal", { main_contact_id: contact });
    const made = deal(t, "The right deal", { main_contact_id: contact });
    activity(t, { deal_id: made });

    expect(((await entries(t, `${DEALS}/${made}`))[0]!.about as Body).name).toBe("The right deal");
  });

  it("test_all_times_carry_a_z", async () => {
    const t = emptyApp();
    const made = deal(t);
    activity(t, { deal_id: made, occurred_at: at("2026-10-01 09:30:00") });
    await move(t, made, "qualified");

    for (const entry of await entries(t, `${DEALS}/${made}`)) {
      expect(String(entry.at).endsWith("Z")).toBe(true);
      expect(Number.isNaN(new Date(String(entry.at)).getTime())).toBe(false);
    }
  });

  for (const kind of ["deals", "contacts", "organizations"]) {
    it(`test_a_timeline_can_be_read_to_the_end_however_long_it_is[${kind}]`, async () => {
      // Longer than the most one reply can hold, with every entry at the same moment.
      const t = emptyApp();
      const organization = t.make.organization();
      const contact = t.make.contact("Sam Carter", { organization_id: organization });
      const made = deal(t, "Annual support", { organization_id: organization, main_contact_id: contact });
      for (let number = 0; number < 620; number++)
        activity(t, { deal_id: made, description: `Entry ${number}`, occurred_at: stored(NOW) });

      const record = { deals: made, contacts: contact, organizations: organization }[kind];
      const seen: number[] = [];
      let reply: Body;
      for (;;) {
        reply = (await t.get(`/api/${kind}/${record}/timeline?limit=50&offset=${seen.length}`)).body;
        if ((reply.entries as Body[]).length === 0) break;
        seen.push(...(reply.entries as Body[]).map((entry) => entry.id as number));
      }
      expect(reply.total).toBe(620);
      expect(seen).toHaveLength(620);
      expect(new Set(seen).size).toBe(620);
    });
  }

  it("test_every_entry_on_all_three_timelines_says_who_added_it", async () => {
    const t = emptyApp();
    const organization = t.make.organization();
    const contact = t.make.contact("Sam Carter", { organization_id: organization });
    const made = deal(t, "Annual support", { organization_id: organization, main_contact_id: contact });
    await t.post(ACTIVITIES, { description: "On the contact", contact_id: contact });
    await t.post(ACTIVITIES, { description: "On the deal", deal_id: made });
    await move(t, made, "qualified");
    const me = { id: USER.id, name: USER.name };

    for (const path of [`${DEALS}/${made}`, `${CONTACTS}/${contact}`, `${ORGS}/${organization}`]) {
      const found = await entries(t, path);
      expect(new Set(found.map((entry) => entry.kind)), path).toEqual(new Set(["activity", "stage_change"]));
      expect(
        found.every((entry) => JSON.stringify(entry.created_by) === JSON.stringify(me)),
        path,
      ).toBe(true);
    }
  });

  it("test_an_entry_with_nobody_recorded_says_so", async () => {
    const t = emptyApp();
    const made = deal(t);
    activity(t, { deal_id: made });
    expect((await entries(t, `${DEALS}/${made}`))[0]!.created_by).toBeNull();
  });
});
