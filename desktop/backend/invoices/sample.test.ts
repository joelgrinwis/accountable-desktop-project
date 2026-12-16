import { describe, expect, it } from "vitest";

import { USER } from "../app.js";
import { totals } from "../company/tax.js";
import { addDays } from "../common.js";
import {
  count,
  dayOf,
  DAYS,
  firstMove,
  monthOf,
  monthsBack,
  seededOn,
  type Row,
  type Seeded,
} from "../sample-data/testing.js";
import { GROUPS, lateGroup, showsAs } from "./figures.js";

// The sample invoices and payments, and the one story each recent win tells: its accepted quote, its invoice and the dashboard.

function paidOn(seeded: Seeded): Map<number, number> {
  const paid = new Map<number, number>();
  for (const payment of seeded.rows("payments"))
    paid.set(payment.invoice_id, (paid.get(payment.invoice_id) ?? 0) + payment.amount_cents);
  return paid;
}

function shown(seeded: Seeded): Record<string, number> {
  const paid = paidOn(seeded);
  return count(seeded.rows("invoices"), (row) =>
    showsAs(row.status, row.total_cents, paid.get(row.id) ?? 0, row.due_date, seeded.today),
  );
}

/** Each quote's or invoice's lines in order, as what they bill: product, name, description, quantity and price. */
function linesOf(rows: Row[], owner: string): Map<number, unknown[][]> {
  const found = new Map<number, unknown[][]>();
  for (const row of [...rows].sort((a, b) => a.position - b.position)) {
    const line = [row.product_id, row.name, row.description, row.quantity, row.unit_price_cents];
    found.set(row[owner], [...(found.get(row[owner]) ?? []), line]);
  }
  return found;
}

