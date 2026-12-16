import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { emptyApp, fieldsOf, list, TODAY, type Body } from "../area-testing.js";
import { ACTIVITIES, activity, at, CONTACTS, deal, DEALS, linked, newDeal, ORGS } from "./testing.js";

const WEBSITES = JSON.parse(readFileSync(new URL("../../../shared/website-cases.json", import.meta.url), "utf8")) as {
  accepted: string[];
  refused: string[];
};
const fields = (reply: Parameters<typeof fieldsOf>[0]) => fieldsOf(reply) as Record<string, string>;

describe("required fields", () => {
  it("test_an_organization_needs_a_name", async () => {
    const t = emptyApp();
    expect(fields(await t.post(ORGS, {}))).toEqual({ name: "Enter a name" });
    expect(fields(await t.post(ORGS, { name: "   " }))).toEqual({ name: "Enter a name" });
  });

  it("test_a_contact_needs_a_name_and_an_organization", async () => {
    const t = emptyApp();
    expect(fields(await t.post(CONTACTS, {}))).toEqual({
      name: "Enter a name",
      organization_id: "Choose an organization",
    });
  });

  it("test_a_deal_needs_everything_the_spec_lists", async () => {
    const t = emptyApp();
    const missing = fields(await t.post(DEALS, {}));
    expect(missing.name).toBe("Enter a name");
    expect(missing.organization_id).toBe("Choose an organization");
    expect(missing.main_contact_id).toBe("Choose a main contact");
    expect(missing).toHaveProperty("value");
  });

  it("test_an_open_deal_needs_a_close_date", async () => {
    const t = emptyApp();
    const [organization, contact] = linked(t);
    const body = newDeal(organization, contact);
    delete body.close_date;
    expect(fields(await t.post(DEALS, body))).toEqual({ close_date: "Choose a close date" });
  });

  it("test_a_deal_added_at_won_defaults_to_today", async () => {
    const t = emptyApp();
    const [organization, contact] = linked(t);
    const body = newDeal(organization, contact, { stage: "won" });
    delete body.close_date;
    const reply = await t.post(DEALS, body);
    expect(reply.status).toBe(201);
    expect(reply.body.close_date).toBe(TODAY);
  });

  it("test_a_link_to_a_missing_record_is_refused", async () => {
    const t = emptyApp();
    const [organization, contact] = linked(t);
    expect(fields(await t.post(CONTACTS, { name: "Sam", organization_id: 999 }))).toHaveProperty("organization_id");
    expect(fields(await t.post(DEALS, newDeal(999, contact)))).toHaveProperty("organization_id");
    expect(fields(await t.post(DEALS, newDeal(organization, 999)))).toHaveProperty("main_contact_id");
  });

  it("test_a_new_contact_defaults_to_lead", async () => {
    const t = emptyApp();
    const reply = await t.post(CONTACTS, { name: "Sam", organization_id: linked(t)[0] });
    expect(reply.body.status).toBe("lead");
  });

  it("test_a_new_deal_gets_its_stages_usual_probability", async () => {
    const t = emptyApp();
    const reply = await t.post(DEALS, newDeal(...linked(t), { stage: "proposal" }));
    expect(reply.body.probability).toBe(40);
  });

  it("test_a_probability_given_on_a_new_deal_is_kept", async () => {
    const t = emptyApp();
    const reply = await t.post(DEALS, newDeal(...linked(t), { probability: 33 }));
    expect(reply.body.probability).toBe(33);
  });
});

