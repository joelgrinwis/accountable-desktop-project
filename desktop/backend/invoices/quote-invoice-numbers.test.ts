import { describe, expect, it } from "vitest";

import { billing, type Billing, type Body, type Reply } from "../area-testing.js";

// When each kind takes its number, what takes none, how the two counts run side by side, and which prefix a number gets.

function ok(reply: Reply): Body {
  expect([200, 201], JSON.stringify(reply.body)).toContain(reply.status);
  return reply.body;
}

const aLine = (b: Billing, product: keyof Billing["products"] = "Pro license") => ({
  product_id: b.products[product],
  quantity: 1,
  unit_price_cents: 4950,
});
const addQuote = async (b: Billing, deal: number) =>
  ok(await b.t.post("/api/quotes", { deal_id: deal, lines: [aLine(b)] }));
const openDeal = (b: Billing) =>
  b.t.make.deal("Renewal", { stage: "proposal", organization_id: b.organization, main_contact_id: b.contact });

/** Newest first, as the list gives them. */
const quoteNumbers = async (b: Billing) =>
  ((await b.t.get("/api/quotes")).body as unknown as Body[]).map((each) => each.number);
/** Each invoice's number and its place in the order issued, newest first, as the list gives them. */
const invoiceNumbers = async (b: Billing) =>
  ((await b.t.get("/api/invoices")).body as unknown as Body[]).map((each) => [each.number, each.issue_order]);

describe("numbers", () => {
  it("test_a_quote_takes_its_number_on_its_first_save_and_keeps_it", async () => {
    const b = await billing();
    const deal = openDeal(b);
    ok(await b.t.get(`/api/quotes/new/${deal}`));
    const first = await addQuote(b, deal);
    expect(first.number).toBe("QT-0001");

    ok(await b.t.patch(`/api/products/${b.products["Training day"]}`, { active: false }));
    const refused = await b.t.post("/api/quotes", { deal_id: deal, lines: [aLine(b, "Training day")] });
    expect(refused.status).toBe(422);

    const second = await addQuote(b, deal);
    const copy = ok(await b.t.post(`/api/quotes/${first.id}/copy`));
    expect([second.number, copy.number]).toEqual(["QT-0002", "QT-0003"]);

    ok(await b.t.patch(`/api/quotes/${second.id}`, { valid_until: "2026-12-31" }));
    ok(await b.t.post(`/api/quotes/${first.id}/send`));
    ok(await b.t.post(`/api/quotes/${second.id}/decline`));
    const accepted = ok(await b.t.post(`/api/quotes/${first.id}/accept`));
    expect((accepted.quote as Body).number).toBe("QT-0001");
    expect(await quoteNumbers(b)).toEqual(["QT-0003", "QT-0002", "QT-0001"]);
  });

  it("test_an_invoice_takes_its_number_only_when_its_issued_in_the_order_issued", async () => {
    const b = await billing();
    const [firstStarted, secondStarted, deleted] = [await b.draft(), await b.draft(), await b.draft()];
    expect([firstStarted, secondStarted, deleted].map((draft) => draft.number)).toEqual([null, null, null]);

    const refused = await b.t.post(`/api/invoices/${firstStarted.id}/issue`);
    expect(refused.status).toBe(422);
    expect((await b.t.delete(`/api/invoices/${deleted.id}`)).status).toBe(204);

    const issued = ok(await b.t.post(`/api/invoices/${secondStarted.id}/issue`, { lines: [aLine(b)] }));
    expect([issued.number, issued.issue_order]).toEqual(["INV-0001", 1]);
    ok(await b.t.post(`/api/invoices/${firstStarted.id}/issue`, { lines: [aLine(b)] }));
    const later = await b.draft();
    // The list goes by when each draft was started, newest first, so the first started is last.
    const expected = [
      [null, null],
      ["INV-0001", 1],
      ["INV-0002", 2],
    ];
    expect(await invoiceNumbers(b)).toEqual(expected);

    ok(await b.t.post(`/api/invoices/${issued.id}/void`));
    await b.pay(ok(await b.t.get(`/api/invoices/${firstStarted.id}`)), 5389);
    expect(await invoiceNumbers(b)).toEqual(expected);
    expect(ok(await b.t.get(`/api/invoices/${later.id}`)).number).toBeNull();
  });

  it("test_the_two_kinds_count_on_their_own_each_with_its_prefix_as_it_is_when_the_number_is_taken", async () => {
    const b = await billing();
    const deal = openDeal(b);
    expect((await addQuote(b, deal)).number).toBe("QT-0001");
    expect((await b.issued()).number).toBe("INV-0001");
    expect((await addQuote(b, deal)).number).toBe("QT-0002");

    const draft = await b.draft();
    ok(await b.t.patch("/api/settings", { quote_prefix: "Q-", invoice_prefix: "2026-" }));
    expect((await addQuote(b, deal)).number).toBe("Q-0003");
    const issued = ok(await b.t.post(`/api/invoices/${draft.id}/issue`, { lines: [aLine(b)] }));
    expect([issued.number, issued.issue_order]).toEqual(["2026-0002", 2]);

    expect(await quoteNumbers(b)).toEqual(["Q-0003", "QT-0002", "QT-0001"]);
    expect(await invoiceNumbers(b)).toEqual([
      ["2026-0002", 2],
      ["INV-0001", 1],
    ]);
  });
});
