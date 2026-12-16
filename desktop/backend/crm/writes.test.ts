import { beforeEach, describe, expect, it } from "vitest";

import { type App, createApp } from "../app.js";
import { openDatabase } from "../database.js";
import { fillSample } from "../sample.js";

const clock = { today: () => "2026-10-31", now: () => new Date("2026-10-31T15:00:00Z") };
type Body = Record<string, unknown>;

let app: App;
const send = (method: string, url: string, body?: unknown) => app.request(method, url, body);
const fields = (reply: { body: unknown }) => (reply.body as { fields: Record<string, string> }).fields;

beforeEach(() => {
  const database = openDatabase(":memory:");
  fillSample(database, clock);
  app = createApp(database, clock);
});

describe("organizations", () => {
  it("adds one, trimming the name and giving the website its scheme", async () => {
    const reply = await send("POST", "/api/organizations", {
      name: "  Acme  ",
      website: "acme.example",
      industry: " ",
    });
    expect(reply.status).toBe(201);
    expect(reply.body).toMatchObject({
      name: "Acme",
      website: "https://acme.example",
      industry: null,
      contacts: [],
      deals: [],
    });
  });

  it("asks for a name and a real website beside their fields", async () => {
    const reply = await send("POST", "/api/organizations", { name: " ", website: "ftp://x.example" });
    expect(reply.status).toBe(422);
    expect(fields(reply)).toEqual({
      name: "Enter a name",
      website: "Enter a website address, such as https://example.com",
    });
  });

  it("leaves who and when alone when an edit changes nothing", async () => {
    const before = (await send("GET", "/api/organizations/2")).body as Body;
    const reply = await send("PATCH", "/api/organizations/2", { name: before.name });
    expect((reply.body as Body).updated_at).toBe(before.updated_at);
  });

  it("clears a field sent as null and keeps a field not sent", async () => {
    const reply = await send("PATCH", "/api/organizations/1", { industry: null });
    expect(reply.body).toMatchObject({ industry: null, name: "Harbor & Pine" });
  });

  it("deletes one, taking its contacts' link away but keeping the contacts", async () => {
    // Organization 1 has invoices, which hold it, so this uses one with none.
    const before = (await send("GET", "/api/organizations/2")).body as { contacts: { id: number }[] };
    expect((await send("DELETE", "/api/organizations/2")).status).toBe(204);
    expect((await send("GET", "/api/organizations/2")).status).toBe(404);
    const contact = before.contacts[0]!.id;
    expect(((await send("GET", `/api/contacts/${contact}`)).body as Body).organization_id).toBeNull();
  });
});

describe("contacts", () => {
  it("needs an organization that exists", async () => {
    const reply = await send("POST", "/api/contacts", { name: "Pat", organization_id: 9999 });
    expect(fields(reply)).toEqual({ organization_id: "Choose an organization" });
  });

  it("is a lead until told otherwise, and refuses an unknown status", async () => {
    const added = await send("POST", "/api/contacts", { name: "Pat", organization_id: 1, email: "pat@acme.example" });
    expect(added.body).toMatchObject({ status: "lead", organization_name: "Harbor & Pine" });
    expect(fields(await send("PATCH", "/api/contacts/1", { status: "friend" }))).toEqual({ status: "Choose a status" });
  });

  it("can't be left without an organization", async () => {
    expect(fields(await send("PATCH", "/api/contacts/1", { organization_id: null }))).toEqual({
      organization_id: "Choose an organization",
    });
  });
});

