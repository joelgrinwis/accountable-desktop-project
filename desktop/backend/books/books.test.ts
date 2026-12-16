import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { USER } from "../app.js";
import { billing, count, emptyApp, row, NOW, type Body, type Billing } from "../area-testing.js";
import { all } from "../sql.js";
import * as post from "./post.js";
import { balanced, breakPosting, hold as holdChecks, journal, seen, swapped, type LineTuple } from "./testing.js";

const TOTAL = 391950; // One annual support plan, $3,600.00, with 8.875% tax.
const SUBTOTAL = 360000;
const TAX = 31950;
const ON = "2026-10-01";

const hold = (b: Billing) => holdChecks(b.t.database);
const since = (b: Billing, start: number) => journal(b.t.database).slice(start);
const entriesOf = (b: Billing) => journal(b.t.database);
const line = (account: string, debit = 0, credit = 0): post.Line => ({ account, debit, credit });

// The core

function entryFor(values: Partial<Parameters<typeof post.post>[1]> & { lines: post.Line[] }) {
  return { on: ON, source: post.billSource(7), event: "bill_added", now: NOW, ...values };
}

describe("the core", () => {
  it("test_a_balanced_entry_is_written_with_its_lines", () => {
    const { database } = emptyApp();
    const lines = [line("expense_other", 500), line("payable", 0, 500)];
    const entryId = post.post(database, entryFor({ lines }));
    const [only] = journal(database);
    expect([only!.id, only!.entry_date, only!.kind, only!.source_id, only!.link]).toEqual([
      entryId,
      ON,
      "bill",
      7,
      "/bills/7",
    ]);
    expect(only!.lines).toEqual(balanced(["expense_other", 500, 0], ["payable", 0, 500]));
  });

  it("test_a_line_of_zero_is_left_out", () => {
    const { database } = emptyApp();
    const lines = [line("receivable", 100), line("revenue", 0, 100), line("tax_payable", 0, 0)];
    post.post(database, entryFor({ lines }));
    expect(journal(database)[0]!.lines.map(([account]) => account)).toEqual(["receivable", "revenue"]);
  });

  it("test_an_entry_with_no_money_in_it_is_not_posted", () => {
    const { database } = emptyApp();
    expect(post.post(database, entryFor({ lines: [line("cash"), line("owners_equity")] }))).toBeNull();
    expect(journal(database)).toEqual([]);
  });

  it("test_an_entry_that_does_not_balance_is_refused_and_writes_nothing", () => {
    const { database } = emptyApp();
    const lines = [line("cash", 100), line("owners_equity", 0, 99)];
    expect(() => post.post(database, entryFor({ lines }))).toThrow();
    expect(journal(database)).toEqual([]);
  });

  it("test_a_reversal_cancels_the_entry_exactly_on_the_same_date", () => {
    const { database } = emptyApp();
    const lines = [line("expense_travel", 700), line("payable", 0, 700)];
    const first = post.post(database, entryFor({ lines, on: "2026-03-09" }));
    const reversal = post.reverse(database, post.billSource(7), { event: "bill_deleted", now: NOW });
    const [original, undone] = journal(database);
    expect([original!.id, undone!.id, undone!.reverses_id]).toEqual([first, reversal, first]);
    expect(undone!.entry_date).toBe("2026-03-09");
    expect([undone!.kind, undone!.source_id, undone!.link, undone!.event]).toEqual([
      "bill",
      7,
      "/bills/7",
      "bill_deleted",
    ]);
    expect(undone!.lines).toEqual(swapped(original!.lines));
  });

  it("test_an_entry_is_reversed_once_and_a_reversal_is_never_reversed", () => {
    const { database } = emptyApp();
    const lines = [line("expense_travel", 700), line("payable", 0, 700)];
    post.post(database, entryFor({ lines }));
    post.reverse(database, post.billSource(7), { event: "bill_deleted", now: NOW });
    expect(post.reverse(database, post.billSource(7), { event: "bill_deleted", now: NOW })).toBeNull();
    expect(journal(database)).toHaveLength(2);
  });

  it("test_nothing_is_reversed_when_the_source_has_no_entry", () => {
    const { database } = emptyApp();
    expect(post.reverse(database, post.billSource(99), { event: "bill_deleted", now: NOW })).toBeNull();
  });
});