describe("links", () => {
  it("test_a_set_link_cannot_be_cleared", async () => {
    const t = emptyApp();
    const [organization, contact] = linked(t);
    const made = (await t.post(DEALS, newDeal(organization, contact))).body.id;
    expect(fields(await t.patch(`${DEALS}/${made}`, { organization_id: null }))).toHaveProperty("organization_id");
    expect(fields(await t.patch(`${DEALS}/${made}`, { main_contact_id: null }))).toHaveProperty("main_contact_id");
    expect(fields(await t.patch(`${CONTACTS}/${contact}`, { organization_id: null }))).toHaveProperty(
      "organization_id",
    );
  });

  it("test_a_set_link_can_be_changed", async () => {
    const t = emptyApp();
    const [organization, contact] = linked(t);
    const made = (await t.post(DEALS, newDeal(organization, contact))).body.id;
    const other = t.make.organization("Lantern Hotels");
    const reply = await t.patch(`${DEALS}/${made}`, { organization_id: other });
    expect(reply.body.organization_name).toBe("Lantern Hotels");
  });

  it("test_a_blank_link_can_stay_blank_while_editing_something_else", async () => {
    const t = emptyApp();
    const contact = t.make.contact();
    const made = deal(t);

    let reply = await t.patch(`${CONTACTS}/${contact}`, { name: "Sam C", organization_id: null });
    expect(reply.status).toBe(200);
    expect(reply.body.organization_id).toBeNull();

    reply = await t.patch(`${DEALS}/${made}`, { name: "New name", organization_id: null, main_contact_id: null });
    expect(reply.status).toBe(200);
    expect(reply.body.name).toBe("New name");
  });
});

describe("field rules", () => {
  for (const email of ["sam", "sam@", "@example.com", "sam@example", "sam smith@example.com"]) {
    it(`test_a_bad_email_is_refused[${email}]`, async () => {
      const t = emptyApp();
      const reply = await t.post(CONTACTS, { name: "Sam", organization_id: linked(t)[0], email });
      expect(fields(reply)).toEqual({ email: "Enter a valid email address" });
    });
  }

  it("test_a_good_email_is_kept_and_a_blank_one_stored_as_nothing", async () => {
    const t = emptyApp();
    const body = { name: "Sam", organization_id: linked(t)[0] };
    expect((await t.post(CONTACTS, { ...body, email: "sam@example.com" })).body.email).toBe("sam@example.com");
    expect((await t.post(CONTACTS, { ...body, email: "  " })).body.email).toBeNull();
  });

  for (const [given, stored] of [
    ["example.com", "https://example.com"],
    ["www.example.com/about", "https://www.example.com/about"],
    ["http://example.com", "http://example.com"],
    ["https://example.com", "https://example.com"],
    ["example.com:8080", "https://example.com:8080"],
    ["HTTPS://example.com", "HTTPS://example.com"],
  ] as const) {
    it(`test_websites_gain_https_if_left_off[${given}-${stored}]`, async () => {
      const t = emptyApp();
      expect((await t.post(ORGS, { name: "Acme", website: given })).body.website).toBe(stored);
    });
  }

  for (const website of [
    "ftp://example.com",
    "mailto:sam@example.com",
    "javascript:alert(1)",
    "https://",
    "two words",
  ]) {
    it(`test_other_website_schemes_are_refused[${website}]`, async () => {
      const t = emptyApp();
      expect(fields(await t.post(ORGS, { name: "Acme", website }))).toHaveProperty("website");
    });
  }

  for (const website of WEBSITES.accepted) {
    it(`test_a_website_the_browser_accepts_is_accepted_here_too[${website}]`, async () => {
      const t = emptyApp();
      expect((await t.post(ORGS, { name: "Acme", website })).status).toBe(201);
    });
  }

  for (const website of WEBSITES.refused) {
    it(`test_a_website_the_browser_refuses_is_refused_here_too[${JSON.stringify(website)}]`, async () => {
      const t = emptyApp();
      expect(fields(await t.post(ORGS, { name: "Acme", website })).website).toBe(
        "Enter a website address, such as https://example.com",
      );
    });
  }

  it("test_a_blank_website_is_fine", async () => {
    const t = emptyApp();
    expect((await t.post(ORGS, { name: "Acme", website: "" })).body.website).toBeNull();
  });

  for (const value of [-1, 12.5, "lots", null]) {
    it(`test_a_bad_value_is_refused[${value}]`, async () => {
      const t = emptyApp();
      expect(fields(await t.post(DEALS, newDeal(...linked(t), { value })))).toHaveProperty("value");
    });
  }

  it("test_zero_is_an_allowed_value", async () => {
    const t = emptyApp();
    expect((await t.post(DEALS, newDeal(...linked(t), { value: 0 }))).status).toBe(201);
  });

  for (const probability of [-1, 101, 12.5, "high"]) {
    it(`test_a_bad_probability_is_refused[${probability}]`, async () => {
      const t = emptyApp();
      const reply = await t.post(DEALS, newDeal(...linked(t), { probability }));
      expect(fields(reply)).toEqual({ probability: "Enter a whole number from 0 to 100" });
    });
  }

  it("test_a_bad_status_is_refused", async () => {
    const t = emptyApp();
    const reply = await t.post(CONTACTS, { name: "Sam", organization_id: linked(t)[0], status: "vip" });
    expect(fields(reply)).toHaveProperty("status");
  });

  it("test_a_bad_stage_is_refused", async () => {
    const t = emptyApp();
    expect(fields(await t.post(DEALS, newDeal(...linked(t), { stage: "maybe" })))).toHaveProperty("stage");
  });
});