describe.each(DAYS)("the sample invoices, seeded on %s", (day) => {
  const seeded = seededOn(day);
  const invoices = seeded.rows("invoices");
  const payments = seeded.rows("payments");
  const deals = seeded.rows("deals");
  const dealOf = new Map(deals.map((deal) => [deal.id, deal]));

  it("test_one_invoice_for_each_win_of_the_last_12_months_and_a_void_one_invoiced_again", () => {
    const first = `${monthsBack(day, 12).at(-1)}-01`;
    const wins = new Set(
      deals
        .filter((deal) => deal.stage === "won" && first <= deal.close_date && deal.close_date <= day)
        .map((deal) => deal.id),
    );
    const invoiced = count(invoices, (row) => String(row.deal_id));
    expect(new Set(Object.keys(invoiced).map(Number))).toEqual(wins);
    expect(wins.size).toBe(32);
    expect(invoices).toHaveLength(33);
    const twice = Object.entries(invoiced).filter(([, times]) => times === 2);
    expect(twice).toHaveLength(1);
    const statuses = invoices
      .filter((row) => String(row.deal_id) === twice[0]![0])
      .map((row) => row.status)
      .sort();
    expect(statuses).toEqual(["issued", "void"]);
  });

  it("test_every_status_with_most_paid", () => {
    const counts = shown(seeded);
    expect(counts.draft).toBeGreaterThanOrEqual(2);
    expect(counts.void).toBe(1);
    expect(counts.overdue).toBeGreaterThanOrEqual(4);
    expect(counts.part_paid).toBeGreaterThanOrEqual(2);
    expect(counts.part_paid).toBeLessThanOrEqual(4);
    expect(counts.issued).toBeGreaterThanOrEqual(2);
    expect(counts.paid).toBeGreaterThan(invoices.length / 2);
  });

  it("test_two_organizations_overdue_in_each_group_of_how_late", () => {
    const paid = paidOn(seeded);
    const groups = Object.fromEntries(GROUPS.map((group) => [group, new Set<number>()]));
    for (const row of invoices) {
      if (row.status === "issued" && row.total_cents > (paid.get(row.id) ?? 0)) {
        groups[lateGroup(row.due_date, day)]!.add(row.organization_id);
      }
    }
    for (const [group, owing] of Object.entries(groups)) expect(owing.size, group).toBeGreaterThanOrEqual(2);
    const overduePartPaid = invoices.filter(
      (row) =>
        row.status === "issued" &&
        row.due_date < day &&
        (paid.get(row.id) ?? 0) > 0 &&
        (paid.get(row.id) ?? 0) < row.total_cents,
    );
    expect(overduePartPaid.length).toBeGreaterThanOrEqual(2);
  });

  it.each(["customers", "suppliers"])(
    "test_both_aged_balances_views_have_two_organizations_in_every_part_and_several_in_more_than_one (%s)",
    async (view) => {
      const { rows } = (await seeded.get(`/api/aged-balances/${view}`)) as unknown as {
        rows: { parts: { key: string; count: number }[] }[];
      };
      for (const part of GROUPS) {
        const holding = rows.filter((row) => row.parts.find((each) => each.key === part)!.count > 0);
        expect(holding.length, part).toBeGreaterThanOrEqual(2);
      }
      const several = rows.filter((row) => row.parts.filter((each) => each.count > 0).length > 1);
      expect(several.length).toBeGreaterThanOrEqual(2);
    },
  );

  it("test_a_payment_in_each_of_the_12_months_none_in_the_future_and_none_before_issue", () => {
    const paidMonths = new Set(payments.map((payment) => monthOf(payment.paid_on)));
    for (const month of monthsBack(day, 12)) expect(paidMonths.has(month), month).toBe(true);
    const issued = new Map(invoices.map((row) => [row.id, row.issue_date]));
    for (const payment of payments) {
      expect(issued.get(payment.invoice_id) <= payment.paid_on && payment.paid_on <= day).toBe(true);
    }
    expect(payments.some((payment) => payment.paid_on === day)).toBe(true);
    expect(payments.length).toBeGreaterThanOrEqual(30);
    expect(payments.length).toBeLessThanOrEqual(45);
  });

  it("test_payments_by_each_method_some_with_a_reference_and_none_overpaying", () => {
    expect(new Set(payments.map((payment) => payment.method))).toEqual(new Set(["bank_transfer", "card", "check"]));
    const share = payments.filter((payment) => payment.reference).length / payments.length;
    expect(share).toBeGreaterThan(0.3);
    expect(share).toBeLessThan(0.7);
    const totalsById = new Map(invoices.map((row) => [row.id, row.total_cents]));
    for (const [invoiceId, cents] of paidOn(seeded)) expect(cents).toBeLessThanOrEqual(totalsById.get(invoiceId));
  });

  it("test_drafts_only_on_this_months_wins", () => {
    const drafts = invoices.filter((row) => row.status === "draft");
    expect(drafts.length).toBeGreaterThanOrEqual(2);
    expect(drafts.length).toBeLessThanOrEqual(3);
    for (const draft of drafts) {
      expect(monthOf(dealOf.get(draft.deal_id)!.close_date)).toBe(monthOf(day));
      expect([draft.number, draft.issue_date, draft.organization_id]).toEqual([null, null, null]);
    }
  });

  it("test_each_invoice_adds_up_to_its_deals_value", () => {
    const lines = seeded.rows("invoice_lines");
    for (const row of invoices) {
      const mine = lines.filter((line) => line.invoice_id === row.id);
      expect(mine.length).toBeGreaterThanOrEqual(2);
      expect(mine.length).toBeLessThanOrEqual(4);
      expect(mine.every((line) => line.unit_price_cents > 0)).toBe(true);
      const sums = totals(mine as { quantity: number; unit_price_cents: number }[], 8875);
      expect(sums.subtotal_cents).toBe(dealOf.get(row.deal_id)!.value * 100);
      if (row.status !== "draft") {
        expect([row.subtotal_cents, row.tax_cents, row.total_cents]).toEqual([
          sums.subtotal_cents,
          sums.tax_cents,
          sums.total_cents,
        ]);
        expect(row.due_date).toBe(addDays(row.issue_date, 30));
        expect(row.company_name).toBe("Plainsong Systems");
      }
    }
  });

  it("test_lines_come_from_the_sample_products", () => {
    const names = new Map(
      seeded
        .rows("products")
        .filter((product) => product.active)
        .map((product) => [product.id, product.name]),
    );
    for (const line of seeded.rows("invoice_lines")) expect(names.get(line.product_id)).toBe(line.name);
  });

  it("test_numbers_go_in_issue_order_from_inv_0001", () => {
    const issued = invoices.filter((row) => row.number).sort((a, b) => (a.number < b.number ? -1 : 1));
    expect(issued).toHaveLength(invoices.length - invoices.filter((row) => row.status === "draft").length);
    expect(issued.map((row) => row.number)).toEqual(
      issued.map((_, index) => `INV-${String(index + 1).padStart(4, "0")}`),
    );
    expect(issued.map((row) => row.issue_date)).toEqual(issued.map((row) => row.issue_date).sort());
  });

  it("test_every_invoice_and_payment_is_put_down_to_a_teammate", () => {
    // There is one user now, so each is put down to that user.
    for (const row of invoices) {
      expect([row.created_by, row.updated_by]).toEqual([USER.id, USER.id]);
      expect(row.created_at <= row.updated_at).toBe(true);
      if (row.status !== "draft") expect(row.issued_by).toBe(USER.id);
    }
    for (const payment of payments) expect(payment.created_by).toBe(USER.id);
    const voided = invoices.filter((row) => row.status === "void");
    expect(voided).toHaveLength(1);
    expect(voided[0]!.voided_by).toBe(USER.id);
    expect(voided[0]!.voided_at).not.toBeNull();
  });

  it("test_each_win_with_an_accepted_quote_is_invoiced_with_the_quotes_lines", () => {
    const quoted = linesOf(seeded.rows("quote_lines"), "quote_id");
    const invoiced = linesOf(seeded.rows("invoice_lines"), "invoice_id");
    const accepted = new Map(
      seeded
        .rows("quotes")
        .filter((quote) => quote.status === "accepted")
        .map((quote) => [quote.deal_id, quote]),
    );
    const onAccepted = invoices.filter((row) => accepted.has(row.deal_id));
    expect(new Set(onAccepted.map((row) => row.deal_id))).toEqual(new Set(accepted.keys()));
    for (const row of onAccepted) {
      expect(invoiced.get(row.id), accepted.get(row.deal_id)!.number).toEqual(
        quoted.get(accepted.get(row.deal_id)!.id),
      );
    }
  });

  it("test_an_invoice_is_added_on_its_day_after_its_deal_was_won_and_its_quote_accepted", () => {
    const accepted = new Map(
      seeded
        .rows("quotes")
        .filter((quote) => quote.status === "accepted")
        .map((quote) => [quote.deal_id, quote.updated_at]),
    );
    for (const row of invoices) {
      const won = firstMove(seeded, row.deal_id, "won").changed_at;
      expect(accepted.get(row.deal_id) ?? won, row.number).toBe(won);
      expect(won < row.created_at, row.number).toBe(true);
      expect(dayOf(row.created_at), row.number).toBe(row.issue_date ?? dealOf.get(row.deal_id)!.close_date);
    }
  });

  it("test_the_dashboard_agrees_with_the_invoices_and_the_accepted_quotes", async () => {
    // Each month's revenue and deals won are what the wins were invoiced for, and in the last three months what their
    // quotes accepted. What customers owe and what they've paid add up to what was issued.
    const closed = new Map(deals.map((deal) => [deal.id, monthOf(deal.close_date)]));
    const invoiced = linesOf(seeded.rows("invoice_lines"), "invoice_id");
    const billed: Record<string, number> = {};
    const invoicesWon: Record<string, number> = {};
    for (const row of invoices) {
      if (row.status === "void") continue;
      const month = closed.get(row.deal_id)!;
      const sum = invoiced.get(row.id)!.reduce((total, line) => total + (line[3] as number) * (line[4] as number), 0);
      billed[month] = (billed[month] ?? 0) + sum;
      invoicesWon[month] = (invoicesWon[month] ?? 0) + 1;
    }
    const accepted: Record<string, number> = {};
    for (const quote of seeded.rows("quotes")) {
      if (quote.status === "accepted")
        accepted[closed.get(quote.deal_id)!] = (accepted[closed.get(quote.deal_id)!] ?? 0) + quote.subtotal_cents;
    }

    const dashboard = (await seeded.get("/api/dashboard")) as unknown as {
      months: { month: string; revenue: number; deals: number }[];
      funnel: { value: number }[];
    };
    const lately = new Set(monthsBack(day, 3));
    for (const month of dashboard.months) {
      expect([month.revenue * 100, month.deals], month.month).toEqual([
        billed[month.month] ?? 0,
        invoicesWon[month.month] ?? 0,
      ]);
      expect(accepted[month.month] ?? 0, month.month).toBe(lately.has(month.month) ? month.revenue * 100 : 0);
    }

    const money = (await seeded.get("/api/invoices/money")) as unknown as {
      owed: { cents: string };
      payments: { cents: string }[];
    };
    const issued = invoices.filter((row) => row.status === "issued").reduce((sum, row) => sum + row.total_cents, 0);
    const paid = money.payments.reduce((sum, month) => sum + Number(month.cents), 0);
    expect(Number(money.owed.cents) + paid).toBe(issued);
  });

  it("test_each_accepted_quote_is_linked_to_the_first_invoice_on_its_deal_and_no_other_invoice_is_linked", () => {
    // The invoice made from the quote. A deal invoiced twice has the quote on the first, which was voided.
    const accepted = new Map(
      seeded
        .rows("quotes")
        .filter((quote) => quote.status === "accepted")
        .map((quote) => [quote.id, quote]),
    );
    const linked = new Map(invoices.filter((row) => row.quote_id !== null).map((row) => [row.quote_id, row]));
    expect(invoices.filter((row) => row.quote_id !== null)).toHaveLength(linked.size);
    expect(new Set(linked.keys())).toEqual(new Set(accepted.keys()));
    expect(accepted.size).toBeGreaterThan(0);
    for (const [quoteId, row] of linked) {
      const first = Math.min(...invoices.filter((other) => other.deal_id === row.deal_id).map((other) => other.id));
      expect([row.deal_id, row.id], accepted.get(quoteId)!.number).toEqual([accepted.get(quoteId)!.deal_id, first]);
    }
  });
});
