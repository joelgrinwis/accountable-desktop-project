import { describe, expect, it } from "vitest";

import { MAX_CENTS } from "../common.js";
import { USER } from "../app.js";
import { count, emptyApp, fieldsOf, list, PLAINSONG, row, TODAY, type Body, type TestApp } from "../area-testing.js";

const ME = { id: USER.id, name: USER.name };
const PLAINSONG_ON_A_QUOTE = {
  name: "Plainsong Systems",
  address: "48 Orchard Row, Suite 210\nBrooklyn, NY 11201",
  email: "accounts@plainsong.example",
  phone: "(718) 555-0142",
};
const HARBOR_AND_PINE = {
  organization: "Harbor & Pine",
  contact: "Sam Carter",
  email: "sam.carter@harborpine.example",
};

type World = {
  organization: number;
  contact: number;
  deal: number;
  license: number;
  training: number;
  seat: number;
  archived: number;
};

async function world(t: TestApp): Promise<World> {
  expect((await t.patch("/api/settings", PLAINSONG)).status).toBe(200);
  const organization = t.make.organization("Harbor & Pine");
  const contact = t.make.contact("Sam Carter", {
    email: "sam.carter@harborpine.example",
    organization_id: organization,
    status: "qualified",
  });
  const deal = t.make.deal("Renewal and upgrade", {
    stage: "proposal",
    organization_id: organization,
    main_contact_id: contact,
    value: 24000,
  });
  return {
    organization,
    contact,
    deal,
    license: t.make.product("Standard license", { unit_price_cents: 48000, description: "One named user" }),
    training: t.make.product("Training day", { unit_price_cents: 125000, description: "Up to 12 people" }),
    seat: t.make.product("Extra user seat", { unit_price_cents: 4950 }),
    archived: t.make.product("Label printer", { unit_price_cents: 28995, active: 0 }),
  };
}

const newLine = (product: number, quantity: unknown = 1, unitPriceCents: unknown = 4950, more: Body = {}): Body => ({
  product_id: product,
  quantity,
  unit_price_cents: unitPriceCents,
  ...more,
});

const kept = (line: Body, changes: Body = {}): Body => ({
  id: line.id,
  description: line.description,
  quantity: line.quantity,
  unit_price_cents: line.unit_price_cents,
  ...changes,
});

async function add(t: TestApp, deal: number, lines: Body[] = [], more: Body = {}): Promise<Body> {
  const reply = await t.post("/api/quotes", { deal_id: deal, lines, ...more });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body;
}

const act = (t: TestApp, quote: Body, action: string) => t.post(`/api/quotes/${quote.id}/${action}`, {});

async function done(t: TestApp, quote: Body, action: string): Promise<Body> {
  const reply = await act(t, quote, action);
  expect([200, 201], JSON.stringify(reply.body)).toContain(reply.status);
  return reply.body;
}

const refusal = (reply: { status: number; body: Body }) => [reply.status, reply.body.detail];
const aSentQuote = async (t: TestApp, w: World) =>
  done(t, await add(t, w.deal, [newLine(w.license, 2, 48000)]), "send");
const quoteOf = async (t: TestApp, quote: Body) => (await t.get(`/api/quotes/${quote.id}`)).body;
const dealRow = (t: TestApp, id: number) => row(t, "SELECT * FROM deals WHERE id = ?", id);
const linesOf = (quote: Body) => quote.lines as Body[];

