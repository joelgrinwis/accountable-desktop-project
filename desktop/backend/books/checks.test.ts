/**
 * The four checks on the books, read from the rows and never through the code that posts, so a mistake in the
 * posting can't hide from them. The checks themselves are in testing.ts.
 */
import { describe, expect, it } from "vitest";

import { addDays, insert } from "../common.js";
import { billing, emptyApp, NOW_TEXT, TODAY, type Billing, type Body } from "../area-testing.js";
import { get } from "../sql.js";
import { fillSample } from "../sample.js";
import { storedTime } from "../days.js";
import {
  everyEntryBalances,
  hold as holdChecks,
  makeBill,
  payableIsWhatUnpaidBillsTotal,
  receivableIsWhatIssuedInvoicesStillOwe,
  theBooksBalance,
} from "./testing.js";

const hold = (b: Billing) => holdChecks(b.t.database);

describe("the four checks", () => {
  it("test_the_checks_hold_on_the_sample_data", () => {
    const t = emptyApp();
    fillSample(t.database, t.clock);
    holdChecks(t.database);
    const entries = get<{ n: number }>(t.database, "SELECT COUNT(*) AS n FROM journal_entries")!.n;
    expect(entries).toBeGreaterThan(100);
  });

  it("test_the_first_three_checks_fail_when_their_rule_is_broken", () => {
    const { database } = emptyApp();
    const at = storedTime(new Date(NOW_TEXT));
    const id = insert(database, "journal_entries", {
      entry_date: TODAY,
      kind: "bill",
      source_id: 1,
      event: "x",
      link: "/",
      created_at: at,
    });
    insert(database, "journal_lines", {
      entry_id: id,
      account: "receivable",
      debit_cents: 5,
      credit_cents: 0,
      created_at: at,
    });
    for (const check of [everyEntryBalances, theBooksBalance, receivableIsWhatIssuedInvoicesStillOwe]) {
      expect(() => check(database)).toThrow();
    }
  });

  it("test_the_payable_check_fails_for_an_unpaid_bill_with_no_entry", () => {
    const t = emptyApp();
    makeBill(t, t.make.organization());
    expect(() => payableIsWhatUnpaidBillsTotal(t.database)).toThrow();
  });
});

// One scenario: every kind of change, one after another, with the four checks after each.

async function anInvoiceOn(b: Billing, taxRate: string, on: string): Promise<Body> {
  expect((await b.t.patch("/api/settings", { tax_rate: taxRate })).status).toBe(200);
  hold(b);
  const invoice = await b.issued([b.line("Annual support plan")], { on });
  hold(b);
  return invoice;
}

const bill = (supplier: number, values: Body = {}): Body => ({
  organization_id: supplier,
  bill_number: "B-1",
  bill_date: "2026-10-01",
  amount_cents: 124000,
  tax_cents: 11005,
  category: "software",
  ...values,
});

describe("after every kind of change", () => {
  it("test_the_checks_hold_after_every_kind_of_invoice_and_payment_change", async () => {
    const b = await billing();
    const taxed = await anInvoiceOn(b, "8.875", addDays(TODAY, -5));
    const untaxed = await anInvoiceOn(b, "0", addDays(TODAY, -3));
    const payment = ((await b.pay(taxed, 100000, addDays(TODAY, -4))).payments as Body[])[0]!;
    hold(b);
    await b.pay(taxed, (taxed.total_cents as number) - 100000, addDays(TODAY, -2));
    hold(b);
    expect((await b.t.delete(`/api/invoices/${taxed.id}/payments/${payment.id}`)).status).toBe(200);
    hold(b);
    expect((await b.t.post(`/api/invoices/${untaxed.id}/void`, {})).status).toBe(200);
    hold(b);
    const draft = await b.draft();
    expect((await b.t.delete(`/api/invoices/${draft.id}`)).status).toBe(204);
    hold(b);
  });

  it("test_the_checks_hold_after_every_kind_of_bill_change", async () => {
    const b = await billing();
    const supplier = b.organization;
    const unpaid = (await b.t.post("/api/bills", bill(supplier))).body.id;
    hold(b);
    const paid = (await b.t.post("/api/bills", bill(supplier, { bill_number: "B-2", paid_on: "2026-10-05" }))).body.id;
    hold(b);
    const changes: [unknown, Body][] = [
      [unpaid, { amount_cents: 150000 }],
      [unpaid, { tax_cents: 0 }],
      [unpaid, { category: "travel" }],
      [unpaid, { bill_date: "2026-09-20", due_date: "2026-10-20" }],
      [unpaid, { paid_on: "2026-10-10" }],
      [unpaid, { paid_on: null }],
      [unpaid, { paid_on: "2026-10-10" }],
      [unpaid, { amount_cents: 99900 }],
      [paid, { paid_on: "2026-10-08" }],
      [paid, { tax_cents: 5 }],
      [paid, { category: "office", bill_date: "2026-10-02" }],
      [paid, { paid_on: null }],
      [paid, { paid_on: "2026-10-09" }],
      [paid, { notes: "Only a note", bill_number: "B-2b", due_date: "2026-11-15" }],
    ];
    for (const [billId, change] of changes) {
      const reply = await b.t.patch(`/api/bills/${billId}`, change);
      expect(reply.status, JSON.stringify(change)).toBe(200);
      hold(b);
    }
    expect((await b.t.delete(`/api/bills/${unpaid}`)).status).toBe(204);
    hold(b);
    expect((await b.t.delete(`/api/bills/${paid}`)).status).toBe(204);
    hold(b);
  });

  it("test_the_checks_hold_after_every_kind_of_opening_balance_change", async () => {
    const b = await billing();
    const saves: Body[] = [
      { opening_balance_cents: 500000, opening_balance_on: "2026-01-01" },
      { opening_balance_cents: 750000 },
      { opening_balance_on: "2026-02-01" },
      { opening_balance_cents: -120000 },
      { opening_balance_cents: 0 },
      { opening_balance_cents: null, opening_balance_on: null },
      { company_name: "Plainsong Systems Ltd" },
    ];
    for (const save of saves) {
      expect((await b.t.patch("/api/settings", save)).status, JSON.stringify(save)).toBe(200);
      hold(b);
    }
  });
});