// Each event's exact entry

const bill = (supplier: number, values: Body = {}): Body => ({
  organization_id: supplier,
  bill_number: "B-1",
  bill_date: "2026-10-01",
  amount_cents: 124000,
  tax_cents: 11005,
  category: "software",
  ...values,
});

async function addBill(b: Billing, values: Body = {}): Promise<number> {
  const reply = await b.t.post("/api/bills", bill(b.organization, values));
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body.id as number;
}

async function opening(b: Billing, cents: number | null, on: string | null = "2026-01-01") {
  const reply = await b.t.patch("/api/settings", { opening_balance_cents: cents, opening_balance_on: on });
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
}

describe("each event's exact entry", () => {
  it("test_an_issued_invoices_three_lines", async () => {
    const b = await billing();
    const invoice = await b.issued([b.line("Annual support plan")], { on: "2026-10-20" });
    const [entry] = entriesOf(b);
    expect([entry!.event, entry!.kind, entry!.source_id, entry!.entry_date]).toEqual([
      "invoice_issued",
      "invoice",
      invoice.id,
      "2026-10-20",
    ]);
    expect(entry!.link).toBe(`/invoices/${invoice.id}`);
    expect(entry!.created_by).toBe(USER.id);
    expect(entry!.lines).toEqual(balanced(["receivable", TOTAL, 0], ["revenue", 0, SUBTOTAL], ["tax_payable", 0, TAX]));
  });

  it("test_an_untaxed_invoice_has_two_lines", async () => {
    const b = await billing();
    await b.t.patch("/api/settings", { tax_rate: "0" });
    await b.issued([b.line("Annual support plan")]);
    expect(entriesOf(b)[0]!.lines).toEqual(balanced(["receivable", SUBTOTAL, 0], ["revenue", 0, SUBTOTAL]));
  });

  it("test_a_payment_debits_cash_and_credits_receivable_and_opens_its_invoice", async () => {
    const b = await billing();
    const invoice = await b.issued([b.line("Annual support plan")], { on: ON });
    const paid = ((await b.pay(invoice, 150000, "2026-10-12")).payments as Body[])[0]!;
    const entry = entriesOf(b)[1]!;
    expect([entry.event, entry.kind, entry.source_id, entry.entry_date]).toEqual([
      "payment_recorded",
      "payment",
      paid.id,
      "2026-10-12",
    ]);
    expect(entry.link).toBe(`/invoices/${invoice.id}`);
    expect(entry.lines).toEqual(balanced(["cash", 150000, 0], ["receivable", 0, 150000]));
  });

  it.each(["software", "contractors", "travel", "office", "marketing", "other"])(
    "test_a_bill_debits_its_categorys_expense_with_tax_in_it",
    async (category) => {
      const b = await billing();
      const billId = await addBill(b, { category });
      const [entry] = entriesOf(b);
      expect([entry!.event, entry!.kind, entry!.source_id, entry!.entry_date, entry!.link]).toEqual([
        "bill_added",
        "bill",
        billId,
        ON,
        `/bills/${billId}`,
      ]);
      expect(entry!.lines).toEqual(balanced([`expense_${category}`, 135005, 0], ["payable", 0, 135005]));
    },
  );

  it("test_a_bill_added_paid_posts_its_paid_entry_on_the_paid_date", async () => {
    const b = await billing();
    const billId = await addBill(b, { paid_on: "2026-10-09" });
    const [added, paid] = entriesOf(b);
    expect(added!.event).toBe("bill_added");
    expect([paid!.event, paid!.kind, paid!.source_id, paid!.entry_date, paid!.link]).toEqual([
      "bill_paid",
      "bill_payment",
      billId,
      "2026-10-09",
      `/bills/${billId}`,
    ]);
    expect(paid!.lines).toEqual(balanced(["payable", 135005, 0], ["cash", 0, 135005]));
  });

  it("test_marking_a_bill_paid_posts_its_paid_entry", async () => {
    const b = await billing();
    const billId = await addBill(b);
    expect((await b.t.patch(`/api/bills/${billId}`, { paid_on: "2026-10-04" })).status).toBe(200);
    const [, paid] = entriesOf(b);
    expect([paid!.event, paid!.entry_date]).toEqual(["bill_paid", "2026-10-04"]);
  });

  it("test_the_opening_balance_debits_cash_and_credits_owners_equity", async () => {
    const b = await billing();
    await opening(b, 500000);
    const [entry] = entriesOf(b);
    expect([entry!.event, entry!.kind, entry!.source_id, entry!.link, entry!.entry_date]).toEqual([
      "opening_balance_set",
      "opening_balance",
      1,
      "/settings",
      "2026-01-01",
    ]);
    expect(entry!.created_by).toBe(USER.id);
    expect(entry!.lines).toEqual(balanced(["cash", 500000, 0], ["owners_equity", 0, 500000]));
  });

  it("test_an_overdrawn_opening_balance_swaps_the_sides", async () => {
    const b = await billing();
    await opening(b, -120000);
    expect(entriesOf(b)[0]!.lines).toEqual(balanced(["cash", 0, 120000], ["owners_equity", 120000, 0]));
  });

  it("test_an_opening_balance_of_zero_posts_no_entry", async () => {
    const b = await billing();
    await opening(b, 0);
    expect(entriesOf(b)).toEqual([]);
  });
});

