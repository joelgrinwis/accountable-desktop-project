import { describe, expect, it } from "vitest";

import { billing, count, row, TODAY, type Billing, type Body } from "../area-testing.js";

// An invoice made from an accepted quote through the API: its lines and Bill to, its tax, the one invoice a quote may have,
// the link both ways, and a copy that keeps what a typed draft couldn't.

const NOT_ACCEPTED = "QT-0001 hasn't been accepted, so it can't be invoiced.";
const NOT_WON = "This deal is no longer won. Move it back to Won to invoice QT-0001.";
const LINES = [
  { name: "Pro license", quantity: 3, unit_price_cents: 4500, description: "Negotiated seats" },
  { name: "Annual support plan", quantity: 1, unit_price_cents: 360000, description: null },
  { name: "Training day", quantity: 2, unit_price_cents: 99999, description: "On site" },
] as const;
const BILL_TO = "Harbor & Pine\nAttn: Sam Carter\nsam@harbor.example";

type Lines = readonly {
  name: keyof Billing["products"];
  quantity: number;
  unit_price_cents: number;
  description: string | null;
}[];

/** A quote on the deal with these lines, by product name, sent but not yet accepted. */
async function quoteWith(b: Billing, deal: number, lines: Lines = LINES): Promise<Body> {
  const body = lines.map((line) => ({
    product_id: b.products[line.name],
    quantity: line.quantity,
    unit_price_cents: line.unit_price_cents,
    ...(line.description ? { description: line.description } : {}),
  }));
  const made = await b.t.post("/api/quotes", { deal_id: deal, lines: body });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  const sent = await b.t.post(`/api/quotes/${made.body.id}/send`);
  expect(sent.status, JSON.stringify(sent.body)).toBe(200);
  return sent.body;
}

/** A deal in Proposal for Harbor & Pine, with Sam Carter as its main contact, which can take quotes. */
const openDeal = (b: Billing) =>
  b.t.make.deal("Renewal", { stage: "proposal", organization_id: b.organization, main_contact_id: b.contact });

/** An accepted quote, whose deal is therefore won. */
async function acceptedQuote(b: Billing, deal = openDeal(b)): Promise<Body> {
  const sent = await quoteWith(b, deal);
  const accepted = await b.t.post(`/api/quotes/${sent.id}/accept`);
  expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
  return accepted.body.quote as Body;
}

const setup = async () => {
  const b = await billing();
  return { b, quote: await acceptedQuote(b) };
};

const create = (b: Billing, quote: Body) => b.t.post(`/api/invoices/from-quote/${quote.id}`);

async function made(b: Billing, quote: Body): Promise<Body> {
  const reply = await create(b, quote);
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body;
}

const KEYS = ["product_id", "name", "description", "quantity", "unit_price_cents", "amount_cents"];
const asWritten = (lines: unknown) => (lines as Body[]).map((line) => KEYS.map((key) => line[key]));
const refusal = (reply: { status: number; body: Body }) => [reply.status, reply.body.detail];
const dealOf = (quote: Body) => (quote.deal as Body).id as number;
const changeQuoteLines = (b: Billing, quote: Body, description: string) =>
  b.t.database
    .prepare("UPDATE quote_lines SET description = ? WHERE quote_id = ?")
    .run(description, quote.id as number);
const forQuote = async (b: Billing, quote: Body) =>
  (await b.t.get(`/api/invoices?quote_id=${quote.id}`)).body as unknown as Body[];

