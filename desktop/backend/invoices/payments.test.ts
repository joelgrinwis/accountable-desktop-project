import { describe, expect, it } from "vitest";

import { addDays } from "../common.js";
import { billing, fieldsOf, TODAY, type Body } from "../area-testing.js";

const TOTAL = 391950; // One annual support plan, $3,600.00, with 8.875% tax.

async function setup() {
  const b = await billing();
  const invoice = await b.issued([b.line("Annual support plan")], { on: addDays(TODAY, -10) });
  const pay = (values: Body = {}, target: Body = invoice) =>
    b.t.post(`/api/invoices/${target.id}/payments`, {
      paid_on: TODAY,
      amount_cents: 100,
      method: "card",
      ...values,
    });
  return { b, invoice, pay };
}

describe("payments", () => {
  it("test_a_payment_brings_what_is_owed_down", async () => {
    const { pay } = await setup();
    const reply = await pay({ amount_cents: 150000, reference: "Wire 4471", method: "bank_transfer" });
    expect(reply.status).toBe(201);
    const paid = reply.body;
    expect([paid.shows_as, paid.paid_cents, paid.owed_cents]).toEqual(["part_paid", 150000, TOTAL - 150000]);
    const [payment] = paid.payments as Body[];
    expect({
      paid_on: payment.paid_on,
      amount_cents: payment.amount_cents,
      method: payment.method,
      reference: payment.reference,
    }).toEqual({ paid_on: TODAY, amount_cents: 150000, method: "bank_transfer", reference: "Wire 4471" });
  });

  it("test_paying_in_full_makes_it_paid", async () => {
    const { pay } = await setup();
    expect((await pay({ amount_cents: TOTAL })).body.shows_as).toBe("paid");
  });

  it("test_paying_in_two_parts_makes_it_paid", async () => {
    const { pay } = await setup();
    await pay({ amount_cents: TOTAL - 1 });
    const paid = (await pay({ amount_cents: 1 })).body;
    expect([paid.shows_as, paid.owed_cents, (paid.payments as Body[]).length]).toEqual(["paid", 0, 2]);
  });

  it("test_the_largest_invoice_there_can_be_is_paid_in_one_payment", async () => {
    const { b, pay } = await setup();
    expect((await b.t.patch("/api/settings", { tax_rate: "100" })).status).toBe(200);
    const invoice = await b.issued([b.line("Pro license", { quantity: 1_000_000, unit_price_cents: 10 ** 8 })]);
    expect(invoice.owed_cents).toBe(2 * 10 ** 14);
    const reply = await pay({ amount_cents: invoice.owed_cents }, invoice);
    expect([reply.status, reply.body.shows_as]).toEqual([201, "paid"]);
    expect(fieldsOf(await pay({ amount_cents: 1 }, invoice))).toEqual({
      amount_cents: "That's more than the $0.00 still owed",
    });
  });

  it("test_a_cent_more_than_is_owed_is_refused", async () => {
    const { pay } = await setup();
    await pay({ amount_cents: TOTAL - 125000 });
    const reply = await pay({ amount_cents: 125001 });
    expect([reply.status, fieldsOf(reply)]).toEqual([
      422,
      { amount_cents: "That's more than the $1,250.00 still owed" },
    ]);
    expect((await pay({ amount_cents: 125000 })).status).toBe(201);
  });

  it("test_a_paid_invoice_takes_no_more", async () => {
    const { pay } = await setup();
    await pay({ amount_cents: TOTAL });
    expect(fieldsOf(await pay({ amount_cents: 1 }))).toEqual({
      amount_cents: "That's more than the $0.00 still owed",
    });
  });

  for (const amount of [0, -1, 1.5, "100", true]) {
    it(`test_an_amount_that_isnt_more_than_zero_whole_cents_is_refused (${String(amount)})`, async () => {
      const { pay } = await setup();
      const reply = await pay({ amount_cents: amount });
      expect([reply.status, fieldsOf(reply)]).toEqual([422, { amount_cents: "Enter an amount more than $0.00" }]);
    });
  }

  for (const [days, message] of [
    [0, null],
    [-10, null],
    [1, "A payment can't be dated in the future"],
    [-11, "A payment can't be dated before the invoice was issued"],
  ] as const) {
    it(`test_the_date_from_the_issue_date_to_today (${days})`, async () => {
      const { pay } = await setup();
      const reply = await pay({ paid_on: addDays(TODAY, days) });
      if (message === null) expect(reply.status).toBe(201);
      else expect([reply.status, fieldsOf(reply)]).toEqual([422, { paid_on: message }]);
    });
  }

  it("test_each_field_left_out_gets_its_message", async () => {
    const { b, invoice } = await setup();
    const url = `/api/invoices/${invoice.id}/payments`;
    expect(fieldsOf(await b.t.post(url, { reference: "x".repeat(101) }))).toEqual({
      reference: "Keep the reference to 100 characters or fewer",
    });
    expect(fieldsOf(await b.t.post(url, {}))).toEqual({
      paid_on: "Enter the date it was paid",
      amount_cents: "Enter an amount more than $0.00",
      method: "Choose how it was paid",
    });
  });

  for (const method of ["bank_transfer", "card", "check", "cash", "other"]) {
    it(`test_each_method (${method})`, async () => {
      const { pay } = await setup();
      expect(((await pay({ method })).body.payments as Body[])[0].method).toBe(method);
    });
  }

  for (const method of ["cheque", "", null, "Card"]) {
    it(`test_any_other_method_is_refused (${String(method)})`, async () => {
      const { pay } = await setup();
      expect(fieldsOf(await pay({ method }))).toEqual({ method: "Choose how it was paid" });
    });
  }

  it("test_a_reference_of_100_characters_is_kept_and_a_blank_one_is_none", async () => {
    const { pay } = await setup();
    expect(((await pay({ reference: "x".repeat(100) })).body.payments as Body[])[0].reference).toBe("x".repeat(100));
    expect(((await pay({ reference: "  " })).body.payments as Body[])[1].reference).toBeNull();
  });

  it("test_two_payments_in_a_row_that_would_overpay_together_cant_both_go_in", async () => {
    const { b, invoice, pay } = await setup();
    const amount = Math.floor(TOTAL / 2) + 1;
    const statuses = [(await pay({ amount_cents: amount })).status, (await pay({ amount_cents: amount })).status];
    expect(statuses).toEqual([201, 422]);
    expect((await b.t.get(`/api/invoices/${invoice.id}`)).body.paid_cents).toBe(amount);
  });

  it("test_a_draft_or_a_void_invoice_cant_take_a_payment", async () => {
    const { b, pay } = await setup();
    const draft = await b.draft();
    const issued = await b.issued();
    const void_ = (await b.t.post(`/api/invoices/${issued.id}/void`, {})).body;
    for (const refused of [draft, void_]) {
      const reply = await pay({}, refused);
      expect([reply.status, reply.body]).toEqual([409, { detail: "A draft or a void invoice can't take a payment." }]);
    }
  });

  it("test_a_missing_invoice_is_a_404_whatever_the_body", async () => {
    const { b } = await setup();
    expect((await b.t.post("/api/invoices/999/payments", {})).status).toBe(404);
  });

  it("test_deleting_a_payment_puts_what_is_owed_back_and_paid_back_to_part_paid", async () => {
    const { b, invoice, pay } = await setup();
    await pay({ amount_cents: 100000 });
    const paid = (await pay({ amount_cents: TOTAL - 100000 })).body;
    expect(paid.shows_as).toBe("paid");
    const last = (paid.payments as Body[]).at(-1) as Body;
    const reply = await b.t.delete(`/api/invoices/${invoice.id}/payments/${last.id}`);
    expect(reply.status).toBe(200);
    expect([reply.body.shows_as, reply.body.owed_cents]).toEqual(["part_paid", TOTAL - 100000]);
  });

  it("test_deleting_the_only_payment_of_an_overdue_invoice_shows_it_overdue_again", async () => {
    const { b } = await setup();
    const late = await b.issued([], { on: addDays(TODAY, -45) });
    const paid = await b.pay(late, late.total_cents as number);
    expect(paid.shows_as).toBe("paid");
    const reply = await b.t.delete(`/api/invoices/${late.id}/payments/${(paid.payments as Body[])[0].id}`);
    expect(reply.body.shows_as).toBe("overdue");
  });

  it("test_a_payment_of_another_invoice_isnt_deleted_here", async () => {
    const { b, invoice } = await setup();
    const other = await b.issued();
    const payment = ((await b.pay(other, 100)).payments as Body[])[0];
    expect((await b.t.delete(`/api/invoices/${invoice.id}/payments/${payment.id}`)).status).toBe(404);
    expect(((await b.t.get(`/api/invoices/${other.id}`)).body.payments as Body[]).length).toBe(1);
  });
});
