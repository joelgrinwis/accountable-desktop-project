import { describe, expect, it } from "vitest";

import { USER } from "../app.js";
import { addDays } from "../common.js";
import { billing, count, fieldsOf, list, TODAY, type Body } from "../area-testing.js";

const ME = { id: USER.id, name: USER.name };
const ISSUED = "This invoice has been issued, so it can't be changed.";
const BILL_TO_TOO_LONG = "Keep the Bill to to 6 lines and 500 characters";
const DESCRIPTION_TOO_LONG = "Keep the description to 1,000 characters or fewer";

const path = (invoice: Body, ...rest: string[]) => [`/api/invoices/${invoice.id}`, ...rest].join("/");
const linesOf = (invoice: Body) => invoice.lines as Body[];
const numbersTaken = (t: { database: import("../database.js").Database }) =>
  (
    t.database.prepare("SELECT last_number FROM number_counters WHERE kind = 'invoice'").get() as
      { last_number: number } | undefined
  )?.last_number ?? null;
const refusal = (reply: { status: number; body: Body }) => [reply.status, reply.body];

describe("starting a draft", () => {
  it("test_a_draft_starts_on_a_won_deal_with_its_bill_to_filled_in", async () => {
    const b = await billing();
    const draft = await b.draft();
    expect([draft.status, draft.shows_as]).toEqual(["draft", "draft"]);
    expect([draft.number, draft.issue_date, draft.due_date]).toEqual([null, null, null]);
    expect(draft.bill_to).toBe("Harbor & Pine\nAttn: Sam Carter\nsam@harbor.example");
    expect([draft.lines, draft.total_cents, draft.owed_cents]).toEqual([[], 0, 0]);
    expect(draft.organization).toEqual({ id: b.organization, name: "Harbor & Pine" });
    expect(draft.deal).toEqual({ id: b.deal, name: "Annual support" });
  });

  it("test_the_bill_to_leaves_out_what_is_blank", async () => {
    const b = await billing();
    const contact = b.t.make.contact("Robin Hale");
    const deal = b.t.make.deal("No organization", { stage: "won", close_date: TODAY, main_contact_id: contact });
    expect((await b.draft(deal)).bill_to).toBe("Attn: Robin Hale");
    const bare = b.t.make.deal("Nobody", { stage: "won", close_date: TODAY });
    expect((await b.draft(bare)).bill_to).toBeNull();
  });

  for (const stage of ["new", "qualified", "proposal", "negotiation", "lost"]) {
    it(`test_only_a_won_deal_can_start_an_invoice (${stage})`, async () => {
      const b = await billing();
      const deal = b.t.make.deal("Open", { stage, close_date: TODAY });
      expect(refusal(await b.t.post("/api/invoices", { deal_id: deal }))).toEqual([
        409,
        { detail: "Only a won deal can start an invoice." },
      ]);
      expect(count(b.t, "invoices")).toBe(0);
    });
  }

  it("test_a_deal_that_isnt_there_is_refused_beside_the_deal", async () => {
    const b = await billing();
    expect(fieldsOf(await b.t.post("/api/invoices", { deal_id: 999 }))).toEqual({ deal_id: "Choose a won deal" });
  });

  it("test_a_missing_invoice_is_a_404", async () => {
    const b = await billing();
    expect((await b.t.get("/api/invoices/999")).status).toBe(404);
    expect((await b.t.patch("/api/invoices/999", {})).status).toBe(404);
  });
});