describe("close dates on closed deals", () => {
  it("test_a_future_close_date_is_refused_when_adding_a_won_deal", async () => {
    const t = emptyApp();
    const reply = await t.post(DEALS, newDeal(...linked(t), { stage: "won", close_date: "2026-11-01" }));
    expect(fields(reply)).toEqual({ close_date: "A won or lost deal can't have a close date in the future" });
  });

  for (const stage of ["won", "lost"]) {
    it(`test_a_future_close_date_is_refused_when_editing_a_closed_deal[${stage}]`, async () => {
      const t = emptyApp();
      const made = deal(t, "Annual support", { stage, close_date: TODAY });
      expect(fields(await t.patch(`${DEALS}/${made}`, { close_date: "2026-11-01" }))).toHaveProperty("close_date");
    });
  }

  it("test_a_closed_deals_close_date_can_be_moved_into_the_past", async () => {
    const t = emptyApp();
    const made = deal(t, "Annual support", { stage: "won", close_date: TODAY });
    expect((await t.patch(`${DEALS}/${made}`, { close_date: "2026-10-20" })).body.close_date).toBe("2026-10-20");
  });

  it("test_a_future_close_date_given_with_a_move_to_won_is_refused", async () => {
    const t = emptyApp();
    const made = deal(t);
    const reply = await t.patch(`${DEALS}/${made}`, { stage: "won", close_date: "2026-11-01" });
    expect(fields(reply)).toHaveProperty("close_date");
    expect((await t.get(`${DEALS}/${made}`)).body.stage).toBe("new");
  });

  it("test_winning_a_deal_due_in_the_future_replaces_the_date", async () => {
    const t = emptyApp();
    const made = deal(t, "Annual support", { close_date: "2027-10-31" });
    expect((await t.patch(`${DEALS}/${made}`, { stage: "won" })).body.close_date).toBe(TODAY);
  });

  it("test_an_open_deal_can_have_any_close_date", async () => {
    const t = emptyApp();
    const [organization, contact] = linked(t);
    expect((await t.post(DEALS, newDeal(organization, contact, { close_date: "2020-01-01" }))).status).toBe(201);
    expect((await t.post(DEALS, newDeal(organization, contact, { close_date: "2040-01-01" }))).status).toBe(201);
  });
});