describe("the lines", () => {
  it("test_the_draft_has_the_quotes_lines_one_for_one_and_the_same_subtotal", async () => {
    const { b, quote } = await setup();
    const invoice = await made(b, quote);
    expect([invoice.status, invoice.number]).toEqual(["draft", null]);
    expect(invoice.deal).toEqual({ id: dealOf(quote), name: "Renewal" });
    expect(asWritten(invoice.lines)).toEqual(asWritten(quote.lines));
    expect((invoice.lines as Body[]).map((line) => line.name)).toEqual([
      "Pro license",
      "Annual support plan",
      "Training day",
    ]);
    expect(invoice.subtotal_cents).toBe(quote.subtotal_cents);
    expect(quote.subtotal_cents).toBe(13500 + 360000 + 199998);
    expect(invoice.tax_cents).toBe(quote.tax_cents);
    expect(invoice.total_cents).toBe(quote.total_cents);
  });

  it("test_a_product_repriced_or_archived_since_changes_nothing", async () => {
    const { b, quote } = await setup();
    b.t.database.prepare("UPDATE products SET unit_price_cents = 1, description = 'Changed', active = 0").run();
    const invoice = await made(b, quote);
    expect(asWritten(invoice.lines)).toEqual(asWritten(quote.lines));
    expect(invoice.subtotal_cents).toBe(quote.subtotal_cents);
  });
});

describe("its Bill to", () => {
  it("test_the_bill_to_is_the_quotes_prepared_for", async () => {
    const { b, quote } = await setup();
    expect((await made(b, quote)).bill_to).toBe(BILL_TO);
  });

  it("test_it_ignores_the_organization_and_contact_the_deal_has_now", async () => {
    const { b, quote } = await setup();
    const elsewhere = b.t.make.organization("Elsewhere Ltd");
    const other = b.t.make.contact("Robin Hale", { email: "robin@elsewhere.example", organization_id: elsewhere });
    b.t.database.prepare("UPDATE deals SET organization_id = ?, main_contact_id = ?").run(elsewhere, other);
    expect((await made(b, quote)).bill_to).toBe(BILL_TO);
  });

  it("test_a_blank_contact_or_email_is_left_out", async () => {
    const b = await billing();
    const contact = b.t.make.contact("Robin Hale");
    const deal = b.t.make.deal("No email", {
      stage: "proposal",
      organization_id: b.organization,
      main_contact_id: contact,
    });
    expect((await made(b, await acceptedQuote(b, deal))).bill_to).toBe("Harbor & Pine\nAttn: Robin Hale");
    const bare = b.t.make.organization("Bare Ltd");
    const bareDeal = b.t.make.deal("Bare", { stage: "proposal", organization_id: bare });
    expect((await made(b, await acceptedQuote(b, bareDeal))).bill_to).toBe("Bare Ltd");
  });
});

describe("its tax", () => {
  it("test_the_tax_is_the_settings_now_and_the_reply_carries_the_quotes", async () => {
    const { b, quote } = await setup();
    expect(quote.tax_rate).toBe("8.875");
    await b.t.patch("/api/settings", { tax_rate: "10" });
    const invoice = await made(b, quote);
    expect((invoice.quote as Body).tax_rate).toBe("8.875");
    expect(invoice.tax_rate).toBe("10");
    expect(invoice.tax_cents).not.toBe(quote.tax_cents);
    await b.t.patch("/api/settings", { tax_rate: "8.875" });
    const again = (await b.t.get(`/api/invoices/${invoice.id}`)).body;
    expect(again.tax_rate).toBe("8.875");
    expect((again.quote as Body).tax_rate).toBe("8.875");
    expect(again.tax_cents).toBe(quote.tax_cents);
  });
});