describe("adding", () => {
  it("test_a_new_draft_takes_the_next_number_todays_date_and_30_days", async () => {
    const t = emptyApp();
    const w = await world(t);
    const first = await add(t, w.deal, [newLine(w.license, 12, 48000)]);
    const second = await add(t, w.deal);
    expect([first.number, second.number]).toEqual(["QT-0001", "QT-0002"]);
    expect(first.status).toBe("draft");
    expect([first.quote_date, first.valid_until]).toEqual(["2026-10-31", "2026-11-30"]);
    expect(first.deal).toEqual({ id: w.deal, name: "Renewal and upgrade", stage: "proposal" });
    expect([first.sent_on, first.decided_on]).toEqual([null, null]);
  });

  it("test_the_number_takes_the_prefix_as_it_is_now", async () => {
    const t = emptyApp();
    const w = await world(t);
    await add(t, w.deal);
    await t.patch("/api/settings", { quote_prefix: "Q-" });
    expect((await add(t, w.deal)).number).toBe("Q-0002");
  });

  it("test_a_valid_until_date_sent_is_kept", async () => {
    const t = emptyApp();
    const w = await world(t);
    expect((await add(t, w.deal, [], { valid_until: "2026-12-18" })).valid_until).toBe("2026-12-18");
    expect((await add(t, w.deal, [], { valid_until: "2026-10-31" })).valid_until).toBe("2026-10-31");
  });

  it("test_a_valid_until_date_before_the_quotes_date_is_refused_beside_it", async () => {
    const t = emptyApp();
    const w = await world(t);
    const reply = await t.post("/api/quotes", { deal_id: w.deal, valid_until: "2026-10-30" });
    expect(fieldsOf(reply)).toEqual({ valid_until: "Choose a date on or after the quote's date" });
  });

  it("test_an_add_that_fails_gives_its_number_back", async () => {
    const t = emptyApp();
    const w = await world(t);
    const refused = await t.post("/api/quotes", { deal_id: w.deal, lines: [newLine(w.archived)] });
    expect(refused.status).toBe(422);
    expect((await add(t, w.deal)).number).toBe("QT-0001");
  });

  for (const stage of ["new", "qualified", "proposal", "negotiation"]) {
    it(`test_any_open_deal_can_take_a_quote (${stage})`, async () => {
      const t = emptyApp();
      await world(t);
      const deal = t.make.deal("Open", { stage });
      expect(((await add(t, deal)).deal as Body).stage).toBe(stage);
    });
  }

  for (const stage of ["won", "lost"]) {
    it(`test_a_closed_deal_cant_take_a_quote (${stage})`, async () => {
      const t = emptyApp();
      await world(t);
      const deal = t.make.deal("Closed", { stage });
      expect(refusal(await t.post("/api/quotes", { deal_id: deal }))).toEqual([
        409,
        "This deal is closed, so it can't take a new quote.",
      ]);
    });
  }

  it("test_a_deal_that_isnt_there_is_refused_beside_the_picker", async () => {
    const t = emptyApp();
    await world(t);
    expect(fieldsOf(await t.post("/api/quotes", { deal_id: 999 }))).toEqual({ deal_id: "Choose an open deal" });
  });

  it("test_a_new_draft_starts_with_the_settings_and_the_deals_details", async () => {
    const t = emptyApp();
    const w = await world(t);
    expect((await t.get(`/api/quotes/new/${w.deal}`)).body).toEqual({
      deal: { id: w.deal, name: "Renewal and upgrade", stage: "proposal" },
      company: PLAINSONG_ON_A_QUOTE,
      prepared_for: HARBOR_AND_PINE,
      tax_label: "Sales tax",
      tax_rate: "8.875",
    });
    expect((await t.get("/api/quotes/new/999")).status).toBe(404);
  });

  it("test_asking_what_a_new_draft_starts_with_saves_nothing_and_takes_no_number", async () => {
    const t = emptyApp();
    const w = await world(t);
    await t.get(`/api/quotes/new/${w.deal}`);
    expect((await t.get("/api/quotes")).body).toEqual([]);
    expect((await add(t, w.deal)).number).toBe("QT-0001");
  });
});

