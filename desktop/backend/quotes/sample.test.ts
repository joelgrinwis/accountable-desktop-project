import { describe, expect, it } from "vitest";

import { USER } from "../app.js";
import { take } from "../company/documents.js";
import { count, dayOf, DAYS, firstMove, monthsBack, seededOn, type Row, type Seeded } from "../sample-data/testing.js";

// The sample quotes (built from the sample products, each deal's story), for each of the days the data is seeded on.

const COMPANY = {
  company_name: "Plainsong Systems",
  email: "accounts@plainsong.example",
  tax_label: "Sales tax",
  tax_rate: 8875,
};

function linesByQuote(seeded: Seeded): Map<number, Row[]> {
  const found = new Map<number, Row[]>();
  for (const row of [...seeded.rows("quote_lines")].sort((a, b) => a.position - b.position)) {
    found.set(row.quote_id, [...(found.get(row.quote_id) ?? []), row]);
  }
  return found;
}

const shownStatus = (quote: Row, today: string) =>
  quote.status === "sent" && quote.valid_until < today ? "expired" : quote.status;

describe.each(DAYS)("the sample quotes, seeded on %s", (day) => {
  const seeded = seededOn(day);
  const quotes = seeded.rows("quotes");
  const deals = seeded.rows("deals");

  it("test_the_amounts", () => {
    expect(seeded.rows("organizations")).toHaveLength(30);
    expect(seeded.rows("contacts")).toHaveLength(75);
    expect(deals).toHaveLength(80);
    expect(seeded.rows("activities")).toHaveLength(300);
    expect(seeded.rows("products")).toHaveLength(12);
    expect(quotes).toHaveLength(40);
    expect(seeded.rows("bills")).toHaveLength(85);
  });

  it("test_the_quotes_are_built_from_the_sample_products_with_some_prices_changed_by_hand", () => {
    const product = new Map(seeded.rows("products").map((row) => [row.id, row]));
    const lines = linesByQuote(seeded);
    const every = seeded.rows("quote_lines");
    expect(every.every((line) => line.name === product.get(line.product_id)!.name)).toBe(true);
    expect(every.every((line) => product.get(line.product_id)!.active)).toBe(true);
    expect(quotes.filter((quote) => lines.get(quote.id)!.length >= 3).length).toBeGreaterThanOrEqual(30);
    const byHand = every.filter(
      (line) => line.unit_price_cents !== product.get(line.product_id)!.unit_price_cents,
    ).length;
    expect(byHand).toBeGreaterThanOrEqual(10);
    expect(byHand).toBeLessThanOrEqual(Math.floor(every.length / 2));
  });

  it("test_each_quotes_subtotal_adds_up_its_lines", () => {
    const lines = linesByQuote(seeded);
    for (const quote of quotes) {
      const sum = lines.get(quote.id)!.reduce((total, line) => total + line.quantity * line.unit_price_cents, 0);
      expect(quote.subtotal_cents).toBe(sum);
    }
  });

  it("test_the_statuses_fill_the_quotes_figures", () => {
    expect(count(quotes, (quote) => shownStatus(quote, day))).toEqual({
      draft: 8,
      sent: 13,
      expired: 2,
      accepted: 15,
      declined: 2,
    });
  });

  it("test_every_deal_in_proposal_and_negotiation_has_a_draft_or_a_sent_quote", () => {
    const waiting = new Set(
      quotes.filter((quote) => ["draft", "sent"].includes(quote.status)).map((quote) => quote.deal_id),
    );
    for (const deal of deals) {
      if (["proposal", "negotiation"].includes(deal.stage)) expect(waiting.has(deal.id), deal.name).toBe(true);
      else if (deal.stage !== "won")
        expect(
          quotes.every((quote) => quote.deal_id !== deal.id),
          deal.name,
        ).toBe(true);
    }
  });

  it("test_a_declined_quote_has_a_newer_one_on_its_deal", () => {
    const declined = quotes.filter((quote) => quote.status === "declined");
    expect(declined.length).toBeGreaterThan(0);
    for (const quote of declined) {
      const newer = quotes.filter((other) => other.deal_id === quote.deal_id && other.id > quote.id);
      expect(newer.length, quote.number).toBeGreaterThan(0);
      expect(["draft", "sent"], quote.number).toContain(newer[0]!.status);
      expect(quote.decided_on).toBe(newer[0]!.quote_date);
    }
  });

  it("test_every_deal_won_lately_has_one_accepted_quote_worth_its_value", () => {
    // Won this month or in the two before, accepted on the close date by whoever moved the deal to Won.
    const lately = new Set(monthsBack(day, 3));
    const accepted = new Map(
      quotes.filter((quote) => quote.status === "accepted").map((quote) => [quote.deal_id, quote]),
    );
    const wonLately = deals.filter((deal) => deal.stage === "won" && lately.has(deal.close_date.slice(0, 7)));
    expect(new Set(accepted.keys())).toEqual(new Set(wonLately.map((deal) => deal.id)));
    expect(quotes.filter((quote) => quote.status === "accepted")).toHaveLength(wonLately.length);
    for (const deal of wonLately) {
      const quote = accepted.get(deal.id)!;
      const won = firstMove(seeded, deal.id, "won");
      expect(quote.subtotal_cents, deal.name).toBe(deal.value * 100);
      expect(quote.sent_on < deal.close_date, deal.name).toBe(true);
      expect(deal.close_date, deal.name).toBe(quote.decided_on);
      expect([quote.updated_by, quote.updated_at], deal.name).toEqual([won.created_by, won.changed_at]);
    }
  });

  it("test_every_quote_is_dated_after_its_deal_reached_proposal_and_never_after_today", () => {
    for (const quote of quotes) {
      const reached = dayOf(firstMove(seeded, quote.deal_id, "proposal").changed_at);
      expect(reached < quote.quote_date && quote.quote_date <= day, quote.number).toBe(true);
      expect(quote.quote_date <= quote.valid_until, quote.number).toBe(true);
      for (const each of [quote.sent_on, quote.decided_on]) {
        expect(each === null || (quote.quote_date <= each && each <= day), quote.number).toBe(true);
      }
    }
  });

  it("test_the_numbers_follow_the_order_the_quotes_were_made_and_the_next_carries_on", () => {
    const made = [...quotes].sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));
    expect(made.map((quote) => quote.number)).toEqual(
      Array.from({ length: 40 }, (_, index) => `QT-${String(index + 1).padStart(4, "0")}`),
    );
    const dates = made.map((quote) => quote.quote_date);
    expect(dates).toEqual([...dates].sort());
    // The next number taken carries on from the last one.
    expect(take(seeded.database, "quote").number).toBe("QT-0041");
  });

  it("test_each_quote_that_isnt_a_draft_keeps_the_sample_companys_details_and_its_deals", () => {
    const organization = new Map(seeded.rows("organizations").map((row) => [row.id, row.name]));
    const contact = new Map(seeded.rows("contacts").map((row) => [row.id, row]));
    const deal = new Map(deals.map((row) => [row.id, row]));
    for (const quote of quotes) {
      const fixed = [
        quote.company_name,
        quote.company_email,
        quote.tax_label,
        quote.tax_rate,
        quote.prepared_for_organization,
        quote.prepared_for_contact,
        quote.prepared_for_email,
      ];
      if (quote.status === "draft") {
        expect(new Set(fixed), quote.number).toEqual(new Set([null]));
        continue;
      }
      const on = deal.get(quote.deal_id)!;
      const main = contact.get(on.main_contact_id)!;
      expect(fixed.map(String), quote.number).toEqual(
        [
          COMPANY.company_name,
          COMPANY.email,
          COMPANY.tax_label,
          COMPANY.tax_rate,
          organization.get(on.organization_id),
          main.name,
          main.email,
        ].map(String),
      );
    }
  });

  it("test_some_organizations_have_quotes_on_more_than_one_of_their_deals", () => {
    const organizationOf = new Map(deals.map((row) => [row.id, row.organization_id]));
    const quoted = [...new Set(quotes.map((quote) => quote.deal_id))];
    const perOrganization = count(quoted, (dealId) => String(organizationOf.get(dealId)));
    expect(Object.values(perOrganization).filter((each) => each >= 2).length).toBeGreaterThanOrEqual(3);
  });

  it("test_a_quotes_lines_were_added_with_it", () => {
    const added = new Map(quotes.map((quote) => [quote.id, quote.created_at]));
    for (const line of seeded.rows("quote_lines")) {
      expect(line.created_at).toBe(line.updated_at);
      expect(line.created_at).toBe(added.get(line.quote_id));
    }
  });

  it("test_every_quote_is_put_down_to_the_one_user", () => {
    expect(quotes.every((quote) => quote.created_by === USER.id && quote.updated_by === USER.id)).toBe(true);
  });
});