describe("saving a draft", () => {
  it("test_lines_take_their_products_name_price_and_description", async () => {
    const b = await billing();
    const draft = await b.draft();
    const reply = await b.t.patch(path(draft), { lines: [b.line("Pro license")] });
    expect(reply.status).toBe(200);
    const [line] = linesOf(reply.body) as [Body];
    expect({
      name: line.name,
      description: line.description,
      quantity: line.quantity,
      unit_price_cents: line.unit_price_cents,
      amount_cents: line.amount_cents,
    }).toEqual({
      name: "Pro license",
      description: "One named user",
      quantity: 1,
      unit_price_cents: 4950,
      amount_cents: 4950,
    });
  });

  it("test_a_line_keeps_its_name_and_price_after_the_product_changes", async () => {
    const b = await billing();
    const draft = await b.draft();
    const [line] = linesOf((await b.t.patch(path(draft), { lines: [b.line("Pro license")] })).body) as [Body];
    await b.t.patch(`/api/products/${b.products["Pro license"]}`, { name: "Pro license 2027", unit_price_cents: 1 });
    const resaved = (await b.t.patch(path(draft), { lines: [{ id: line.id, quantity: 3 }] })).body;
    expect(linesOf(resaved).map((kept) => [kept.name, kept.unit_price_cents, kept.quantity])).toEqual([
      ["Pro license", 4950, 3],
    ]);
    expect(linesOf(resaved)[0]!.id).toBe(line.id);
  });

  it("test_an_archived_product_cant_start_a_line", async () => {
    const b = await billing();
    await b.t.patch(`/api/products/${b.products["Training day"]}`, { active: false });
    const draft = await b.draft();
    const reply = await b.t.patch(path(draft), { lines: [b.line("Pro license"), b.line("Training day")] });
    expect([reply.status, reply.body.fields]).toEqual([422, { "lines.1.product_id": "Choose an active product" }]);
    expect(count(b.t, "invoice_lines")).toBe(0);
  });

  it("test_a_line_archived_after_it_was_added_stays", async () => {
    const b = await billing();
    const draft = await b.draft();
    const [line] = linesOf((await b.t.patch(path(draft), { lines: [b.line("Training day")] })).body) as [Body];
    await b.t.patch(`/api/products/${b.products["Training day"]}`, { active: false });
    const resaved = await b.t.patch(path(draft), { lines: [{ id: line.id }] });
    expect(resaved.status).toBe(200);
    expect(linesOf(resaved.body).map((kept) => kept.name)).toEqual(["Training day"]);
  });

  it("test_lines_keep_their_order_and_a_removed_one_goes", async () => {
    const b = await billing();
    const draft = await b.draft();
    const names = ["Training day", "Pro license", "Annual support plan"] as const;
    const saved = (await b.t.patch(path(draft), { lines: names.map((name) => b.line(name)) })).body;
    expect(linesOf(saved).map((line) => line.name)).toEqual(names);
    const [first, , last] = linesOf(saved) as [Body, Body, Body];
    const reordered = await b.t.patch(path(draft), { lines: [{ id: last.id }, { id: first.id }] });
    expect(linesOf(reordered.body).map((line) => line.name)).toEqual(["Annual support plan", "Training day"]);
    expect(count(b.t, "invoice_lines")).toBe(2);
  });

  it("test_another_invoices_line_is_a_new_line_here", async () => {
    const b = await billing();
    const other = await b.draft();
    const [line] = linesOf((await b.t.patch(path(other), { lines: [b.line("Pro license")] })).body) as [Body];
    const draft = await b.draft();
    const taken = await b.t.patch(path(draft), { lines: [{ id: line.id }] });
    expect(taken.body.fields).toEqual({ "lines.0.product_id": "Choose an active product" });
    const copied = await b.t.patch(path(draft), { lines: [{ id: line.id, ...b.line("Training day") }] });
    expect(linesOf(copied.body).map((kept) => kept.name)).toEqual(["Training day"]);
    expect(linesOf((await b.t.get(path(other))).body).map((kept) => kept.name)).toEqual(["Pro license"]);
  });

  it("test_amounts_and_totals_sent_are_ignored", async () => {
    const b = await billing();
    const draft = await b.draft();
    const line = { ...b.line("Pro license", { quantity: 2 }), amount_cents: 1, name: "Free" };
    const reply = (await b.t.patch(path(draft), { lines: [line], subtotal_cents: 1, tax_cents: 0, total_cents: 1 }))
      .body;
    expect([linesOf(reply)[0]!.name, linesOf(reply)[0]!.amount_cents]).toEqual(["Pro license", 9900]);
    expect([reply.subtotal_cents, reply.tax_cents, reply.total_cents]).toEqual([9900, 879, 10779]);
  });

  it("test_three_lines_add_up_exactly_with_the_half_cent_rounding_up", async () => {
    const b = await billing();
    const draft = await b.draft();
    const lines = [
      b.line("Pro license", { quantity: 2 }),
      b.line("Annual support plan"),
      b.line("Training day", { unit_price_cents: 125700 }),
    ];
    const saved = (await b.t.patch(path(draft), { lines })).body;
    expect(linesOf(saved).map((line) => line.amount_cents)).toEqual([9900, 360000, 125700]);
    expect([saved.subtotal_cents, saved.tax_cents, saved.total_cents]).toEqual([495600, 43985, 539585]);
    const issued = (await b.t.post(path(draft, "issue"), {})).body;
    expect([issued.subtotal_cents, issued.tax_cents, issued.total_cents]).toEqual([495600, 43985, 539585]);
    expect(issued.owed_cents).toBe(539585);
  });

  it("test_a_drafts_figures_follow_the_settings_rate_until_its_issued", async () => {
    const b = await billing();
    const draft = await b.draft();
    await b.t.patch(path(draft), { lines: [b.line("Annual support plan")] });
    await b.t.patch("/api/settings", { tax_rate: "10", tax_label: "VAT" });
    const reread = (await b.t.get(path(draft))).body;
    expect([reread.tax_rate, reread.tax_label, reread.tax_cents]).toEqual(["10", "VAT", 36000]);
    expect(list(await b.t.get("/api/invoices"))[0]!.total_cents).toBe(396000);
  });

  for (const [billTo, fine] of [
    ["x".repeat(500), true],
    ["x".repeat(501), false],
    [Array(6).fill("Line").join("\n"), true],
    [Array(7).fill("Line").join("\n"), false],
  ] as const) {
    it(`test_the_bill_to_at_and_past_its_limits (${billTo.length} characters, ${billTo.split("\n").length} lines)`, async () => {
      const b = await billing();
      const reply = await b.t.patch(path(await b.draft()), { bill_to: billTo });
      if (fine) expect([reply.status, reply.body.bill_to]).toEqual([200, billTo]);
      else expect([reply.status, reply.body.fields]).toEqual([422, { bill_to: BILL_TO_TOO_LONG }]);
    });
  }

  for (const route of ["", "issue"]) {
    it(`test_a_bill_to_filled_in_from_the_deal_is_held_to_the_same_limits (${route || "save"})`, async () => {
      const b = await billing();
      const organization = b.t.make.organization("x".repeat(501));
      const deal = b.t.make.deal("Long name", { stage: "won", close_date: TODAY, organization_id: organization });
      const draft = await b.draft(deal);
      const send = route ? b.t.post : b.t.patch;
      const reply = await send(path(draft, ...(route ? [route] : [])), { lines: [b.line("Pro license")] });
      expect([reply.status, reply.body.fields]).toEqual([422, { bill_to: BILL_TO_TOO_LONG }]);
      const saved = (await b.t.get(path(draft))).body;
      expect([saved.status, saved.lines]).toEqual(["draft", []]);
    });

    it(`test_a_description_taken_from_the_product_is_held_to_the_same_limit (${route || "save"})`, async () => {
      const b = await billing();
      const product = b.t.make.product("Long notes", { unit_price_cents: 100, description: "x".repeat(1001) });
      const draft = await b.draft();
      const send = route ? b.t.post : b.t.patch;
      const reply = await send(path(draft, ...(route ? [route] : [])), {
        lines: [b.line("Pro license"), { product_id: product }],
      });
      expect([reply.status, reply.body.fields]).toEqual([422, { "lines.1.description": DESCRIPTION_TOO_LONG }]);
      const saved = (await b.t.get(path(draft))).body;
      expect([saved.status, saved.lines]).toEqual(["draft", []]);
    });
  }

  it("test_the_bill_to_keeps_what_was_typed_inside_it", async () => {
    const b = await billing();
    const typed = "Harbor & Pine\n  Unit 4,   Dock Road\n\nAttn: Sam";
    expect((await b.t.patch(path(await b.draft()), { bill_to: `  ${typed}\n\n` })).body.bill_to).toBe(typed);
  });

  const past: [Body, string, string][] = [
    [{ description: "x".repeat(1001) }, "description", DESCRIPTION_TOO_LONG],
    [{ quantity: 0 }, "quantity", "Enter a whole number from 1 to 1,000,000"],
    [{ quantity: 1_000_001 }, "quantity", "Enter a whole number from 1 to 1,000,000"],
    [{ quantity: 1.5 }, "quantity", "Enter a whole number from 1 to 1,000,000"],
    [{ quantity: "2" }, "quantity", "Enter a whole number from 1 to 1,000,000"],
    [{ unit_price_cents: -1 }, "unit_price_cents", "Enter a price in dollars and cents, such as 49.50"],
    [{ unit_price_cents: 49.5 }, "unit_price_cents", "Enter a price in dollars and cents, such as 49.50"],
    [{ unit_price_cents: 10 ** 14 + 1 }, "unit_price_cents", "Enter a price in dollars and cents, such as 49.50"],
  ];
  for (const [line, field, message] of past) {
    it(`test_each_lines_rule_past_its_limit_is_keyed_by_its_place (${field} ${JSON.stringify(line[field])?.slice(0, 12)})`, async () => {
      const b = await billing();
      const lines = [b.line("Pro license"), b.line("Pro license"), b.line("Pro license", line)];
      const reply = await b.t.patch(path(await b.draft()), { lines });
      expect([reply.status, reply.body.fields]).toEqual([422, { [`lines.2.${field}`]: message }]);
    });
  }

  const fine: Body[] = [
    { description: "x".repeat(1000) },
    { description: "Two\nlines" },
    { quantity: 1 },
    { quantity: 1_000_000 },
    { unit_price_cents: 0 },
    { unit_price_cents: 10 ** 8 },
  ];
  for (const line of fine) {
    it(`test_each_lines_rule_at_its_limit_is_fine (${Object.keys(line)[0]} ${String(Object.values(line)[0]).length > 9 ? "long" : Object.values(line)[0]})`, async () => {
      const b = await billing();
      const reply = await b.t.patch(path(await b.draft()), { lines: [b.line("Pro license", line)] });
      expect(reply.status).toBe(200);
    });
  }

  it("test_up_to_100_lines", async () => {
    const b = await billing();
    const draft = await b.draft();
    const hundred = Array(100).fill(b.line("Pro license"));
    expect(linesOf((await b.t.patch(path(draft), { lines: hundred })).body)).toHaveLength(100);
    const reply = await b.t.patch(path(draft), { lines: [...hundred, b.line("Pro license")] });
    expect([reply.status, reply.body.fields]).toEqual([422, { lines: "An invoice can have up to 100 lines" }]);
  });

  it("test_the_subtotal_is_at_most_a_trillion_dollars", async () => {
    const b = await billing();
    const draft = await b.draft();
    const trillion = b.line("Pro license", { quantity: 1_000_000, unit_price_cents: 10 ** 8 });
    expect((await b.t.patch(path(draft), { lines: [trillion] })).body.subtotal_cents).toBe(10 ** 14);
    const reply = await b.t.patch(path(draft), { lines: [trillion, b.line("Pro license")] });
    expect([reply.status, reply.body.fields]).toEqual([422, { subtotal: "Keep the subtotal to $1 trillion or less" }]);
  });

  it("test_a_field_not_sent_keeps_what_is_saved", async () => {
    const b = await billing();
    const draft = await b.draft();
    await b.t.patch(path(draft), { lines: [b.line("Pro license")] });
    const kept = (await b.t.patch(path(draft), { bill_to: "Someone else" })).body;
    expect([linesOf(kept).map((line) => line.name), kept.bill_to]).toEqual([["Pro license"], "Someone else"]);
  });
});

