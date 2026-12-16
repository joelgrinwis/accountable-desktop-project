import { describe, expect, it } from "vitest";

import { USER } from "../app.js";
import { emptyApp, NOW, NOW_TEXT, type Body, type TestApp } from "../area-testing.js";
import { person, stored } from "../common.js";
import { ACTIVITIES, CONTACTS, DEALS, deal, get, ORGS } from "./testing.js";

// Who added each record and who last changed it, through every kind of change (U10, U11, U12, R6).
// There is one user now, so each test checks that the one user is named, where it once told two teammates apart.

const LATER_TEXT = "2026-10-31T17:00:00Z";
const ME = { id: USER.id, name: USER.name };

/** The next requests come two hours after the first ones. */
const later = (t: TestApp) => (t.clock.at = new Date("2026-10-31T17:00:00Z"));

async function records(t: TestApp) {
  const organization = (await t.post(ORGS, { name: "Harbor & Pine" })).body.id as number;
  const contact = (await t.post(CONTACTS, { name: "Sam Carter", organization_id: organization })).body.id as number;
  const made = (
    await t.post(DEALS, {
      name: "Annual support",
      organization_id: organization,
      main_contact_id: contact,
      value: 1000,
      close_date: "2026-12-01",
    })
  ).body.id as number;
  const logged = (await t.post(ACTIVITIES, { description: "Called", deal_id: made, follow_up_date: "2026-11-02" })).body
    .id as number;
  return { organization, contact, deal: made, activity: logged };
}

const authorship = (reply: Body) => [reply.created_by, reply.created_at, reply.updated_by, reply.updated_at];
const PATHS = { organization: ORGS, contact: CONTACTS, deal: DEALS } as const;
const TABLES = { [ORGS]: "organizations", [CONTACTS]: "contacts", [DEALS]: "deals", [ACTIVITIES]: "activities" };

describe("adding", () => {
  it("test_an_add_records_who_added_it_at_one_moment", async () => {
    const t = emptyApp();
    const made = await records(t);
    for (const [key, path] of Object.entries(PATHS)) {
      const reply = (await t.get(`${path}/${made[key as keyof typeof PATHS]}`)).body;
      expect(authorship(reply), path).toEqual([ME, NOW_TEXT, ME, NOW_TEXT]);
    }
    const logged = get(t, "activities", made.activity);
    expect([logged.created_by, logged.updated_by]).toEqual([USER.id, USER.id]);
    expect(logged.created_at).toBe(logged.updated_at);
    expect(logged.created_at).toBe(stored(NOW));
  });

  it("test_the_reply_to_an_add_says_who_added_it", async () => {
    const t = emptyApp();
    const reply = (await t.post(ORGS, { name: "Acme" })).body;
    expect(authorship(reply)).toEqual([ME, NOW_TEXT, ME, NOW_TEXT]);
  });
});