// Reversals through the routes

const theBillEntry = (total: number, category = "software"): LineTuple[] => [
  [`expense_${category}`, total, 0],
  ["payable", 0, total],
];
const PAID: LineTuple[] = [
  ["cash", 0, 135005],
  ["payable", 135005, 0],
];

describe("reversals through the routes", () => {
  it("test_voiding_an_invoice_reverses_its_issue_entry_on_the_issue_date", async () => {
    const b = await billing();
    const invoice = await b.issued([b.line("Annual support plan")], { on: "2026-10-20" });
    expect((await b.t.post(`/api/invoices/${invoice.id}/void`, {})).status).toBe(200);
    const [issued, voided] = entriesOf(b);
    expect([voided!.event, voided!.entry_date, voided!.reverses_id]).toEqual([
      "invoice_voided",
      "2026-10-20",
      issued!.id,
    ]);
    expect(voided!.lines).toEqual(swapped(issued!.lines));
  });

  it("test_deleting_a_payment_reverses_its_entry", async () => {
    const b = await billing();
    const invoice = await b.issued([b.line("Annual support plan")], { on: ON });
    const paid = ((await b.pay(invoice, 150000, "2026-10-12")).payments as Body[])[0]!;
    expect((await b.t.delete(`/api/invoices/${invoice.id}/payments/${paid.id}`)).status).toBe(200);
    const [, payment, reversal] = entriesOf(b);
    expect([reversal!.event, reversal!.entry_date, reversal!.reverses_id]).toEqual([
      "payment_deleted",
      "2026-10-12",
      payment!.id,
    ]);
    expect(reversal!.lines).toEqual(swapped(payment!.lines));
  });

  it("test_marking_a_bill_unpaid_reverses_its_paid_entry_and_the_undo_posts_a_new_one_on_the_old_date", async () => {
    const b = await billing();
    const billId = await addBill(b, { paid_on: "2026-10-09" });
    expect((await b.t.patch(`/api/bills/${billId}`, { paid_on: null })).status).toBe(200);
    const [, paid, unpaid] = entriesOf(b);
    expect([unpaid!.event, unpaid!.entry_date, unpaid!.reverses_id]).toEqual(["bill_unpaid", "2026-10-09", paid!.id]);
    expect((await b.t.patch(`/api/bills/${billId}`, { paid_on: "2026-10-09" })).status).toBe(200);
    const again = entriesOf(b).at(-1)!;
    expect([again.event, again.entry_date, again.lines, again.reverses_id]).toEqual([
      "bill_paid",
      "2026-10-09",
      paid!.lines,
      null,
    ]);
  });

  it("test_deleting_an_unpaid_bill_reverses_its_entry", async () => {
    const b = await billing();
    const billId = await addBill(b);
    expect((await b.t.delete(`/api/bills/${billId}`)).status).toBe(204);
    const [added, deleted] = entriesOf(b);
    expect([deleted!.event, deleted!.reverses_id, deleted!.lines]).toEqual([
      "bill_deleted",
      added!.id,
      swapped(added!.lines),
    ]);
  });

  it("test_deleting_a_paid_bill_reverses_both_entries_and_the_links_stay", async () => {
    const b = await billing();
    const billId = await addBill(b, { paid_on: "2026-10-09" });
    expect((await b.t.delete(`/api/bills/${billId}`)).status).toBe(204);
    const entries = entriesOf(b);
    expect(entries.map((entry) => entry.event)).toEqual(["bill_added", "bill_paid", "bill_deleted", "bill_deleted"]);
    expect(new Set(entries.map((entry) => entry.link))).toEqual(new Set([`/bills/${billId}`]));
    expect(entries.slice(2).map((entry) => entry.reverses_id)).toEqual([entries[0]!.id, entries[1]!.id]);
  });

  it.each([
    [{ amount_cents: 150000 }, theBillEntry(161005), ON],
    [{ tax_cents: 0 }, theBillEntry(124000), ON],
    [{ category: "travel" }, theBillEntry(135005, "travel"), ON],
    [{ bill_date: "2026-09-20", due_date: "2026-10-20" }, theBillEntry(135005), "2026-09-20"],
  ])("test_a_changed_unpaid_bill_is_reversed_and_posted_again", async (change, newLines, newDate) => {
    const b = await billing();
    const billId = await addBill(b);
    const start = entriesOf(b).length;
    expect((await b.t.patch(`/api/bills/${billId}`, change)).status).toBe(200);
    const [reversal, fresh] = since(b, start);
    expect([reversal!.event, reversal!.entry_date, reversal!.lines]).toEqual([
      "bill_changed",
      ON,
      swapped(theBillEntry(135005)),
    ]);
    expect([fresh!.event, fresh!.entry_date, fresh!.lines, fresh!.kind]).toEqual([
      "bill_changed",
      newDate,
      balanced(...newLines),
      "bill",
    ]);
  });

  it("test_changing_a_paid_bills_total_reverses_and_posts_both_entries_again", async () => {
    const b = await billing();
    const billId = await addBill(b, { paid_on: "2026-10-09" });
    const start = entriesOf(b).length;
    expect((await b.t.patch(`/api/bills/${billId}`, { amount_cents: 150000 })).status).toBe(200);
    const found = since(b, start);
    expect(seen(found).map(([event, kind]) => [event, kind])).toEqual([
      ["bill_changed", "bill"],
      ["bill_changed", "bill_payment"],
      ["bill_changed", "bill"],
      ["bill_changed", "bill_payment"],
    ]);
    expect(found[3]!.lines).toEqual(balanced(["cash", 0, 161005], ["payable", 161005, 0]));
    expect(found[3]!.entry_date).toBe("2026-10-09");
  });

  it("test_moving_a_paid_bills_paid_date_reposts_only_the_paid_entry", async () => {
    const b = await billing();
    const billId = await addBill(b, { paid_on: "2026-10-09" });
    const start = entriesOf(b).length;
    expect((await b.t.patch(`/api/bills/${billId}`, { paid_on: "2026-10-12" })).status).toBe(200);
    const [reversal, fresh] = since(b, start);
    expect([reversal!.kind, reversal!.entry_date]).toEqual(["bill_payment", "2026-10-09"]);
    expect([fresh!.kind, fresh!.entry_date, fresh!.lines]).toEqual(["bill_payment", "2026-10-12", balanced(...PAID)]);
  });

  it("test_changing_a_paid_bills_category_leaves_the_paid_entry_alone", async () => {
    const b = await billing();
    const billId = await addBill(b, { paid_on: "2026-10-09" });
    const start = entriesOf(b).length;
    expect((await b.t.patch(`/api/bills/${billId}`, { category: "office" })).status).toBe(200);
    expect(new Set(since(b, start).map((entry) => entry.kind))).toEqual(new Set(["bill"]));
  });

  it("test_changing_the_opening_balances_amount_or_date_reverses_it_and_posts_the_new_one", async () => {
    const b = await billing();
    await opening(b, 500000);
    await opening(b, 750000);
    await opening(b, 750000, "2026-02-01");
    const entries = entriesOf(b);
    expect(entries.map((entry) => entry.event)).toEqual(
      ["opening_balance_set"].concat(Array<string>(4).fill("opening_balance_changed")),
    );
    expect(entries[1]!.reverses_id).toBe(entries[0]!.id);
    expect([entries[2]!.entry_date, entries[2]!.lines]).toEqual([
      "2026-01-01",
      balanced(["cash", 750000, 0], ["owners_equity", 0, 750000]),
    ]);
    expect(entries[4]!.entry_date).toBe("2026-02-01");
  });

  it("test_clearing_the_opening_balance_reverses_it", async () => {
    const b = await billing();
    await opening(b, 500000);
    await opening(b, null, null);
    const [first, cleared] = entriesOf(b);
    expect([cleared!.event, cleared!.reverses_id, cleared!.lines]).toEqual([
      "opening_balance_cleared",
      first!.id,
      swapped(first!.lines),
    ]);
  });
});