describe("issuing", () => {
  it("test_issuing_gives_the_number_dates_organization_and_copies", async () => {
    const b = await billing();
    const draft = await b.draft();
    b.t.clock.day = "2026-10-20";
    const issued = (await b.t.post(path(draft, "issue"), { lines: [b.line("Annual support plan")] })).body;
    expect([issued.status, issued.shows_as, issued.number]).toEqual(["issued", "issued", "INV-0001"]);
    expect([issued.issue_date, issued.due_date]).toEqual(["2026-10-20", "2026-11-19"]);
    expect(issued.organization).toEqual({ id: b.organization, name: "Harbor & Pine" });
    expect(issued.company).toEqual({
      name: "Plainsong Systems",
      address: "48 Orchard Row\nBrooklyn, NY 11201",
      email: "accounts@plainsong.example",
      phone: "(718) 555-0142",
    });
    expect([issued.tax_label, issued.tax_rate]).toEqual(["Sales tax", "8.875"]);
    expect([issued.subtotal_cents, issued.tax_cents, issued.total_cents]).toEqual([360000, 31950, 391950]);
    expect(issued.issued_by).toEqual(ME);
  });

  it("test_the_prefix_and_the_payment_terms_are_the_settings_at_that_moment", async () => {
    const b = await billing();
    await b.issued();
    await b.t.patch("/api/settings", { invoice_prefix: "B-", payment_terms_days: 0 });
    const second = await b.issued();
    expect([second.number, second.issue_date, second.due_date]).toEqual(["B-0002", "2026-10-31", "2026-10-31"]);
  });

  it("test_each_invoice_keeps_its_place_in_the_order_issued_not_the_order_started", async () => {
    const b = await billing();
    const [firstStarted, secondStarted] = [await b.draft(), await b.draft()] as [Body, Body];
    const lines = { lines: [b.line("Pro license")] };
    await b.t.post(path(secondStarted, "issue"), lines);
    await b.t.patch("/api/settings", { invoice_prefix: "B-" });
    await b.t.post(path(firstStarted, "issue"), lines);
    const stillADraft = await b.draft();
    const listed = new Map(list(await b.t.get("/api/invoices")).map((row) => [row.id, [row.number, row.issue_order]]));
    expect(listed.get(secondStarted.id)).toEqual(["INV-0001", 1]);
    expect(listed.get(firstStarted.id)).toEqual(["B-0002", 2]);
    expect(listed.get(stillADraft.id)).toEqual([null, null]);
    expect((await b.t.get(path(firstStarted))).body.issue_order).toBe(2);
  });

  it("test_each_v10_refusal_beside_its_field_or_at_the_top", async () => {
    const b = await billing();
    const draft = await b.draft();
    let reply = await b.t.post(path(draft, "issue"), { bill_to: " " });
    expect(reply.body.fields).toEqual({ bill_to: "Enter who the invoice is for", lines: "Add a line before issuing" });
    reply = await b.t.post(path(draft, "issue"), { lines: [b.line("Pro license", { unit_price_cents: 0 })] });
    expect(reply.body.fields).toEqual({ form: "The total must be more than $0.00 to issue." });
    const deal = b.t.make.deal("No organization", { stage: "won", close_date: TODAY });
    const nowhere = await b.draft(deal);
    reply = await b.t.post(path(nowhere, "issue"), { bill_to: "Someone", lines: [b.line("Pro license")] });
    expect(reply.body.fields).toEqual({
      form: "This deal has no organization. Choose one on the deal before issuing.",
    });
    expect(numbersTaken(b.t)).toBeNull();
  });

  it("test_without_a_company_name_issuing_is_refused", async () => {
    const b = await billing();
    b.t.database.prepare("UPDATE company_settings SET company_name = NULL").run();
    const draft = await b.draft();
    const reply = await b.t.post(path(draft, "issue"), { lines: [b.line("Pro license")] });
    expect([reply.status, reply.body.fields]).toEqual([
      422,
      { form: "Enter the company's name in Company settings before issuing." },
    ]);
  });

  it("test_a_refused_issue_saves_nothing_and_takes_no_number", async () => {
    const b = await billing();
    const draft = await b.draft();
    const reply = await b.t.post(path(draft, "issue"), {
      bill_to: "Changed",
      lines: [b.line("Pro license", { unit_price_cents: 0 })],
    });
    expect(reply.status).toBe(422);
    const reread = (await b.t.get(path(draft))).body;
    expect([reread.status, reread.bill_to, reread.lines]).toEqual(["draft", draft.bill_to, []]);
    expect(numbersTaken(b.t)).toBeNull();
    expect((await b.issued()).number).toBe("INV-0001");
  });

  it("test_twenty_drafts_issued_in_a_row_get_twenty_numbers_in_a_row", async () => {
    const b = await billing();
    const drafts = [];
    for (let each = 0; each < 20; each++) drafts.push(await b.draft());
    for (const draft of drafts) await b.t.patch(path(draft), { lines: [b.line("Pro license")] });
    const replies = await Promise.all(drafts.map((draft) => b.t.post(path(draft, "issue"), {})));
    expect(replies.map((reply) => reply.status)).toEqual(Array(20).fill(200));
    expect(replies.map((reply) => reply.body.number).sort()).toEqual(
      Array.from({ length: 20 }, (_, index) => `INV-${String(index + 1).padStart(4, "0")}`),
    );
    expect(numbersTaken(b.t)).toBe(20);
  });

  it("test_a_deal_out_of_won_keeps_its_draft_working", async () => {
    const b = await billing();
    const draft = await b.draft();
    b.t.database.prepare("UPDATE deals SET stage = 'negotiation' WHERE id = ?").run(b.deal);
    await b.t.patch(path(draft), { lines: [b.line("Pro license")] });
    expect((await b.t.post(path(draft, "issue"), {})).body.deal_stage).toBe("negotiation");
    expect((await b.t.post("/api/invoices", { deal_id: b.deal })).status).toBe(409);
  });
});