describe("one invoice only", () => {
  it("test_a_second_request_is_refused_naming_a_draft", async () => {
    const { b, quote } = await setup();
    await made(b, quote);
    expect(refusal(await create(b, quote))).toEqual([409, "QT-0001 already has a draft invoice."]);
  });

  it("test_a_second_request_is_refused_naming_an_issued_or_void_invoice", async () => {
    const { b, quote } = await setup();
    const invoice = await made(b, quote);
    expect((await b.t.post(`/api/invoices/${invoice.id}/issue`)).status).toBe(200);
    expect(refusal(await create(b, quote))).toEqual([409, "QT-0001 already has an invoice, INV-0001."]);
    expect((await b.t.post(`/api/invoices/${invoice.id}/void`)).status).toBe(200);
    expect(refusal(await create(b, quote))).toEqual([409, "QT-0001 already has an invoice, INV-0001."]);
  });

  it("test_two_requests_in_a_row_make_one_invoice_and_one_refusal", async () => {
    const { b, quote } = await setup();
    const codes = [(await create(b, quote)).status, (await create(b, quote)).status];
    expect(codes.sort()).toEqual([201, 409]);
    expect(await forQuote(b, quote)).toHaveLength(1);
  });

  it("test_the_database_itself_refuses_a_second_invoice_from_a_quote", async () => {
    const { b, quote } = await setup();
    const invoice = await made(b, quote);
    expect(() => b.t.make.invoice(dealOf(quote), { quote_id: quote.id })).toThrow();
    expect((invoice.quote as Body).id).toBe(quote.id);
  });
});

describe("only an accepted quote on a won deal", () => {
  it.each(["draft", "sent", "declined"])("test_a_quote_that_isnt_accepted_is_refused (%s)", async (ends) => {
    const b = await billing();
    const line = { product_id: b.products["Pro license"], quantity: 1, unit_price_cents: 4950 };
    let drafted = (await b.t.post("/api/quotes", { deal_id: openDeal(b), lines: [line] })).body;
    if (ends === "sent") drafted = (await b.t.post(`/api/quotes/${drafted.id}/send`)).body;
    if (ends === "declined") drafted = (await b.t.post(`/api/quotes/${drafted.id}/decline`)).body;
    expect(refusal(await create(b, drafted))).toEqual([409, NOT_ACCEPTED]);
  });

  it("test_a_deal_moved_out_of_won_is_refused", async () => {
    const { b, quote } = await setup();
    const stage = (to: string) =>
      b.t.database.prepare("UPDATE deals SET stage = ? WHERE id = ?").run(to, dealOf(quote));
    stage("negotiation");
    expect(refusal(await create(b, quote))).toEqual([409, NOT_WON]);
    stage("won");
    expect((await create(b, quote)).status).toBe(201);
  });

  it("test_a_quote_that_isnt_there_is_a_404", async () => {
    const b = await billing();
    expect((await b.t.post("/api/invoices/from-quote/999")).status).toBe(404);
  });

  it("test_a_refusal_makes_nothing", async () => {
    const b = await billing();
    const drafted = (await b.t.post("/api/quotes", { deal_id: openDeal(b), lines: [] })).body;
    await create(b, drafted);
    expect((await b.t.get("/api/invoices")).body).toEqual([]);
  });
});

describe("the quote is left alone", () => {
  it("test_the_quote_is_unchanged", async () => {
    const { b, quote } = await setup();
    const before = (await b.t.get(`/api/quotes/${quote.id}`)).body;
    await made(b, quote);
    expect((await b.t.get(`/api/quotes/${quote.id}`)).body).toEqual(before);
    expect(row(b.t, "SELECT status FROM quotes WHERE id = ?", quote.id as number).status).toBe("accepted");
  });
});