describe("each kind of change", () => {
  for (const [path, key, change] of [
    [ORGS, "organization", { industry: "Retail" }],
    [CONTACTS, "contact", { job_title: "Owner" }],
    [DEALS, "deal", { value: 2000 }],
  ] as const) {
    it(`test_an_edit_records_who_made_it_and_when[${path}-${key}]`, async () => {
      const t = emptyApp();
      const made = await records(t);
      later(t);
      const reply = (await t.patch(`${path}/${made[key]}`, change)).body;
      expect(authorship(reply)).toEqual([ME, NOW_TEXT, ME, LATER_TEXT]);
      expect(authorship((await t.get(`${path}/${made[key]}`)).body)).toEqual(authorship(reply));
    });
  }

  it("test_editing_an_activity_records_who_made_it", async () => {
    const t = emptyApp();
    const made = await records(t);
    later(t);
    await t.patch(`${ACTIVITIES}/${made.activity}`, { description: "Called again" });
    const logged = get(t, "activities", made.activity);
    expect([logged.created_by, logged.updated_by, logged.updated_at]).toEqual([
      USER.id,
      USER.id,
      stored(new Date("2026-10-31T17:00:00Z")),
    ]);
  });

  for (const [path, key, same] of [
    [ORGS, "organization", { name: "Harbor & Pine", website: null, industry: null, notes: null }],
    [CONTACTS, "contact", { name: "Sam Carter", status: "lead", email: null }],
    [DEALS, "deal", { name: "Annual support", stage: "new", value: 1000, close_date: "2026-12-01" }],
    [
      ACTIVITIES,
      "activity",
      { description: "Called", occurred_at: NOW_TEXT, follow_up_date: "2026-11-02", follow_up_done: false },
    ],
  ] as const) {
    it(`test_a_save_that_alters_nothing_isnt_a_change[${path}-${key}]`, async () => {
      const t = emptyApp();
      const made = await records(t);
      const table = TABLES[path];
      const before = get(t, table, made[key]);
      later(t);
      expect((await t.patch(`${path}/${made[key]}`, same)).status).toBe(200);
      expect(get(t, table, made[key])).toEqual(before);
    });
  }

  it("test_a_stage_change_in_the_form_records_who_made_it", async () => {
    const t = emptyApp();
    const made = await records(t);
    later(t);
    const reply = (await t.patch(`${DEALS}/${made.deal}`, { stage: "proposal" })).body;
    expect(authorship(reply).slice(2)).toEqual([ME, LATER_TEXT]);
    const entry = ((await t.get(`${DEALS}/${made.deal}/timeline`)).body.entries as Body[])[0]!;
    expect([entry.kind, entry.created_by]).toEqual(["stage_change", ME]);
  });

  it("test_a_move_on_the_board_records_who_made_it", async () => {
    const t = emptyApp();
    const made = await records(t);
    later(t);
    const moved = await t.post(`${DEALS}/${made.deal}/move`, { stage: "qualified", before_deal_id: null });
    expect(moved.status).toBe(200);
    expect(authorship((await t.get(`${DEALS}/${made.deal}`)).body).slice(2)).toEqual([ME, LATER_TEXT]);
    const entry = ((await t.get(`${DEALS}/${made.deal}/timeline`)).body.entries as Body[])[0]!;
    expect(entry.created_by).toEqual(ME);
  });

  it("test_a_move_within_a_column_records_who_made_it", async () => {
    const t = emptyApp();
    let top = deal(t, "Top");
    let bottom = deal(t, "Bottom");
    if ((get(t, "deals", top).position as number) > (get(t, "deals", bottom).position as number))
      [top, bottom] = [bottom, top];
    later(t);
    await t.post(`${DEALS}/${bottom}/move`, { stage: "new", before_deal_id: top });
    expect([get(t, "deals", bottom).updated_by, get(t, "deals", bottom).updated_at]).toEqual([
      USER.id,
      stored(new Date("2026-10-31T17:00:00Z")),
    ]);
  });

  it("test_renumbered_cards_keep_who_last_changed_them_and_when", async () => {
    const t = emptyApp();
    const column = [0, 1, 2].map((number) => deal(t, `Card ${number}`, { stage: "proposal" }));
    const before = Object.fromEntries(column.map((id) => [id, get(t, "deals", id)]));
    const moved = deal(t, "Moved");

    later(t);
    await t.post(`${DEALS}/${moved}/move`, { stage: "proposal", before_deal_id: column[1] });
    await t.post(`${DEALS}/${column[0]}/move`, { stage: "proposal", before_deal_id: null });

    for (const id of column.slice(1)) {
      const after = get(t, "deals", id);
      expect(after.position).not.toBe(before[id]!.position);
      expect([after.updated_by, after.updated_at]).toEqual([before[id]!.updated_by, before[id]!.updated_at]);
    }
  });

  it("test_dropping_a_card_where_it_already_is_isnt_a_change", async () => {
    const t = emptyApp();
    const made = deal(t);
    const before = get(t, "deals", made);
    later(t);
    await t.post(`${DEALS}/${made}/move`, { stage: "new", before_deal_id: made });
    expect(get(t, "deals", made)).toEqual(before);
  });

  it("test_ticking_and_unticking_a_follow_up_records_who_did_it", async () => {
    const t = emptyApp();
    const made = await records(t);
    later(t);
    await t.patch(`${ACTIVITIES}/${made.activity}`, { follow_up_done: true });
    expect(get(t, "activities", made.activity).updated_by).toBe(USER.id);

    await t.patch(`${ACTIVITIES}/${made.activity}`, { follow_up_done: false });
    expect(get(t, "activities", made.activity).updated_by).toBe(USER.id);

    const entry = ((await t.get(`${DEALS}/${made.deal}/timeline`)).body.entries as Body[])[0]!;
    expect(entry.created_by).toEqual(ME);
  });

  for (const how of ["move", "form"]) {
    it(`test_a_won_deals_contact_is_changed_by_whoever_won_it[${how}]`, async () => {
      const t = emptyApp();
      const made = await records(t);
      later(t);
      if (how === "move") await t.post(`${DEALS}/${made.deal}/move`, { stage: "won", before_deal_id: null });
      else await t.patch(`${DEALS}/${made.deal}`, { stage: "won" });
      const contact = (await t.get(`${CONTACTS}/${made.contact}`)).body;
      expect(contact.status).toBe("customer");
      expect(authorship(contact)).toEqual([ME, NOW_TEXT, ME, LATER_TEXT]);
    });
  }

  it("test_a_deal_added_at_won_makes_its_contact_a_customer_by_whoever_added_it", async () => {
    const t = emptyApp();
    const made = await records(t);
    const body = {
      name: "Won at once",
      organization_id: made.organization,
      main_contact_id: made.contact,
      stage: "won",
      value: 500,
    };
    later(t);
    await t.post(DEALS, body);
    const contact = (await t.get(`${CONTACTS}/${made.contact}`)).body;
    expect(authorship(contact).slice(2)).toEqual([ME, LATER_TEXT]);
  });

  it("test_blanked_links_keep_who_last_changed_them_and_when", async () => {
    const t = emptyApp();
    const made = await records(t);
    const contactBefore = get(t, "contacts", made.contact);
    const dealBefore = get(t, "deals", made.deal);

    later(t);
    await t.delete(`${ORGS}/${made.organization}`);
    const contact = get(t, "contacts", made.contact);
    expect(contact.organization_id).toBeNull();
    expect([contact.updated_by, contact.updated_at]).toEqual([contactBefore.updated_by, contactBefore.updated_at]);

    await t.delete(`${CONTACTS}/${made.contact}`);
    const blanked = get(t, "deals", made.deal);
    expect([blanked.organization_id, blanked.main_contact_id]).toEqual([null, null]);
    expect([blanked.updated_by, blanked.updated_at]).toEqual([dealBefore.updated_by, dealBefore.updated_at]);
  });
});