describe("lines", () => {
  it("test_lines_take_the_products_name_and_their_amounts_are_worked_out", async () => {
    const t = emptyApp();
    const w = await world(t);
    const quote = await add(t, w.deal, [
      newLine(w.license, 12, 48000, { description: "Annual license, per seat", name: "Made up" }),
      newLine(w.training, 2, 125000),
    ]);
    expect(linesOf(quote).map((line) => [line.name, line.description, line.amount_cents])).toEqual([
      ["Standard license", "Annual license, per seat", 576000],
      ["Training day", null, 250000],
    ]);
    expect(linesOf(quote).map((line) => line.product_id)).toEqual([w.license, w.training]);
  });

  it("test_an_archived_product_cant_be_added", async () => {
    const t = emptyApp();
    const w = await world(t);
    const reply = await t.post("/api/quotes", { deal_id: w.deal, lines: [newLine(w.seat), newLine(w.archived)] });
    expect(fieldsOf(reply)).toEqual({ "lines.1.product_id": "This product is archived. Choose another." });
  });

  it("test_a_new_line_needs_a_product_that_exists", async () => {
    const t = emptyApp();
    const w = await world(t);
    const reply = await t.post("/api/quotes", {
      deal_id: w.deal,
      lines: [newLine(999), { quantity: 1, unit_price_cents: 1 }],
    });
    expect(fieldsOf(reply)).toEqual({
      "lines.0.product_id": "Choose a product",
      "lines.1.product_id": "Choose a product",
    });
  });

  it("test_a_kept_line_keeps_its_product_and_name_whatever_happens_to_the_product", async () => {
    const t = emptyApp();
    const w = await world(t);
    const quote = await add(t, w.deal, [newLine(w.license, 1, 48000)]);
    t.database.prepare("UPDATE products SET name = 'Renamed', active = 0 WHERE id = ?").run(w.license);
    const [line] = linesOf(quote) as [Body];
    const sent = { ...kept(line, { quantity: 3 }), product_id: w.training, name: "Made up" };
    const saved = (await t.patch(`/api/quotes/${quote.id}`, { lines: [sent] })).body;
    expect(linesOf(saved).map((each) => [each.id, each.product_id, each.name, each.quantity])).toEqual([
      [line.id, w.license, "Standard license", 3],
    ]);
  });

  it("test_lines_are_saved_whole_in_the_order_sent", async () => {
    const t = emptyApp();
    const w = await world(t);
    const quote = await add(t, w.deal, [newLine(w.license), newLine(w.training), newLine(w.seat)]);
    const [first, second, third] = linesOf(quote) as [Body, Body, Body];
    const saved = (
      await t.patch(`/api/quotes/${quote.id}`, {
        lines: [kept(third), kept(first, { description: "Edited" }), newLine(w.seat)],
      })
    ).body;
    expect(
      linesOf(saved)
        .slice(0, 2)
        .map((line) => [line.id, line.description]),
    ).toEqual([
      [third.id, null],
      [first.id, "Edited"],
    ]);
    expect([first.id, second.id, third.id]).not.toContain(linesOf(saved)[2]!.id);
    expect(count(t, "quote_lines")).toBe(3);
  });

  it("test_another_quotes_line_cant_be_sent", async () => {
    const t = emptyApp();
    const w = await world(t);
    const other = await add(t, w.deal, [newLine(w.license)]);
    const quote = await add(t, w.deal, [newLine(w.seat)]);
    const reply = await t.patch(`/api/quotes/${quote.id}`, { lines: [kept(linesOf(other)[0]!)] });
    expect(fieldsOf(reply)).toEqual({ "lines.0.id": "This line isn't on the quote" });
    expect((await quoteOf(t, other)).lines).toEqual(other.lines);
  });

  it("test_one_line_cant_be_sent_twice", async () => {
    const t = emptyApp();
    const w = await world(t);
    const quote = await add(t, w.deal, [newLine(w.license)]);
    const [line] = linesOf(quote) as [Body];
    const reply = await t.patch(`/api/quotes/${quote.id}`, { lines: [kept(line), kept(line)] });
    expect(fieldsOf(reply)).toEqual({ "lines.1.id": "This line isn't on the quote" });
  });

  for (const quantity of [1, 1_000_000]) {
    it(`test_a_quantity_at_either_limit_is_saved (${quantity})`, async () => {
      const t = emptyApp();
      const w = await world(t);
      expect(linesOf(await add(t, w.deal, [newLine(w.seat, quantity, 1)]))[0]!.quantity).toBe(quantity);
    });
  }

  for (const quantity of [0, -1, 1_000_001, 1.5, "2", true, null]) {
    it(`test_a_quantity_past_the_limits_or_not_whole_is_refused (${JSON.stringify(quantity)})`, async () => {
      const t = emptyApp();
      const w = await world(t);
      const reply = await t.post("/api/quotes", { deal_id: w.deal, lines: [newLine(w.seat, quantity, 1)] });
      expect(fieldsOf(reply)).toEqual({ "lines.0.quantity": "Enter a whole number from 1 to 1,000,000" });
    });
  }

  for (const cents of [0, MAX_CENTS]) {
    it(`test_a_price_at_either_limit_is_saved (${cents})`, async () => {
      const t = emptyApp();
      const w = await world(t);
      expect(linesOf(await add(t, w.deal, [newLine(w.seat, 1, cents)]))[0]!.unit_price_cents).toBe(cents);
    });
  }

  for (const cents of [-1, MAX_CENTS + 1, 49.5, "4950", true, null]) {
    it(`test_a_price_past_the_limits_or_not_whole_cents_is_refused (${JSON.stringify(cents)})`, async () => {
      const t = emptyApp();
      const w = await world(t);
      const reply = await t.post("/api/quotes", { deal_id: w.deal, lines: [newLine(w.seat, 1, cents)] });
      expect(fieldsOf(reply)).toEqual({
        "lines.0.unit_price_cents": "Enter a price in dollars and cents, such as 49.50",
      });
    });
  }

  it("test_a_hundred_lines_are_saved_and_a_hundred_and_one_refused", async () => {
    const t = emptyApp();
    const w = await world(t);
    expect(linesOf(await add(t, w.deal, Array(100).fill(newLine(w.seat)))).length).toBe(100);
    const reply = await t.post("/api/quotes", { deal_id: w.deal, lines: Array(101).fill(newLine(w.seat)) });
    expect(fieldsOf(reply)).toEqual({ lines: "Keep the quote to 100 lines or fewer" });
  });

  it("test_a_subtotal_past_a_trillion_dollars_is_refused", async () => {
    const t = emptyApp();
    const w = await world(t);
    expect((await add(t, w.deal, [newLine(w.seat, 1, MAX_CENTS)])).subtotal_cents).toBe(MAX_CENTS);
    const reply = await t.post("/api/quotes", { deal_id: w.deal, lines: Array(2).fill(newLine(w.seat, 1, MAX_CENTS)) });
    expect(fieldsOf(reply)).toEqual({ lines: "Keep the subtotal to $1 trillion or less" });
    expect(list(await t.get("/api/quotes"))[0]!.number).toBe("QT-0001");
  });

  it("test_a_nul_character_in_a_description_is_refused", async () => {
    const t = emptyApp();
    const w = await world(t);
    const reply = await t.post("/api/quotes", {
      deal_id: w.deal,
      lines: [newLine(w.seat, 1, 4950, { description: "Rush\u0000order" })],
    });
    expect(fieldsOf(reply)).toEqual({ "lines.0.description": "Use plain text here" });
  });

  it("test_a_bad_field_on_the_third_line_is_named_by_its_place", async () => {
    const t = emptyApp();
    const w = await world(t);
    const lines = [newLine(w.seat), newLine(w.seat), newLine(w.seat, "lots")];
    expect(fieldsOf(await t.post("/api/quotes", { deal_id: w.deal, lines }))).toEqual({
      "lines.2.quantity": "Enter a whole number from 1 to 1,000,000",
    });
  });

  it("test_a_bad_valid_until_date_is_named_on_its_own", async () => {
    const t = emptyApp();
    const w = await world(t);
    expect(fieldsOf(await t.post("/api/quotes", { deal_id: w.deal, valid_until: "soon" }))).toEqual({
      valid_until: "Choose a valid-until date",
    });
  });
});