describe("an issued invoice never changes", () => {
  for (const voided of [false, true]) {
    it(`test_every_change_to_an_issued_invoice_is_refused_and_nothing_changes (voided ${voided})`, async () => {
      const b = await billing();
      let issued = await b.issued([b.line("Pro license")]);
      if (voided) issued = (await b.t.post(path(issued, "void"), {})).body;
      const writes: [string, string, Body][] = [
        ["PATCH", path(issued), { bill_to: "Changed" }],
        ["PATCH", path(issued), { lines: [b.line("Training day")] }],
        ["POST", path(issued, "issue"), {}],
        ["DELETE", path(issued), {}],
      ];
      for (const [method, url, body] of writes) {
        const reply = await b.t.app.request(method, url, body);
        expect([reply.status, reply.body]).toEqual([409, { detail: ISSUED }]);
      }
      expect((await b.t.get(path(issued))).body).toEqual(issued);
    });
  }

  it("test_later_changes_to_the_settings_and_products_leave_an_issued_invoice_as_it_was", async () => {
    const b = await billing();
    const issued = await b.issued([b.line("Training day")]);
    await b.t.patch("/api/settings", {
      company_name: "Renamed Ltd",
      address: "Elsewhere",
      email: "new@renamed.example",
      phone: "555-0199",
      tax_label: "VAT",
      tax_rate: "20",
      invoice_prefix: "R-",
      payment_terms_days: 90,
    });
    await b.t.patch(`/api/products/${b.products["Training day"]}`, {
      name: "Training week",
      description: "Renamed",
      unit_price_cents: 1,
    });
    expect((await b.t.get(path(issued))).body).toEqual(issued);
  });

  it("test_an_issued_invoice_stays_with_its_organization_after_the_deal_changes", async () => {
    const b = await billing();
    const issued = await b.issued();
    const elsewhere = b.t.make.organization("Elsewhere Inc");
    b.t.database.prepare("UPDATE deals SET organization_id = ? WHERE id = ?").run(elsewhere, b.deal);
    const draft = await b.draft();
    expect(((await b.t.get(path(issued))).body.organization as Body).name).toBe("Harbor & Pine");
    expect(list(await b.t.get(`/api/invoices?organization_id=${b.organization}`)).map((row) => row.id)).toEqual([
      issued.id,
    ]);
    expect(list(await b.t.get(`/api/invoices?organization_id=${elsewhere}`)).map((row) => row.id)).toEqual([draft.id]);
  });
});