// What posts nothing

describe("what posts nothing", () => {
  it("test_a_draft_a_deleted_draft_and_a_quote_post_nothing", async () => {
    const b = await billing();
    const openDeal = b.t.make.deal("Open deal", { organization_id: b.organization, main_contact_id: b.contact });
    const draft = await b.draft();
    expect((await b.t.patch(`/api/invoices/${draft.id}`, { lines: [b.line("Pro license")] })).status).toBe(200);
    expect((await b.t.delete(`/api/invoices/${draft.id}`)).status).toBe(204);
    const quote = await b.t.post("/api/quotes", { deal_id: openDeal });
    expect(quote.status, JSON.stringify(quote.body)).toBe(201);
    expect(entriesOf(b)).toEqual([]);
  });

  it("test_a_bills_notes_due_date_number_and_supplier_post_nothing", async () => {
    const b = await billing();
    const billId = await addBill(b);
    const other = b.t.make.organization("Other supplier");
    const start = entriesOf(b).length;
    const changes = { notes: "Hello", due_date: "2026-11-20", bill_number: "B-9", organization_id: other };
    expect((await b.t.patch(`/api/bills/${billId}`, changes)).status).toBe(200);
    expect(since(b, start)).toEqual([]);
  });

  it("test_a_settings_save_that_leaves_the_opening_balance_posts_nothing", async () => {
    const b = await billing();
    await opening(b, 500000);
    const start = entriesOf(b).length;
    const saved = await b.t.patch("/api/settings", { company_name: "Renamed", opening_balance_cents: 500000 });
    expect(saved.status).toBe(200);
    expect(since(b, start)).toEqual([]);
  });
});