describe("amounts and tax", () => {
  it("test_the_quote_adds_up_with_tax_once_on_the_subtotal", async () => {
    const t = emptyApp();
    const w = await world(t);
    const quote = await add(t, w.deal, [
      newLine(w.license, 12, 48000),
      newLine(w.training, 2, 125000),
      newLine(w.seat, 3, 4950),
    ]);
    expect([quote.subtotal_cents, quote.tax_cents, quote.total_cents]).toEqual([840850, 74625, 915475]);
    expect([quote.tax_label, quote.tax_rate]).toEqual(["Sales tax", "8.875"]);
  });

  it("test_made_up_amounts_in_the_request_are_ignored", async () => {
    const t = emptyApp();
    const w = await world(t);
    const line = newLine(w.license, 2, 48000, { amount_cents: 1, name: "Free" });
    const quote = (
      await t.post("/api/quotes", { deal_id: w.deal, lines: [line], subtotal_cents: 1, tax_cents: 1, total_cents: 2 })
    ).body;
    expect([linesOf(quote)[0]!.amount_cents, quote.subtotal_cents, quote.total_cents]).toEqual([96000, 96000, 104520]);
  });

  it("test_a_drafts_tax_and_company_follow_the_settings", async () => {
    const t = emptyApp();
    const w = await world(t);
    const quote = await add(t, w.deal, [newLine(w.license, 1, 100000)]);
    await t.patch("/api/settings", { company_name: "Plainsong Ltd", tax_label: "", tax_rate: "5", phone: "" });
    const again = await quoteOf(t, quote);
    expect(again.company).toEqual({ ...PLAINSONG_ON_A_QUOTE, name: "Plainsong Ltd", phone: null });
    expect([again.tax_label, again.tax_rate, again.tax_cents]).toEqual([null, "5", 5000]);
  });

  it("test_a_drafts_prepared_for_follows_its_deal", async () => {
    const t = emptyApp();
    const w = await world(t);
    const quote = await add(t, w.deal);
    const other = t.make.contact("Elena Petrova", { email: null });
    t.database.prepare("UPDATE organizations SET name = 'Harbor and Pine' WHERE id = ?").run(w.organization);
    t.database.prepare("UPDATE deals SET main_contact_id = ? WHERE id = ?").run(other, w.deal);
    expect((await quoteOf(t, quote)).prepared_for).toEqual({
      organization: "Harbor and Pine",
      contact: "Elena Petrova",
      email: null,
    });
  });

  for (const action of ["send", "decline"]) {
    it(`test_once_sent_or_declined_nothing_changes_its_details (${action})`, async () => {
      const t = emptyApp();
      const w = await world(t);
      const quote = await done(t, await add(t, w.deal, [newLine(w.license, 1, 100000)]), action);
      await t.patch("/api/settings", { company_name: "Plainsong Ltd", address: "", tax_rate: "5" });
      t.database.prepare("UPDATE organizations SET name = 'Harbor and Pine' WHERE id = ?").run(w.organization);
      t.database.prepare("UPDATE contacts SET name = 'Samuel Carter' WHERE id = ?").run(w.contact);
      t.database
        .prepare("UPDATE deals SET main_contact_id = ? WHERE id = ?")
        .run(t.make.contact("Someone else"), w.deal);
      const again = await quoteOf(t, quote);
      expect(again.company).toEqual(PLAINSONG_ON_A_QUOTE);
      expect(again.prepared_for).toEqual(HARBOR_AND_PINE);
      expect([again.tax_label, again.tax_rate, again.tax_cents, again.total_cents]).toEqual([
        "Sales tax",
        "8.875",
        8875,
        108875,
      ]);
      expect(list(await t.get("/api/quotes"))[0]!.tax_cents).toBe(8875);
    });
  }

  it("test_the_list_shows_each_quotes_tax_as_its_page_does", async () => {
    const t = emptyApp();
    const w = await world(t);
    const draft = await add(t, w.deal, [newLine(w.license, 1, 100000)]);
    const sent = await aSentQuote(t, w);
    await t.patch("/api/settings", { tax_rate: "5" });
    const rows = new Map(list(await t.get("/api/quotes")).map((each) => [each.id, each]));
    expect([rows.get(draft.id)!.tax_cents, rows.get(draft.id)!.total_cents]).toEqual([5000, 105000]);
    expect(rows.get(sent.id)!.tax_cents).toBe((await quoteOf(t, sent)).tax_cents);
    expect(rows.get(sent.id)!.tax_cents).toBe(8520);
  });
});