describe("voiding and deleting", () => {
  it("test_voiding_keeps_the_number_and_owes_nothing", async () => {
    const b = await billing();
    const issued = await b.issued();
    const reply = await b.t.post(path(issued, "void"), {});
    expect(reply.status).toBe(200);
    const voided = reply.body;
    expect([voided.status, voided.shows_as, voided.number, voided.owed_cents]).toEqual(["void", "void", "INV-0001", 0]);
    expect(voided.total_cents).toBe(issued.total_cents);
    expect(voided.voided_by).toEqual(ME);
    expect(voided.voided_at).toBe("2026-10-31T15:00:00Z");
    expect((await b.issued()).number).toBe("INV-0002");
  });

  it("test_an_invoice_with_payments_cant_be_voided", async () => {
    const b = await billing();
    const issued = await b.issued();
    await b.pay(issued, 100);
    const reply = await b.t.post(path(issued, "void"), {});
    expect([reply.status, reply.body]).toEqual([409, { detail: "This invoice has payments, so it can't be voided." }]);
    expect((await b.t.get(path(issued))).body.status).toBe("issued");
  });

  it("test_a_draft_is_deleted_rather_than_voided", async () => {
    const b = await billing();
    const draft = await b.draft();
    const reply = await b.t.post(path(draft, "void"), {});
    expect([reply.status, reply.body]).toEqual([409, { detail: "A draft is deleted rather than voided." }]);
    const voided = (await b.t.post(path(await b.issued(), "void"), {})).body;
    const again = await b.t.post(path(voided, "void"), {});
    expect([again.status, again.body]).toEqual([409, { detail: "This invoice is already void." }]);
  });

  it("test_a_draft_can_be_deleted_with_its_lines", async () => {
    const b = await billing();
    const draft = await b.draft();
    await b.t.patch(path(draft), { lines: [b.line("Pro license")] });
    expect((await b.t.delete(path(draft))).status).toBe(204);
    expect((await b.t.get(path(draft))).status).toBe(404);
    expect([count(b.t, "invoices"), count(b.t, "invoice_lines")]).toEqual([0, 0]);
  });
});