describe("editing through the form's route", () => {
  it("test_the_form_saves_what_it_showed", async () => {
    const t = emptyApp();
    const made = deal(t, "Annual support", { stage: "new" });
    const reply = await t.patch(`${DEALS}/${made}`, { stage: "proposal", probability: 55, close_date: "2026-12-25" });
    expect([reply.body.stage, reply.body.probability, reply.body.close_date]).toEqual(["proposal", 55, "2026-12-25"]);
  });

  it("test_a_hand_set_probability_survives_other_edits", async () => {
    const t = emptyApp();
    const made = deal(t);
    await t.patch(`${DEALS}/${made}`, { probability: 33 });
    expect((await t.patch(`${DEALS}/${made}`, { name: "Renamed" })).body.probability).toBe(33);
  });

  it("test_a_stage_change_through_edit_follows_the_rules", async () => {
    const t = emptyApp();
    const contact = t.make.contact();
    const made = deal(t, "Annual support", { main_contact_id: contact });
    const body = (await t.patch(`${DEALS}/${made}`, { stage: "won" })).body;
    expect([body.probability, body.close_date]).toEqual([100, TODAY]);
    expect((await t.get(`${CONTACTS}/${contact}`)).body.status).toBe("customer");
  });

  it("test_winning_while_changing_the_main_contact_reaches_the_new_contact", async () => {
    const t = emptyApp();
    const first = t.make.contact("First");
    const second = t.make.contact("Second");
    const made = deal(t, "Annual support", { main_contact_id: first });
    await t.patch(`${DEALS}/${made}`, { stage: "won", main_contact_id: second });
    expect((await t.get(`${CONTACTS}/${first}`)).body.status).toBe("lead");
    expect((await t.get(`${CONTACTS}/${second}`)).body.status).toBe("customer");
  });

  it("test_a_contacts_status_can_be_edited_by_hand", async () => {
    const t = emptyApp();
    const contact = t.make.contact("Sam Carter", { status: "customer" });
    expect((await t.patch(`${CONTACTS}/${contact}`, { status: "lead" })).body.status).toBe("lead");
  });

  it("test_patch_only_touches_the_fields_sent", async () => {
    const t = emptyApp();
    const organization = t.make.organization("Harbor & Pine", { website: "https://example.com", industry: "Retail" });
    const body = (await t.patch(`${ORGS}/${organization}`, { industry: "Energy" })).body;
    expect(body.website).toBe("https://example.com");
    expect(body.industry).toBe("Energy");
  });
});

describe("names and errors", () => {
  it("test_two_records_can_share_a_name", async () => {
    const t = emptyApp();
    const [organization, contact] = linked(t);
    for (let time = 0; time < 2; time++) {
      expect((await t.post(ORGS, { name: "Same" })).status).toBe(201);
      expect((await t.post(CONTACTS, { name: "Same", organization_id: organization })).status).toBe(201);
      expect((await t.post(DEALS, newDeal(organization, contact, { name: "Same" }))).status).toBe(201);
    }
  });

  it("test_errors_are_422_with_a_message_per_field", async () => {
    const t = emptyApp();
    const reply = await t.post(ORGS, { name: "", website: "ftp://x.example" });
    expect(reply.status).toBe(422);
    expect(Object.keys(reply.body.fields as Body).sort()).toEqual(["name", "website"]);
  });

  const missing: [string, string][] = [
    ["get", `${ORGS}/999`],
    ["delete", `${ORGS}/999`],
    ["get", `${ORGS}/999/delete-impact`],
    ["get", `${ORGS}/999/timeline`],
    ["get", `${CONTACTS}/999`],
    ["delete", `${CONTACTS}/999`],
    ["get", `${CONTACTS}/999/delete-impact`],
    ["get", `${CONTACTS}/999/timeline`],
    ["get", `${DEALS}/999`],
    ["delete", `${DEALS}/999`],
    ["get", `${DEALS}/999/delete-impact`],
    ["get", `${DEALS}/999/timeline`],
    ["delete", `${ACTIVITIES}/999`],
  ];
  for (const [method, path] of missing) {
    it(`test_a_missing_record_is_404[${method}-${path}]`, async () => {
      const t = emptyApp();
      const reply = await (method === "get" ? t.get(path) : t.delete(path));
      expect(reply.status).toBe(404);
    });
  }

  for (const path of [`${ORGS}/999`, `${CONTACTS}/999`, `${DEALS}/999`, `${ACTIVITIES}/999`]) {
    it(`test_editing_a_missing_record_is_404[${path}]`, async () => {
      const t = emptyApp();
      expect((await t.patch(path, { name: "x" })).status).toBe(404);
    });
  }

  it("test_moving_a_missing_deal_is_404", async () => {
    const t = emptyApp();
    expect((await t.post(`${DEALS}/999/move`, { stage: "won" })).status).toBe(404);
  });
});