// The same transaction

describe("the same transaction", () => {
  it("test_an_issue_that_cannot_post_leaves_the_invoice_a_draft", async () => {
    const b = await billing();
    const draft = await b.draft();
    breakPosting(b.t.database);
    expect((await b.t.post(`/api/invoices/${draft.id}/issue`, { lines: [b.line("Pro license")] })).status).toBe(500);
    expect(row(b.t, "SELECT status, number FROM invoices")).toEqual({ status: "draft", number: null });
    expect(entriesOf(b)).toEqual([]);
  });

  it("test_a_payment_a_void_and_a_delete_that_cannot_post_change_nothing", async () => {
    const b = await billing();
    const invoice = await b.issued([b.line("Annual support plan")], { on: ON });
    const paid = ((await b.pay(invoice, 150000, ON)).payments as Body[])[0]!;
    const other = await b.issued([b.line("Pro license")], { on: ON });
    const entries = entriesOf(b).length;
    breakPosting(b.t.database);
    expect(
      (
        await b.t.post(`/api/invoices/${invoice.id}/payments`, {
          paid_on: ON,
          amount_cents: 100,
          method: "bank_transfer",
        })
      ).status,
    ).toBe(500);
    expect((await b.t.delete(`/api/invoices/${invoice.id}/payments/${paid.id}`)).status).toBe(500);
    expect((await b.t.post(`/api/invoices/${other.id}/void`, {})).status).toBe(500);
    expect(count(b.t, "payments")).toBe(1);
    expect(new Set(all<{ status: string }>(b.t.database, "SELECT status FROM invoices").map((r) => r.status))).toEqual(
      new Set(["issued"]),
    );
    expect(entriesOf(b)).toHaveLength(entries);
  });

  it("test_a_bills_add_edit_and_delete_that_cannot_post_change_nothing", async () => {
    const b = await billing();
    const billId = await addBill(b);
    const entries = entriesOf(b).length;
    breakPosting(b.t.database);
    expect((await b.t.post("/api/bills", bill(b.organization, { bill_number: "B-2" }))).status).toBe(500);
    expect((await b.t.patch(`/api/bills/${billId}`, { amount_cents: 1 })).status).toBe(500);
    expect((await b.t.delete(`/api/bills/${billId}`)).status).toBe(500);
    expect(all(b.t.database, "SELECT amount_cents FROM bills")).toEqual([{ amount_cents: 124000 }]);
    expect(entriesOf(b)).toHaveLength(entries);
  });

  it("test_a_settings_save_that_cannot_post_leaves_the_settings_alone", async () => {
    const b = await billing();
    breakPosting(b.t.database);
    expect(
      (await b.t.patch("/api/settings", { opening_balance_cents: 500000, opening_balance_on: "2026-01-01" })).status,
    ).toBe(500);
    expect((await b.t.get("/api/settings")).body.opening_balance_cents).toBeNull();
    expect(entriesOf(b)).toEqual([]);
  });

  it("test_a_refused_save_leaves_no_entry", async () => {
    const b = await billing();
    const reply = await b.t.post("/api/bills", bill(b.organization, { paid_on: "2030-01-01" }));
    expect(reply.status).toBe(422);
    expect(entriesOf(b)).toEqual([]);
  });

  it("test_twenty_payments_and_bills_at_once_keep_the_four_checks", async () => {
    const b = await billing();
    const invoice = await b.issued([b.line("Annual support plan")], { on: ON });
    const codes: number[] = [];
    for (let number = 0; number < 10; number++) {
      const reply = await b.t.post(`/api/invoices/${invoice.id}/payments`, {
        paid_on: "2026-10-10",
        amount_cents: 1000,
        method: "card",
      });
      codes.push(reply.status);
    }
    for (let number = 0; number < 10; number++) {
      codes.push((await b.t.post("/api/bills", bill(b.organization, { bill_number: `N-${number}` }))).status);
    }
    expect(codes).toEqual(Array<number>(20).fill(201));
    hold(b);
  });
});