describe("the list", () => {
  it("test_the_list_has_each_invoices_figures_newest_first", async () => {
    const b = await billing();
    const issued = await b.issued([b.line("Annual support plan")]);
    await b.pay(issued, 100000);
    const draft = await b.draft();
    const listed = list(await b.t.get("/api/invoices"));
    expect(listed.map((invoice) => invoice.id)).toEqual([draft.id, issued.id]);
    expect(listed[1]).toEqual({
      id: issued.id,
      number: "INV-0001",
      issue_order: 1,
      shows_as: "part_paid",
      deal: { id: b.deal, name: "Annual support" },
      organization: { id: b.organization, name: "Harbor & Pine" },
      bill_to: "Harbor & Pine\nAttn: Sam Carter\nsam@harbor.example",
      issue_date: "2026-10-31",
      due_date: "2026-11-30",
      total_cents: 391950,
      owed_cents: 291950,
      quote_id: null,
    });
    expect([listed[0]!.shows_as, listed[0]!.number, listed[0]!.owed_cents]).toEqual(["draft", null, 0]);
  });

  it("test_the_list_by_deal_and_by_organization", async () => {
    const b = await billing();
    const otherDeal = b.t.make.deal("Other", { stage: "won", close_date: TODAY, organization_id: b.organization });
    const onDeal = await b.draft();
    const onOther = await b.issued([], { deal: otherDeal });
    expect(list(await b.t.get(`/api/invoices?deal_id=${b.deal}`)).map((invoice) => invoice.id)).toEqual([onDeal.id]);
    expect(list(await b.t.get(`/api/invoices?organization_id=${b.organization}`)).map((invoice) => invoice.id)).toEqual(
      [onOther.id, onDeal.id],
    );
    expect((await b.t.get("/api/invoices?deal_id=0")).status).toBe(422);
  });

  it("test_an_overdue_invoice_shows_overdue_in_the_list_and_on_its_page", async () => {
    const b = await billing();
    const issued = await b.issued([], { on: addDays(TODAY, -45) });
    const [listed] = list(await b.t.get("/api/invoices")) as [Body];
    const page = (await b.t.get(path(issued))).body;
    expect([listed.shows_as, page.shows_as, page.days_late]).toEqual(["overdue", "overdue", 15]);
  });
});