describe("activities", () => {
  it("test_an_activity_needs_exactly_one_of_contact_and_deal", async () => {
    const t = emptyApp();
    const [, contact] = linked(t);
    const made = deal(t);
    const body = { description: "Called" };
    expect(fields(await t.post(ACTIVITIES, body))).toHaveProperty("contact_id");
    expect(fields(await t.post(ACTIVITIES, { ...body, contact_id: contact, deal_id: made }))).toHaveProperty(
      "contact_id",
    );
    expect((await t.post(ACTIVITIES, { ...body, contact_id: contact })).status).toBe(201);
    expect((await t.post(ACTIVITIES, { ...body, deal_id: made })).status).toBe(201);
  });

  it("test_an_activity_on_a_missing_record_is_refused", async () => {
    const t = emptyApp();
    expect(fields(await t.post(ACTIVITIES, { description: "Hi", deal_id: 999 }))).toHaveProperty("deal_id");
  });

  it("test_an_activity_defaults_to_a_note_logged_now", async () => {
    const t = emptyApp();
    const body = (await t.post(ACTIVITIES, { description: "Called", deal_id: deal(t) })).body;
    expect(body.type).toBe("note");
    expect(body.occurred_at).toBe("2026-10-31T15:00:00Z");
    expect(body.follow_up_done).toBe(false);
  });

  it("test_an_activity_needs_a_description", async () => {
    const t = emptyApp();
    const reply = await t.post(ACTIVITIES, { description: "  ", deal_id: deal(t) });
    expect(fields(reply)).toEqual({ description: "Enter a description" });
  });

  it("test_an_activitys_time_with_a_zone_is_stored_in_utc", async () => {
    const t = emptyApp();
    const reply = await t.post(ACTIVITIES, {
      description: "Called",
      deal_id: deal(t),
      occurred_at: "2026-10-31T09:30:00-04:00",
    });
    expect(reply.body.occurred_at).toBe("2026-10-31T13:30:00Z");
  });

  it("test_an_activitys_contact_or_deal_cannot_be_changed", async () => {
    const t = emptyApp();
    const made = deal(t);
    const other = deal(t, "Other");
    const logged = activity(t, { deal_id: made });
    const body = (await t.patch(`${ACTIVITIES}/${logged}`, { deal_id: other, description: "Edited" })).body;
    expect(body.deal_id).toBe(made);
    expect(body.description).toBe("Edited");
  });

  it("test_a_follow_up_can_be_marked_done_and_undone", async () => {
    const t = emptyApp();
    const logged = activity(t, { deal_id: deal(t), follow_up_date: TODAY });
    expect((await t.patch(`${ACTIVITIES}/${logged}`, { follow_up_done: true })).body.follow_up_done).toBe(true);
    expect((await t.patch(`${ACTIVITIES}/${logged}`, { follow_up_done: false })).body.follow_up_done).toBe(false);
  });

  it("test_a_follow_up_date_can_be_removed", async () => {
    const t = emptyApp();
    const logged = activity(t, { deal_id: deal(t), follow_up_date: TODAY });
    expect((await t.patch(`${ACTIVITIES}/${logged}`, { follow_up_date: null })).body.follow_up_date).toBeNull();
  });
});