describe("the link", () => {
  it("test_the_link_is_on_both_replies_and_in_the_list", async () => {
    const { b, quote } = await setup();
    const invoice = await made(b, quote);
    expect(invoice.quote).toEqual({ id: quote.id, number: "QT-0001", tax_label: "Sales tax", tax_rate: "8.875" });
    expect((await b.t.get(`/api/invoices/${invoice.id}`)).body.quote).toEqual(invoice.quote);
    const [listed, ...rest] = await forQuote(b, quote);
    expect(rest).toEqual([]);
    expect([listed.id, listed.quote_id, listed.number, listed.shows_as]).toEqual([invoice.id, quote.id, null, "draft"]);
  });

  it("test_an_invoice_not_made_from_a_quote_has_no_quote", async () => {
    const { b, quote } = await setup();
    const typed = await b.draft();
    expect(typed.quote).toBeNull();
    expect(await forQuote(b, quote)).toEqual([]);
    const rows = (await b.t.get("/api/invoices")).body as unknown as Body[];
    expect(rows.map((each) => each.quote_id)).toEqual([null]);
  });

  it("test_deleting_the_draft_frees_the_quote_and_voiding_does_not", async () => {
    const { b, quote } = await setup();
    const draft = await made(b, quote);
    expect((await b.t.delete(`/api/invoices/${draft.id}`)).status).toBe(204);
    expect(await forQuote(b, quote)).toEqual([]);
    const second = await made(b, quote);
    expect(second.id).not.toBe(draft.id);
    await b.t.post(`/api/invoices/${second.id}/issue`);
    await b.t.post(`/api/invoices/${second.id}/void`);
    expect((await create(b, quote)).status).toBe(409);
  });
});

describe("what a typed draft couldn't have", () => {
  it("test_a_description_too_long_and_a_character_the_fonts_lack_are_copied_whole", async () => {
    const { b, quote } = await setup();
    const long = "x".repeat(1500);
    changeQuoteLines(b, quote, long);
    const invoice = await made(b, quote);
    expect((invoice.lines as Body[]).map((line) => line.description)).toEqual([long, long, long]);
    for (const reply of [
      await b.t.patch(`/api/invoices/${invoice.id}`, { bill_to: invoice.bill_to }),
      await b.t.post(`/api/invoices/${invoice.id}/issue`),
    ]) {
      expect(reply.status, JSON.stringify(reply.body)).toBe(422);
      expect((reply.body.fields as Body)["lines.0.description"]).toBe(
        "Keep the description to 1,000 characters or fewer",
      );
    }
  });

  it("test_a_character_the_fonts_lack_is_copied_and_then_refused_on_a_save", async () => {
    const { b, quote } = await setup();
    changeQuoteLines(b, quote, "Launch \u{1f680}");
    const invoice = await made(b, quote);
    expect((invoice.lines as Body[])[0].description).toBe("Launch \u{1f680}");
    const reply = await b.t.post(`/api/invoices/${invoice.id}/issue`);
    expect(reply.status).toBe(422);
    expect(Object.keys(reply.body.fields as Body)).toContain("lines.0.description");
  });

  it("test_after_the_field_is_fixed_it_issues_and_posts_to_the_books", async () => {
    const { b, quote } = await setup();
    changeQuoteLines(b, quote, "x".repeat(1500));
    const invoice = await made(b, quote);
    const fixed = (invoice.lines as Body[]).map((line) => ({ id: line.id, description: "Short" }));
    const issued = await b.t.post(`/api/invoices/${invoice.id}/issue`, { lines: fixed });
    expect(issued.status, JSON.stringify(issued.body)).toBe(200);
    const entries = row(b.t, "SELECT COUNT(*) AS n FROM journal_entries WHERE kind = 'invoice'").n;
    expect(entries).toBe(1);
    expect(count(b.t, "journal_entries")).toBeGreaterThanOrEqual(1);
  });

  it("test_issuing_gives_it_a_number_and_dates_and_keeps_the_link", async () => {
    const { b, quote } = await setup();
    const invoice = await made(b, quote);
    const issued = (await b.t.post(`/api/invoices/${invoice.id}/issue`)).body;
    expect([issued.number, issued.status]).toEqual(["INV-0001", "issued"]);
    expect(issued.issue_date).toBe(TODAY);
    expect(issued.due_date).not.toBeNull();
    expect((issued.company as Body).name).toBe("Plainsong Systems");
    expect((issued.quote as Body).number).toBe("QT-0001");
    expect(asWritten(issued.lines)).toEqual(asWritten(quote.lines));
    const [listed] = await forQuote(b, quote);
    expect(listed.number).toBe("INV-0001");
  });
});