describe("who did each", () => {
  it("test_who_added_changed_and_issued_each", async () => {
    const b = await billing();
    const draft = await b.draft();
    expect([draft.created_by, draft.updated_by]).toEqual([ME, ME]);
    expect([draft.created_at, draft.updated_at]).toEqual(["2026-10-31T15:00:00Z", "2026-10-31T15:00:00Z"]);
    const issued = (await b.t.post(path(draft, "issue"), { lines: [b.line("Pro license")] })).body;
    expect((issued.issued_by as Body).id).toBe(USER.id);
  });

  it("test_a_save_that_changes_nothing_isnt_a_change", async () => {
    const b = await billing();
    const draft = await b.draft();
    const saved = (await b.t.patch(path(draft), { lines: [b.line("Pro license")] })).body;
    b.t.clock.at = new Date("2026-10-31T17:00:00Z");
    const lines = linesOf(saved).map((line) => ({ id: line.id, description: line.description }));
    const again = (await b.t.patch(path(draft), { bill_to: saved.bill_to, lines })).body;
    expect(again.updated_at).toBe(saved.updated_at);
  });

  it("test_who_comes_from_the_token_never_the_body", async () => {
    const b = await billing();
    const draft = await b.draft();
    const reply = await b.t.patch(path(draft), { bill_to: "Changed", updated_by: "someone" });
    expect((reply.body.updated_by as Body).id).toBe(USER.id);
  });

  it("test_times_are_utc", async () => {
    const b = await billing();
    expect((await b.draft()).created_at).toBe("2026-10-31T15:00:00Z");
  });
});