describe("statuses", () => {
  it("test_sending_fixes_the_details_and_records_the_day", async () => {
    const t = emptyApp();
    const w = await world(t);
    const sent = await aSentQuote(t, w);
    expect([sent.status, sent.sent_on, sent.decided_on]).toEqual(["sent", "2026-10-31", null]);
    const saved = row(t, "SELECT * FROM quotes WHERE id = ?", sent.id as number);
    expect([saved.company_name, saved.tax_label, saved.tax_rate, saved.prepared_for_contact]).toEqual([
      "Plainsong Systems",
      "Sales tax",
      8875,
      "Sam Carter",
    ]);
  });

  for (const start of ["draft", "sent"]) {
    it(`test_a_draft_or_a_sent_quote_can_be_declined (${start})`, async () => {
      const t = emptyApp();
      const w = await world(t);
      let quote = await add(t, w.deal, [newLine(w.license)]);
      if (start === "sent") quote = await done(t, quote, "send");
      const declined = await done(t, quote, "decline");
      expect([declined.status, declined.decided_on]).toEqual(["declined", "2026-10-31"]);
    });
  }

  it("test_only_a_draft_can_be_changed", async () => {
    const t = emptyApp();
    const w = await world(t);
    const sent = await aSentQuote(t, w);
    const words = "QT-0001 has been sent, so it can't be changed. Copy it to make a new draft.";
    for (const body of [{ valid_until: "2026-12-31" }, { lines: [] }, {}]) {
      expect(refusal(await t.patch(`/api/quotes/${sent.id}`, body))).toEqual([409, words]);
    }
    expect((await quoteOf(t, sent)).lines).toEqual(sent.lines);
  });

  const forward: [string, string, string][] = [
    ["sent", "send", "QT-0001 has been sent, so it can't be changed. Copy it to make a new draft."],
    ["accepted", "send", "QT-0001 has been accepted, so it can't be changed. Copy it to make a new draft."],
    ["accepted", "accept", "QT-0001 has been accepted, so it can't be changed. Copy it to make a new draft."],
    ["accepted", "decline", "QT-0001 has been accepted, so it can't be changed. Copy it to make a new draft."],
    ["declined", "send", "QT-0001 has been declined, so it can't be changed. Copy it to make a new draft."],
    ["declined", "accept", "QT-0001 has been declined, so it can't be changed. Copy it to make a new draft."],
    ["declined", "decline", "QT-0001 has been declined, so it can't be changed. Copy it to make a new draft."],
    ["draft", "accept", "QT-0001 is a draft. Mark it as sent before accepting it."],
  ];
  for (const [ends, action, words] of forward) {
    it(`test_statuses_only_move_forward (${ends} then ${action})`, async () => {
      const t = emptyApp();
      const w = await world(t);
      let quote = await add(t, w.deal, [newLine(w.license)]);
      const steps: Record<string, string[]> = {
        draft: [],
        sent: ["send"],
        accepted: ["send", "accept"],
        declined: ["decline"],
      };
      for (const step of steps[ends]!) {
        const reply = await done(t, quote, step);
        quote = (reply.quote as Body | undefined) ?? reply;
      }
      expect(refusal(await act(t, quote, action))).toEqual([409, words]);
      expect((await quoteOf(t, quote)).status).toBe(ends);
    });
  }

  const stops: [string, string][] = [
    ["closed", "This deal is closed, so its quotes can't be sent."],
    ["no organization", "Give the deal an organization before sending its quote."],
    ["no lines", "Add a line before sending the quote."],
    ["no company name", "Add the company's name in Company settings first."],
  ];
  for (const [problem, words] of stops) {
    it(`test_what_stops_a_quote_being_sent_leaves_it_a_draft (${problem})`, async () => {
      const t = emptyApp();
      const w = await world(t);
      const quote = await add(t, w.deal, problem === "no lines" ? [] : [newLine(w.license)]);
      if (problem === "closed") t.database.prepare("UPDATE deals SET stage = 'lost' WHERE id = ?").run(w.deal);
      if (problem === "no organization")
        t.database.prepare("UPDATE deals SET organization_id = NULL WHERE id = ?").run(w.deal);
      if (problem === "no company name") t.database.prepare("UPDATE company_settings SET company_name = NULL").run();
      expect(refusal(await act(t, quote, "send"))).toEqual([409, words]);
      expect((await quoteOf(t, quote)).status).toBe("draft");
    });
  }

  it("test_a_valid_until_date_before_today_stops_sending_beside_the_date", async () => {
    const t = emptyApp();
    const w = await world(t);
    const quote = await add(t, w.deal, [newLine(w.license)], { valid_until: "2026-11-02" });
    t.clock.day = "2026-11-03";
    expect(fieldsOf(await act(t, quote, "send"))).toEqual({ valid_until: "Choose a valid-until date from today on." });
    t.clock.day = "2026-11-02";
    expect((await done(t, quote, "send")).status).toBe("sent");
  });

  it("test_an_expired_quote_can_still_be_accepted", async () => {
    const t = emptyApp();
    const w = await world(t);
    const sent = await aSentQuote(t, w);
    t.clock.day = "2027-03-01";
    expect(((await done(t, sent, "accept")).quote as Body).status).toBe("accepted");
  });

  it("test_a_closed_deals_quotes_can_still_be_declined", async () => {
    const t = emptyApp();
    const w = await world(t);
    const draft = await add(t, w.deal);
    const sent = await aSentQuote(t, w);
    t.database.prepare("UPDATE deals SET stage = 'lost' WHERE id = ?").run(w.deal);
    expect((await done(t, draft, "decline")).status).toBe("declined");
    expect((await done(t, sent, "decline")).status).toBe("declined");
  });
});