describe("deals", () => {
  const newDeal = { name: "Big one", organization_id: 1, main_contact_id: 1, value: 1010 };

  it("goes in at the top of New with the usual probability and its close date", async () => {
    const reply = await send("POST", "/api/deals", { ...newDeal, close_date: "2026-12-01" });
    expect(reply.body).toMatchObject({
      stage: "new",
      probability: 5,
      expected_revenue: 51,
      position: expect.any(Number),
    });
  });

  it("needs a close date while open, and none in the future once won", async () => {
    expect(fields(await send("POST", "/api/deals", newDeal))).toEqual({ close_date: "Choose a close date" });
    const won = await send("POST", "/api/deals", { ...newDeal, stage: "won", close_date: "2026-11-01" });
    expect(fields(won)).toEqual({ close_date: "A won or lost deal can't have a close date in the future" });
  });

  it("takes whole dollars only", async () => {
    expect(fields(await send("POST", "/api/deals", { ...newDeal, close_date: "2026-12-01", value: 10.5 }))).toEqual({
      value: "Enter a whole number of dollars, zero or more",
    });
  });

  it("makes the main contact a customer when the deal is won, and says so", async () => {
    const lead = (await send("POST", "/api/contacts", { name: "Lead Larry", organization_id: 1 })).body as {
      id: number;
    };
    const deal = (await send("POST", "/api/deals", { ...newDeal, main_contact_id: lead.id, close_date: "2026-12-01" }))
      .body as { id: number };
    const moved = await send("POST", `/api/deals/${deal.id}/move`, { stage: "won" });
    expect(moved.body).toMatchObject({
      deal: { stage: "won", probability: 100 },
      changes: { close_date: "2026-10-31", new_customer: "Lead Larry" },
    });
    expect(((await send("GET", `/api/contacts/${lead.id}`)).body as Body).status).toBe("customer");
  });

  it("moves a card above another in its column and renumbers it", async () => {
    const column = ((await send("GET", "/api/deals")).body as { id: number; stage: string }[]).filter(
      (deal) => deal.stage === "new",
    );
    const last = column.at(-1)!.id;
    await send("POST", `/api/deals/${last}/move`, { stage: "new", before_deal_id: column[0]!.id });
    const after = ((await send("GET", "/api/deals")).body as { id: number; stage: string }[]).filter(
      (deal) => deal.stage === "new",
    );
    expect(after[0]!.id).toBe(last);
  });

  it("is held by what holds it, in the words of its dialog", async () => {
    const database = openDatabase(":memory:");
    fillSample(database, clock);
    database.exec("CREATE TABLE IF NOT EXISTS holders (deal_id INTEGER)");
    database.exec("INSERT INTO holders VALUES (1), (1)");
    const held = createApp(database, clock, [{ held: "deals", table: "holders", column: "deal_id", noun: "quote" }]);
    const reply = await held.request("DELETE", "/api/deals/1");
    expect(reply).toEqual({ status: 409, body: { detail: "This deal has 2 quotes, so it can't be deleted." } });
  });
});

describe("activities", () => {
  it("is about a contact or a deal, not both and not neither", async () => {
    const neither = await send("POST", "/api/activities", { description: "Hi" });
    expect(fields(neither)).toEqual({ contact_id: "Choose a contact or a deal, not both" });
    const missing = await send("POST", "/api/activities", { description: "Hi", deal_id: 99999 });
    expect(fields(missing)).toEqual({ deal_id: "That record no longer exists" });
  });

  it("happens now unless told when, and reads a time with a zone as UTC", async () => {
    const now = await send("POST", "/api/activities", { description: " Called ", contact_id: 1 });
    expect(now.body).toMatchObject({
      description: "Called",
      type: "note",
      occurred_at: "2026-10-31T15:00:00Z",
      follow_up_done: false,
    });
    const then = await send("POST", "/api/activities", {
      description: "Met",
      deal_id: 1,
      occurred_at: "2026-10-30T10:00:00+02:00",
    });
    expect((then.body as Body).occurred_at).toBe("2026-10-30T08:00:00Z");
  });

  it("ticks a follow-up off and deletes", async () => {
    const added = (
      await send("POST", "/api/activities", { description: "Call", contact_id: 1, follow_up_date: "2026-11-05" })
    ).body as { id: number };
    const ticked = await send("PATCH", `/api/activities/${added.id}`, { follow_up_done: true });
    expect(ticked.body).toMatchObject({ follow_up_done: true, follow_up_date: "2026-11-05" });
    expect((await send("DELETE", `/api/activities/${added.id}`)).status).toBe(204);
    expect((await send("DELETE", `/api/activities/${added.id}`)).status).toBe(404);
  });
});

describe("requests", () => {
  it("refuses a body that isn't a record", async () => {
    expect(fields(await send("POST", "/api/organizations", []))).toEqual({ body: "Check this field" });
  });

  it("refuses an id that isn't a whole number from 1", async () => {
    expect((await send("GET", "/api/deals/0")).status).toBe(422);
    expect((await send("GET", "/api/deals/abc")).status).toBe(422);
  });
});