// Who made each change

describe("who made each change", () => {
  it("test_each_entry_is_put_down_to_the_signed_in_person_whatever_the_request_says", async () => {
    const b = await billing();
    await addBill(b, { created_by: "someone-else", updated_by: "someone-else" });
    expect(new Set(entriesOf(b).map((entry) => entry.created_by))).toEqual(new Set([USER.id]));
  });

  it("test_no_function_updates_or_deletes_a_journal_row_but_the_clearing_steps", () => {
    const backend = path.resolve(import.meta.dirname, "..");
    const pattern = /(UPDATE|DELETE\s+FROM)\s+journal_|(update|remove)\(\s*\w+,\s*"journal_/i;
    const found = readdirSync(backend, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts") && !file.endsWith("testing.ts"))
      .filter((file) => pattern.test(readFileSync(path.join(backend, file), "utf8")));
    expect(found).toEqual([]);
  });

  it.each(
    ["POST", "PATCH", "PUT", "DELETE"].flatMap((method) =>
      ["balances", "months", "entries"].map((name) => [method, name] as const),
    ),
  )("test_the_books_have_no_route_that_writes", async (method, name) => {
    const { app } = emptyApp();
    expect((await app.request(method, `/api/books/${name}`, method === "DELETE" ? undefined : {})).status).toBe(404);
  });
});

// The wording (J4)

describe("the wording of each helper's entry", () => {
  const supplied = { user: null, now: NOW } as const;

  it("test_each_helpers_entry_carries_its_description_and_document", () => {
    const { database } = emptyApp();
    post.invoiceIssued(database, {
      invoiceId: 1,
      on: ON,
      subtotalCents: SUBTOTAL,
      taxCents: TAX,
      totalCents: TOTAL,
      number: "INV-0007",
      ...supplied,
    });
    post.paymentRecorded(database, {
      paymentId: 1,
      invoiceId: 1,
      on: ON,
      cents: 1000,
      number: "INV-0007",
      ...supplied,
    });
    post.billAdded(database, {
      billId: 1,
      on: ON,
      totalCents: 500,
      category: "travel",
      billNumber: "4417",
      supplier: "Northwind Software",
      ...supplied,
    });
    post.billPaid(database, { billId: 1, on: ON, totalCents: 500, billNumber: "4417", ...supplied });
    post.openingBalance(database, { on: ON, cents: 100, ...supplied });
    expect(journal(database).map((entry) => [entry.description, entry.document])).toEqual([
      ["Invoice INV-0007 issued", "INV-0007"],
      ["Payment received on INV-0007", "INV-0007"],
      ["Bill 4417 from Northwind Software", "4417"],
      ["Bill 4417 paid", "4417"],
      ["Opening balance set", null],
    ]);
  });

  it("test_a_reversal_copies_the_document_and_has_its_own_events_wording", () => {
    const { database } = emptyApp();
    post.billAdded(database, {
      billId: 1,
      on: ON,
      totalCents: 500,
      category: "travel",
      billNumber: "4417",
      supplier: null,
      ...supplied,
    });
    post.reverse(database, post.billSource(1), { event: "bill_deleted", ...supplied });
    const [original, reversal] = journal(database);
    expect([reversal!.document, reversal!.description]).toEqual(["4417", "Bill 4417 deleted"]);
    expect(original!.description).toBe("Bill 4417");
  });

  it("test_a_reposted_bill_entry_takes_the_new_number_and_matches_its_reversal", () => {
    const { database } = emptyApp();
    const added = { billId: 1, on: ON, category: "travel", ...supplied };
    post.billAdded(database, { ...added, totalCents: 500, billNumber: "4417", supplier: "X" });
    post.reverse(database, post.billSource(1), { event: "bill_changed", ...supplied });
    post.billAdded(database, {
      ...added,
      totalCents: 600,
      billNumber: "4418",
      supplier: null,
      event: "bill_changed",
    });
    const [, reversal, repost] = journal(database);
    expect([reversal!.description, repost!.description]).toEqual(["Bill 4417 changed", "Bill 4418 changed"]);
    expect(repost!.document).toBe("4418");
  });
});