describe("accepting", () => {
  it("test_accepting_wins_the_deal_by_the_stage_rules_with_the_quotes_value", async () => {
    const t = emptyApp();
    const w = await world(t);
    const alreadyWon = t.make.deal("Already won", { stage: "won" });
    const quote = await add(t, w.deal, [newLine(w.license, 1, 4800050)]);
    const accepted = await done(t, await done(t, quote, "send"), "accept");
    const deal = dealRow(t, w.deal);
    expect([deal.stage, deal.probability, deal.close_date, deal.value]).toEqual(["won", 100, TODAY, 48001]);
    expect([deal.updated_by, deal.updated_at]).toEqual([USER.id, "2026-10-31 15:00:00.000000"]);
    expect(deal.position as number).toBeLessThan(dealRow(t, alreadyWon).position as number);
    const contact = row(t, "SELECT * FROM contacts WHERE id = ?", w.contact);
    expect([contact.status, contact.updated_by]).toEqual(["customer", USER.id]);
    const change = row(t, "SELECT * FROM stage_changes WHERE deal_id = ?", w.deal);
    expect([change.from_stage, change.to_stage, change.created_by]).toEqual(["proposal", "won", USER.id]);
    expect(accepted.deal).toEqual({ id: w.deal, name: "Renewal and upgrade", value: 48001 });
    expect(accepted.changes).toEqual({ close_date: "2026-10-31", new_customer: "Sam Carter", declined: [] });
    const result = accepted.quote as Body;
    expect([result.status, result.decided_on]).toEqual(["accepted", "2026-10-31"]);
  });

  for (const [cents, dollars] of [
    [4800049, 48000],
    [4800050, 48001],
    [4800099, 48001],
    [0, 0],
  ] as const) {
    it(`test_the_deals_value_is_the_subtotal_to_the_nearest_dollar_halves_up (${cents})`, async () => {
      const t = emptyApp();
      const w = await world(t);
      const accepted = await done(
        t,
        await done(t, await add(t, w.deal, [newLine(w.license, 1, cents)]), "send"),
        "accept",
      );
      expect((accepted.deal as Body).value).toBe(dealRow(t, w.deal).value);
      expect((accepted.deal as Body).value).toBe(dollars);
    });
  }

  it("test_accepting_declines_the_deals_other_sent_quotes_and_leaves_its_drafts", async () => {
    const t = emptyApp();
    const w = await world(t);
    const draft = await add(t, w.deal);
    const otherSent = await aSentQuote(t, w);
    const chosen = await aSentQuote(t, w);
    const accepted = await done(t, chosen, "accept");
    expect((accepted.changes as Body).declined).toEqual([otherSent.number]);
    const declined = await quoteOf(t, otherSent);
    expect([declined.status, declined.decided_on, declined.updated_by]).toEqual(["declined", "2026-10-31", ME]);
    expect((await quoteOf(t, draft)).status).toBe("draft");
  });

  it("test_a_deal_already_closed_cant_accept_a_quote", async () => {
    const t = emptyApp();
    const w = await world(t);
    const sent = await aSentQuote(t, w);
    t.database.prepare("UPDATE deals SET stage = 'won' WHERE id = ?").run(w.deal);
    expect(refusal(await act(t, sent, "accept"))).toEqual([
      409,
      "This deal is closed, so its quotes can't be accepted.",
    ]);
    expect((await quoteOf(t, sent)).status).toBe("sent");
  });

  it("test_a_won_deal_dragged_back_keeps_its_accepted_quote_and_cant_accept_another", async () => {
    const t = emptyApp();
    const w = await world(t);
    const first = await aSentQuote(t, w);
    await done(t, first, "accept");
    t.database.prepare("UPDATE deals SET stage = 'negotiation' WHERE id = ?").run(w.deal);
    const second = await aSentQuote(t, w);
    expect(refusal(await act(t, second, "accept"))).toEqual([409, "This deal already has an accepted quote, QT-0001."]);
    expect((await quoteOf(t, first)).status).toBe("accepted");
  });

  it("test_two_accepts_in_a_row_give_one_accepted_quote", async () => {
    const t = emptyApp();
    const w = await world(t);
    const sentQuotes = [await aSentQuote(t, w), await aSentQuote(t, w)];
    const replies = [await act(t, sentQuotes[0]!, "accept"), await act(t, sentQuotes[1]!, "accept")];
    expect(replies.map((reply) => reply.status).sort()).toEqual([200, 409]);
    const statuses = (await Promise.all(sentQuotes.map((quote) => quoteOf(t, quote))))
      .map((quote) => quote.status)
      .sort();
    expect(statuses).toEqual(["accepted", "declined"]);
  });

  it("test_the_database_refuses_a_second_accepted_quote_on_a_deal", async () => {
    const t = emptyApp();
    const w = await world(t);
    const insertQuote = (number: string, status: string) =>
      t.database
        .prepare(
          "INSERT INTO quotes (number, deal_id, status, quote_date, valid_until, subtotal_cents, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, 'x', 'x')",
        )
        .run(number, w.deal, status, TODAY, TODAY);
    insertQuote("QT-0001", "accepted");
    insertQuote("QT-0002", "declined");
    expect(() => insertQuote("QT-0003", "accepted")).toThrow(/UNIQUE|unique/);
  });
});