describe("characters the fonts can't draw", () => {
  const unprintable = { "an emoji": "\u{1f600}", "a Chinese character": "漢", "an Arabic one": "ي" };
  for (const [kind, character] of Object.entries(unprintable)) {
    for (const route of ["", "issue"]) {
      it(`test_a_character_the_fonts_lack_is_refused_in_the_bill_to_and_a_description (${kind}, ${route || "save"})`, async () => {
        const b = await billing();
        const draft = await b.draft();
        const send = route ? b.t.post : b.t.patch;
        const lines = [b.line("Pro license"), b.line("Pro license", { description: `Setup ${character}` })];
        const reply = await send(path(draft, ...(route ? [route] : [])), { bill_to: `Acme ${character}`, lines });
        expect(reply.status).toBe(422);
        const message = `Invoices can't show "${character}". Take it out to save`;
        expect(reply.body.fields).toEqual({ bill_to: message, "lines.1.description": message });
        expect(linesOf((await b.t.get(path(draft))).body)).toEqual([]);
      });
    }
  }

  it("test_a_tab_is_named_as_a_tab", async () => {
    const b = await billing();
    const reply = await b.t.patch(path(await b.draft()), { bill_to: "Acme\tCo" });
    expect(reply.body.fields).toEqual({ bill_to: "Invoices can't show a tab. Take it out to save" });
  });

  it("test_a_line_whose_products_name_the_fonts_lack_is_refused_beside_the_line", async () => {
    const b = await billing();
    const product = b.t.make.product("漢 license");
    const reply = await b.t.patch(path(await b.draft()), { lines: [{ product_id: product }] });
    expect(reply.body.fields).toEqual({
      "lines.0.name": 'Invoices can\'t show "漢". Remove this line, rename the product and add it again',
    });
  });

  it("test_accented_letters_and_common_symbols_are_kept", async () => {
    const b = await billing();
    const typed = "Société Générale – Zürich\nAttn: Łukasz Nowak\n© 2026, €500 “paid”";
    const reply = await b.t.patch(path(await b.draft()), {
      bill_to: typed,
      lines: [b.line("Pro license", { description: "Café & Crème" })],
    });
    expect(reply.status).toBe(200);
    expect([reply.body.bill_to, linesOf(reply.body)[0]!.description]).toEqual([typed, "Café & Crème"]);
  });

  for (const [field, words] of [
    ["company_name", "company name"],
    ["address", "address"],
    ["email", "email"],
    ["phone", "phone"],
    ["tax_label", "tax label"],
  ] as const) {
    it(`test_a_character_the_fonts_lack_in_the_companys_details_stops_issuing_naming_the_field (${field})`, async () => {
      const b = await billing();
      const value = field === "email" ? "漢@plainsong.example" : "Plainsong 漢";
      expect((await b.t.patch("/api/settings", { [field]: value })).status).toBe(200);
      const draft = await b.draft();
      const reply = await b.t.post(path(draft, "issue"), { lines: [b.line("Pro license")] });
      expect([reply.status, reply.body.fields]).toEqual([
        422,
        {
          form: `The ${words} in Company settings has "漢", which invoices can't show. Change it there before issuing.`,
        },
      ]);
      expect(numbersTaken(b.t)).toBeNull();
      expect((await b.t.patch(path(draft), { lines: [b.line("Pro license")] })).status).toBe(200);
    });
  }
});