describe("list replies", () => {
  it("test_organization_list_counts", async () => {
    const t = emptyApp();
    const organization = t.make.organization();
    t.make.organization("Nothing Here");
    const contact = t.make.contact("Sam Carter", { organization_id: organization });
    t.make.contact("Second", { organization_id: organization });
    deal(t, "Annual support", { organization_id: organization, main_contact_id: contact, value: 1000, stage: "new" });
    deal(t, "Two", { organization_id: organization, value: 2000, stage: "proposal" });
    deal(t, "Three", { organization_id: organization, value: 5000, stage: "won", close_date: TODAY });
    deal(t, "Four", { organization_id: organization, value: 7000, stage: "lost", close_date: TODAY });

    const rows = Object.fromEntries(list(await t.get(ORGS)).map((row) => [row.name, row]));

    const row = rows["Harbor & Pine"]!;
    expect(row.contact_count).toBe(2);
    expect(row.open_deal_count).toBe(2);
    expect(row.open_value).toBe(3000);
    expect(rows["Nothing Here"]!.contact_count).toBe(0);
    expect(rows["Nothing Here"]!.open_value).toBe(0);
    expect(rows["Nothing Here"]!.last_activity).toBeNull();
  });

  it("test_last_activity_is_the_newest_timeline_entry", async () => {
    const t = emptyApp();
    const organization = t.make.organization();
    const contact = t.make.contact("Sam Carter", { organization_id: organization });
    const made = deal(t, "Annual support", { organization_id: organization, main_contact_id: contact });
    activity(t, { contact_id: contact, occurred_at: at("2026-10-01 09:00:00") });
    activity(t, { deal_id: made, occurred_at: at("2026-10-05 09:00:00") });

    expect(list(await t.get(CONTACTS))[0]!.last_activity).toBe("2026-10-05T09:00:00Z");
    expect(list(await t.get(ORGS))[0]!.last_activity).toBe("2026-10-05T09:00:00Z");

    await t.post(`${DEALS}/${made}/move`, { stage: "qualified" });

    expect(list(await t.get(CONTACTS))[0]!.last_activity).toBe("2026-10-31T15:00:00Z");
    expect(list(await t.get(ORGS))[0]!.last_activity).toBe("2026-10-31T15:00:00Z");
  });

  it("test_a_contact_list_row_names_its_organization", async () => {
    const t = emptyApp();
    const organization = t.make.organization();
    t.make.contact("Sam Carter", { organization_id: organization });
    t.make.contact("Blank Link");
    const rows = Object.fromEntries(list(await t.get(CONTACTS)).map((row) => [row.name, row]));
    expect(rows["Sam Carter"]!.organization_name).toBe("Harbor & Pine");
    expect(rows["Blank Link"]!.organization_name).toBeNull();
  });

  it("test_a_deal_list_row_has_names_and_expected_revenue", async () => {
    const t = emptyApp();
    const organization = t.make.organization();
    const contact = t.make.contact("Sam Carter", { organization_id: organization });
    deal(t, "Annual support", { organization_id: organization, main_contact_id: contact, value: 1010, probability: 5 });
    const row = list(await t.get(DEALS))[0]!;
    expect(row.organization_name).toBe("Harbor & Pine");
    expect(row.main_contact_name).toBe("Sam Carter");
    expect(row.expected_revenue).toBe(51);
  });

  it("test_record_replies_include_what_they_link_to", async () => {
    const t = emptyApp();
    const organization = t.make.organization();
    const contact = t.make.contact("Sam Carter", { organization_id: organization });
    deal(t, "Annual support", { organization_id: organization, main_contact_id: contact });

    const names = (items: unknown) => (items as Body[]).map((item) => item.name);
    const found = (await t.get(`${ORGS}/${organization}`)).body;
    expect(names(found.contacts)).toEqual(["Sam Carter"]);
    expect(names(found.deals)).toEqual(["Annual support"]);
    expect(names((await t.get(`${CONTACTS}/${contact}`)).body.deals)).toEqual(["Annual support"]);
  });

  it("test_meta_lists_stages_statuses_and_types", async () => {
    const t = emptyApp();
    const body = (await t.get("/api/meta")).body;
    const stages = body.stages as Body[];
    expect(stages.map((stage) => stage.key)).toEqual(["new", "qualified", "proposal", "negotiation", "won", "lost"]);
    expect(stages.map((stage) => stage.probability)).toEqual([5, 20, 40, 70, 100, 0]);
    expect(body.statuses).toEqual(["lead", "qualified", "customer"]);
    expect(body.activity_types).toEqual(["note", "call", "email"]);
  });
});