describe("copying", () => {
  it("test_copying_makes_a_new_draft_with_the_same_lines_and_leaves_the_original", async () => {
    const t = emptyApp();
    const w = await world(t);
    let original = await add(t, w.deal, [
      newLine(w.license, 12, 47500, { description: "Discounted" }),
      newLine(w.seat, 3, 4950),
    ]);
    original = await done(t, original, "send");
    t.database.prepare("UPDATE products SET active = 0 WHERE id = ?").run(w.license);
    t.clock.day = "2026-11-20";
    const copy = await done(t, original, "copy");
    expect([copy.number, copy.status, copy.quote_date, copy.valid_until]).toEqual([
      "QT-0002",
      "draft",
      "2026-11-20",
      "2026-12-20",
    ]);
    const shape = (quote: Body) =>
      linesOf(quote).map((line) => [
        line.product_id,
        line.name,
        line.description,
        line.quantity,
        line.unit_price_cents,
      ]);
    expect(shape(copy)).toEqual(shape(original));
    const ids = linesOf(original).map((line) => line.id);
    expect(linesOf(copy).some((line) => ids.includes(line.id))).toBe(false);
    expect(await quoteOf(t, original)).toEqual(original);
  });

  it("test_a_closed_deals_quotes_cant_be_copied", async () => {
    const t = emptyApp();
    const w = await world(t);
    const sent = await aSentQuote(t, w);
    await done(t, sent, "accept");
    expect(refusal(await act(t, sent, "copy"))).toEqual([409, "This deal is closed, so it can't take a new quote."]);
  });
});

