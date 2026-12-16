import { describe, expect, it } from "vitest";

import { USER } from "../app.js";
import { billing, TODAY, type Billing, type Body } from "../area-testing.js";

// Who a quote's changes are put down to, and the deal's timeline when it is accepted.

const ME = { id: USER.id, name: USER.name };

async function sentQuote(b: Billing, deal: number): Promise<Body> {
  const made = await b.t.post("/api/quotes", {
    deal_id: deal,
    lines: [{ product_id: b.products["Pro license"], quantity: 2, unit_price_cents: 4950 }],
  });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  return (await b.t.post(`/api/quotes/${made.body.id}/send`)).body;
}
const openDeal = (b: Billing) =>
  b.t.make.deal("Renewal", { stage: "proposal", organization_id: b.organization, main_contact_id: b.contact });

describe("who", () => {
  it("test_the_timeline_shows_who_accepted", async () => {
    const b = await billing();
    const deal = openDeal(b);
    const sent = await sentQuote(b, deal);
    expect((await b.t.post(`/api/quotes/${sent.id}/accept`)).status).toBe(200);
    const { entries } = (await b.t.get(`/api/deals/${deal}/timeline`)).body as { entries: Body[] };
    expect(entries).toHaveLength(1);
    expect([entries[0]!.kind, entries[0]!.description, (entries[0]!.created_by as Body).name]).toEqual([
      "stage_change",
      "Moved from Proposal to Won",
      USER.name,
    ]);
  });

  it("test_who_added_and_last_changed_a_quote_through_every_change", async () => {
    const b = await billing();
    let quote = (
      await b.t.post("/api/quotes", {
        deal_id: openDeal(b),
        lines: [{ product_id: b.products["Pro license"], quantity: 2, unit_price_cents: 4950 }],
      })
    ).body;
    expect([quote.created_by, quote.updated_by]).toEqual([ME, ME]);
    expect(quote.created_at).toBe(quote.updated_at);

    // The one user changes it three ways, an hour apart, and each is put down to that user at that time.
    for (const [hours, action] of [
      [1, "save"],
      [2, "send"],
      [3, "accept"],
    ] as const) {
      b.t.clock.at = new Date(`${TODAY}T${15 + hours}:00:00Z`);
      if (action === "save") {
        const line = (quote.lines as Body[])[0]!;
        const reply = await b.t.patch(`/api/quotes/${quote.id}`, {
          lines: [{ id: line.id, description: line.description, quantity: 5, unit_price_cents: line.unit_price_cents }],
        });
        quote = reply.body;
      } else {
        const reply = (await b.t.post(`/api/quotes/${quote.id}/${action}`)).body;
        quote = (reply.quote as Body | undefined) ?? reply;
      }
      expect([quote.created_by, quote.updated_by], action).toEqual([ME, ME]);
      expect(quote.updated_at, action).not.toBe(quote.created_at);
    }
  });
});