describe("input the database or the calendar can't hold", () => {
  const links: [string, string][] = [
    [CONTACTS, "organization_id"],
    [DEALS, "organization_id"],
    [DEALS, "main_contact_id"],
    [ACTIVITIES, "contact_id"],
    [ACTIVITIES, "deal_id"],
  ];
  for (const [path, field] of links) {
    for (const value of [2 ** 63, -(2 ** 63) - 1, 1e30]) {
      it(`test_a_link_too_big_for_the_database_is_refused[${path}-${field}-${value}]`, async () => {
        const t = emptyApp();
        const reply = await t.post(path, { name: "x", description: "x", [field]: value });
        expect(fields(reply)).toHaveProperty(field);
      });
    }
  }

  for (const [path, field] of [
    [CONTACTS, "organization_id"],
    [DEALS, "organization_id"],
    [DEALS, "main_contact_id"],
  ] as const) {
    it(`test_an_edit_with_a_link_too_big_for_the_database_is_refused[${path}-${field}]`, async () => {
      const t = emptyApp();
      const record = path === CONTACTS ? t.make.contact() : deal(t);
      expect(fields(await t.patch(`${path}/${record}`, { [field]: 2 ** 63 }))).toHaveProperty(field);
    });
  }

  it("test_a_move_before_an_impossible_deal_is_refused", async () => {
    const t = emptyApp();
    const made = deal(t);
    const reply = await t.post(`${DEALS}/${made}/move`, { stage: "new", before_deal_id: 2 ** 63 });
    expect(fields(reply)).toHaveProperty("before_deal_id");
  });

  for (const stamp of ["0001-01-01T00:00:00+14:00", "9999-12-31T23:59:59-14:00"]) {
    it(`test_an_activity_time_past_the_calendars_end_is_refused[${stamp}]`, async () => {
      const t = emptyApp();
      const made = deal(t);
      const reply = await t.post(ACTIVITIES, { description: "Called", deal_id: made, occurred_at: stamp });
      expect(fields(reply)).toEqual({ occurred_at: "Choose when it happened" });

      const logged = (await t.post(ACTIVITIES, { description: "Called", deal_id: made })).body.id;
      expect(fields(await t.patch(`${ACTIVITIES}/${logged}`, { occurred_at: stamp }))).toHaveProperty("occurred_at");
    });
  }

  for (const closeDate of ["0001-01-01", "9999-12-31"]) {
    it(`test_a_deal_on_the_calendars_last_days_doesnt_upset_the_dashboard[${closeDate}]`, async () => {
      const t = emptyApp();
      const [organization, contact] = linked(t);
      expect((await t.post(DEALS, newDeal(organization, contact, { close_date: closeDate }))).status).toBe(201);
      expect((await t.get("/api/dashboard")).status).toBe(200);
      expect((await t.get(DEALS)).status).toBe(200);
    });
  }

  it("test_the_largest_value_is_allowed_and_one_more_is_not", async () => {
    const t = emptyApp();
    const [organization, contact] = linked(t);
    const limit = 1_000_000_000_000;
    const made = await t.post(DEALS, newDeal(organization, contact, { value: limit, probability: 99 }));
    expect(made.body.expected_revenue).toBe(990_000_000_000);
    expect(fields(await t.post(DEALS, newDeal(organization, contact, { value: limit + 1 })))).toHaveProperty("value");
    expect((await t.get("/api/dashboard")).body.open_pipeline).toBe(limit);
  });

  const texts: [string, string][] = [
    ["no encoding", "\ud800"],
    ["NUL", "\u0000"],
    ["NUL inside", "Acme\u0000 Ltd"],
  ];
  const textFields: [string, string][] = [
    [ORGS, "name"],
    [ORGS, "website"],
    [ORGS, "industry"],
    [ORGS, "notes"],
    [CONTACTS, "name"],
    [CONTACTS, "email"],
    [CONTACTS, "phone"],
    [CONTACTS, "job_title"],
    [DEALS, "name"],
    [ACTIVITIES, "description"],
  ];
  for (const [path, field] of textFields) {
    for (const [label, text] of texts) {
      it(`test_text_the_database_cant_store_is_refused[${label}-${path}-${field}]`, async () => {
        const t = emptyApp();
        const [organization, contact] = linked(t);
        const good: Record<string, Body> = {
          [ORGS]: { name: "Acme" },
          [CONTACTS]: { name: "Sam", organization_id: organization },
          [DEALS]: newDeal(organization, contact),
          [ACTIVITIES]: { description: "Called", deal_id: deal(t) },
        };
        expect(fields(await t.post(path, { ...good[path], [field]: text }))).toHaveProperty(field);
      });
    }
  }

  for (const [path, field] of [
    [ORGS, "notes"],
    [CONTACTS, "job_title"],
    [DEALS, "name"],
    [ACTIVITIES, "description"],
  ] as const) {
    it(`test_an_edit_with_a_nul_is_refused_and_changes_nothing[${path}-${field}]`, async () => {
      const t = emptyApp();
      const [organization, contact] = linked(t);
      const record = {
        [ORGS]: organization,
        [CONTACTS]: contact,
        [DEALS]: deal(t),
        [ACTIVITIES]: activity(t, { deal_id: deal(t, "Another") }),
      }[path];
      const before = path === ACTIVITIES ? null : (await t.get(`${path}/${record}`)).body;
      const reply = await t.patch(`${path}/${record}`, { [field]: "Before\u0000after" });
      expect(fields(reply)).toEqual({ [field]: "Use plain text here" });
      if (before !== null) expect((await t.get(`${path}/${record}`)).body).toEqual(before);
    });
  }

  it("test_ordinary_accents_and_emoji_are_kept", async () => {
    const t = emptyApp();
    const name = "Café 東京 \u{1f600}";
    expect((await t.post(ORGS, { name })).body.name).toBe(name);
  });

  for (const [path, field] of [
    [ORGS, "name"],
    [CONTACTS, "name"],
    [CONTACTS, "status"],
    [DEALS, "name"],
    [DEALS, "stage"],
    [DEALS, "value"],
    [DEALS, "probability"],
    [DEALS, "close_date"],
  ] as const) {
    it(`test_a_required_field_cant_be_blanked_by_an_edit[${path}-${field}]`, async () => {
      const t = emptyApp();
      const [organization, contact] = linked(t);
      const record = { [ORGS]: organization, [CONTACTS]: contact }[path as string] ?? deal(t);
      expect(fields(await t.patch(`${path}/${record}`, { [field]: null }))).toHaveProperty(field);
    });
  }

  for (const field of ["type", "description", "occurred_at", "follow_up_done"]) {
    it(`test_a_required_activity_field_cant_be_blanked_by_an_edit[${field}]`, async () => {
      const t = emptyApp();
      const logged = (await t.post(ACTIVITIES, { description: "Called", deal_id: deal(t) })).body.id;
      expect(fields(await t.patch(`${ACTIVITIES}/${logged}`, { [field]: null }))).toHaveProperty(field);
    });
  }

  it("test_a_deleted_records_id_is_never_used_again", async () => {
    const t = emptyApp();
    const organization = t.make.organization();
    const contact = (await t.post(CONTACTS, { name: "Sam Carter", organization_id: organization })).body.id;
    const records: [string, Body][] = [
      [ORGS, { name: "Acme" }],
      [CONTACTS, { name: "Alex Reed", organization_id: organization }],
      [DEALS, newDeal(organization, contact as number)],
      [ACTIVITIES, { contact_id: contact, description: "Called them" }],
    ];
    for (const [route, body] of records) {
      const first = (await t.post(route, body)).body.id as number;
      expect((await t.delete(`${route}/${first}`)).status).toBe(204);
      expect((await t.post(route, body)).body.id as number, route).toBeGreaterThan(first);
    }
  });
});
