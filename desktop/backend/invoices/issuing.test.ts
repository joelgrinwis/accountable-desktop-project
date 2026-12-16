import { describe, expect, it } from "vitest";

import { USER } from "../app.js";
import { addDays } from "../common.js";
import { billing, row, TODAY, type Billing, type Body } from "../area-testing.js";

// Issuing and paying, where something goes wrong or the same user comes back to it.

const ISSUED = "This invoice has been issued, so it can't be changed.";
const numbersTaken = (b: Billing) =>
  (
    b.t.database.prepare("SELECT last_number FROM number_counters WHERE kind = 'invoice'").get() as
      { last_number: number } | undefined
  )?.last_number ?? null;
const path = (invoice: Body, action = "") => `/api/invoices/${invoice.id}${action}`;

describe("issuing", () => {
  it("test_a_failure_partway_through_issuing_gives_its_number_back", async () => {
    const b = await billing();
    const draft = await b.draft();
    await b.t.patch(path(draft), { lines: [b.line("Pro license")] });
    // The books can't take the invoice's entry, so issuing fails after it has taken its number.
    b.t.database.exec(
      "CREATE TRIGGER partway BEFORE INSERT ON journal_entries BEGIN SELECT RAISE(ABORT, 'partway through'); END",
    );
    await expect(b.t.post(path(draft, "/issue"))).rejects.toThrow("partway through");
    b.t.database.exec("DROP TRIGGER partway");
    expect(numbersTaken(b)).toBeNull();
    expect(((await b.t.get(path(draft))).body as Body).status).toBe("draft");
    expect(((await b.t.post(path(draft, "/issue"))).body as Body).number).toBe("INV-0001");
  });

  it("test_a_draft_saved_after_a_teammate_issued_it_gets_the_409", async () => {
    // There is one user, who may have it open twice: the second save of a draft already issued is refused.
    const b = await billing();
    const draft = await b.draft();
    await b.t.patch(path(draft), { lines: [b.line("Pro license")] });
    const issued = (await b.t.post(path(draft, "/issue"))).body as Body;
    const reply = await b.t.patch(path(draft), { bill_to: "Typed meanwhile" });
    expect([reply.status, reply.body]).toEqual([409, { detail: ISSUED }]);
    expect(((await b.t.get(path(draft))).body as Body).bill_to).toBe(issued.bill_to);
  });
});

describe("recording a payment", () => {
  const issuedTenDaysAgo = (b: Billing) => b.issued([b.line("Annual support plan")], { on: addDays(TODAY, -10) });
  const pay = async (b: Billing, invoice: Body, body: Body = {}) =>
    (await b.t.post(path(invoice, "/payments"), { paid_on: TODAY, amount_cents: 100, method: "card", ...body }))
      .body as Body;

  it("test_who_recorded_each_payment_comes_from_the_app", async () => {
    const b = await billing();
    const invoice = await issuedTenDaysAgo(b);
    const reply = await pay(b, invoice, { created_by: "someone-else" });
    const [payment] = reply.payments as Body[];
    expect(payment!.created_by).toEqual({ id: USER.id, name: USER.name });
    expect(payment!.created_at).toBe("2026-10-31T15:00:00Z");
  });

  it("test_recording_a_payment_isnt_a_change_to_the_invoice", async () => {
    const b = await billing();
    const invoice = await issuedTenDaysAgo(b);
    b.t.clock.at = new Date("2026-10-31T18:00:00Z");
    const before = row(b.t, "SELECT updated_by, updated_at FROM invoices WHERE id = ?", invoice.id as number);
    const reply = await pay(b, invoice);
    expect((reply.updated_by as Body).id).toBe(USER.id);
    expect(row(b.t, "SELECT updated_by, updated_at FROM invoices WHERE id = ?", invoice.id as number)).toEqual(before);
    expect(reply.updated_at).toBe(invoice.updated_at);
  });
});