describe("the person comes from the app, never the request", () => {
  const STRANGER = "00000000-0000-4000-8000-000000000099";
  const NAMING_SOMEONE = {
    created_by: STRANGER,
    updated_by: STRANGER,
    created_at: "2020-01-01T00:00:00Z",
    updated_at: "2020-01-01T00:00:00Z",
  };

  it("test_a_body_naming_someone_changes_nothing_on_an_add", async () => {
    const t = emptyApp();
    const made = await records(t);
    const organization = (await t.post(ORGS, { name: "Acme", ...NAMING_SOMEONE })).body;
    expect(authorship(organization)).toEqual([ME, NOW_TEXT, ME, NOW_TEXT]);

    const logged = await t.post(ACTIVITIES, { description: "Hi", contact_id: made.contact, ...NAMING_SOMEONE });
    const row = get(t, "activities", logged.body.id as number);
    expect([row.created_by, row.updated_by, row.created_at]).toEqual([USER.id, USER.id, stored(NOW)]);
  });

  for (const [path, key] of [
    [ORGS, "organization"],
    [CONTACTS, "contact"],
    [DEALS, "deal"],
  ] as const) {
    it(`test_a_body_naming_someone_changes_nothing_on_an_edit[${path}-${key}]`, async () => {
      const t = emptyApp();
      const made = await records(t);
      later(t);
      const before = (await t.get(`${path}/${made[key]}`)).body;
      const reply = await t.patch(`${path}/${made[key]}`, NAMING_SOMEONE);
      expect(reply.status).toBe(200);
      expect(authorship(reply.body)).toEqual(authorship(before));
    });
  }

  it("test_a_body_naming_someone_on_a_move_changes_nothing", async () => {
    const t = emptyApp();
    const made = await records(t);
    later(t);
    await t.post(`${DEALS}/${made.deal}/move`, { stage: "qualified", before_deal_id: null, ...NAMING_SOMEONE });
    expect(get(t, "deals", made.deal).updated_by).toBe(USER.id);
  });
});

describe("names in replies", () => {
  it("test_someone_with_no_display_name_is_named_by_their_email", async () => {
    const t = emptyApp();
    const made = await records(t);
    const robin = "00000000-0000-4000-8000-0000000000a1";
    t.database
      .prepare("INSERT INTO users (id, name, email, created_at, updated_at) VALUES (?, NULL, ?, ?, ?)")
      .run(robin, "robin@accountable.example", stored(NOW), stored(NOW));
    t.database.prepare("UPDATE organizations SET updated_by = ? WHERE id = ?").run(robin, made.organization);
    const reply = (await t.get(`${ORGS}/${made.organization}`)).body;
    expect(reply.updated_by).toEqual({ id: robin, name: "robin@accountable.example" });
    expect(person(robin, null, "robin@accountable.example")).toEqual(reply.updated_by);
  });

  it("test_a_name_changed_later_shows_on_records_already_saved", async () => {
    const t = emptyApp();
    const made = await records(t);
    t.database.prepare("UPDATE users SET name = ? WHERE id = ?").run("Joel G. Grinwis", USER.id);
    expect(((await t.get(`${ORGS}/${made.organization}`)).body.created_by as Body).name).toBe("Joel G. Grinwis");
  });

  it("test_a_record_from_before_sign_in_has_nobody_recorded", async () => {
    const t = emptyApp();
    const nobody = { created_by: null, updated_by: null };
    const organization = t.make.organization("Harbor & Pine", nobody);
    const contact = t.make.contact("Sam Carter", { organization_id: organization, ...nobody });
    const old = t.make.deal("Old deal", { ...nobody, value: 1, close_date: "2026-10-31" });
    for (const [path, record] of [
      [ORGS, organization],
      [CONTACTS, contact],
      [DEALS, old],
    ] as const) {
      const reply = (await t.get(`${path}/${record}`)).body;
      expect([reply.created_by, reply.updated_by], path).toEqual([null, null]);
      expect(reply.created_at, path).toBe(reply.updated_at);
    }
  });

  it("test_a_record_from_before_sign_in_shows_who_changed_it_since", async () => {
    const t = emptyApp();
    const organization = t.make.organization("Harbor & Pine", { created_by: null, updated_by: null });
    const reply = (await t.patch(`${ORGS}/${organization}`, { industry: "Retail" })).body;
    expect([reply.created_by, reply.updated_by]).toEqual([null, ME]);
  });
});