describe("the rest", () => {
  it("test_quotes_are_never_deleted", async () => {
    const t = emptyApp();
    const w = await world(t);
    const quote = await add(t, w.deal);
    expect((await t.delete(`/api/quotes/${quote.id}`)).status).toBe(404);
    expect((await t.get(`/api/quotes/${quote.id}`)).status).toBe(200);
  });

  it("test_a_missing_quote_is_a_404", async () => {
    const t = emptyApp();
    await world(t);
    for (const reply of [
      await t.get("/api/quotes/999"),
      await t.patch("/api/quotes/999", {}),
      await t.post("/api/quotes/999/send", {}),
    ]) {
      expect([reply.status, reply.body.detail]).toEqual([404, "Quote not found"]);
    }
  });

  it("test_the_list_is_newest_first_and_narrows_to_a_deal_or_an_organization", async () => {
    const t = emptyApp();
    const w = await world(t);
    const otherOrganization = t.make.organization("Lantern Hotels");
    const otherDeal = t.make.deal("Kiosks", { stage: "proposal", organization_id: otherOrganization });
    const noOrganization = t.make.deal("Loose", { stage: "new" });
    const first = await add(t, w.deal, [newLine(w.license, 2, 48000)]);
    const second = await add(t, otherDeal);
    const third = await add(t, noOrganization);
    const every = list(await t.get("/api/quotes"));
    expect(every.map((each) => each.id)).toEqual([third.id, second.id, first.id]);
    expect(every[2]).toEqual({
      id: first.id,
      number: "QT-0001",
      status: "draft",
      deal_id: w.deal,
      deal_name: "Renewal and upgrade",
      deal_stage: "proposal",
      organization_id: w.organization,
      organization_name: "Harbor & Pine",
      quote_date: "2026-10-31",
      valid_until: "2026-11-30",
      subtotal_cents: 96000,
      tax_cents: 8520,
      total_cents: 104520,
    });
    expect(every[0]!.organization_name).toBeNull();
    expect(list(await t.get(`/api/quotes?deal_id=${otherDeal}`)).map((each) => each.id)).toEqual([second.id]);
    expect(list(await t.get(`/api/quotes?organization_id=${w.organization}`)).map((each) => each.id)).toEqual([
      first.id,
    ]);
    expect((await t.get("/api/quotes?deal_id=0")).status).toBe(422);
  });

  it("test_a_save_that_changes_nothing_leaves_who_and_when_alone", async () => {
    const t = emptyApp();
    const w = await world(t);
    const quote = await add(t, w.deal, [newLine(w.license, 2, 48000, { description: "Seats" })]);
    t.clock.at = new Date("2026-10-31T16:00:00Z");
    const same = { valid_until: quote.valid_until, lines: linesOf(quote).map((line) => kept(line)) };
    const again = (await t.patch(`/api/quotes/${quote.id}`, same)).body;
    expect([again.updated_by, again.updated_at]).toEqual([quote.updated_by, quote.updated_at]);
    const line = row(t, "SELECT * FROM quote_lines");
    expect(line.updated_at).toBe(line.created_at);
  });

  it("test_a_quote_on_a_deal_with_no_contact_or_organization_is_prepared_for_nobody", async () => {
    const t = emptyApp();
    await world(t);
    const quote = await add(t, t.make.deal("Loose", { stage: "new" }));
    expect(quote.prepared_for).toEqual({ organization: null, contact: null, email: null });
  });
});
