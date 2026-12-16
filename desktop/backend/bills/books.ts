/** What a bill's save posts to the books, from the bill before and after it. */
import type { Database } from "../database.js";
import { billAdded as postBillAdded, billPaid, reverse, billSource, billPaymentSource } from "../books/post.js";

type Posted = {
  amount_cents: number;
  tax_cents: number;
  category: string;
  bill_date: string;
  paid_on: string | null;
  bill_number: string;
};

const ENTRY_FIELDS = ["amount_cents", "tax_cents", "category", "bill_date"] as const;
const total = (bill: Posted) => bill.amount_cents + bill.tax_cents;

function postPaid(database: Database, billId: number, bill: Posted, user: string, now: Date, event: string): void {
  if (bill.paid_on === null) return;
  billPaid(database, {
    billId,
    on: bill.paid_on,
    totalCents: total(bill),
    billNumber: bill.bill_number,
    user,
    now,
    event,
  });
}

/** A new bill posts its entry, and its paid entry too if it was added paid. */
export function billAdded(
  database: Database,
  billId: number,
  bill: Posted,
  supplier: string | null,
  user: string,
  now: Date,
): void {
  postBillAdded(database, {
    billId,
    on: bill.bill_date,
    totalCents: total(bill),
    category: bill.category,
    billNumber: bill.bill_number,
    supplier,
    user,
    now,
  });
  postPaid(database, billId, bill, user, now, "bill_paid");
}

/** Reverses and posts again what the change touched, and posts nothing for one that moves no money. */
export function billChanged(
  database: Database,
  billId: number,
  before: Posted,
  after: Posted,
  user: string,
  now: Date,
): void {
  const entryChanged = ENTRY_FIELDS.some((field) => before[field] !== after[field]);
  const paidChanged = before.paid_on !== after.paid_on || total(before) !== total(after);
  if (!entryChanged && !paidChanged) return;
  if (entryChanged) reverse(database, billSource(billId), { event: "bill_changed", user, now });
  if (paidChanged) {
    // Marking unpaid reverses the paid entry, and marking paid again posts a new one.
    const event = after.paid_on === null ? "bill_unpaid" : "bill_changed";
    reverse(database, billPaymentSource(billId), { event, user, now });
  }
  if (entryChanged) {
    postBillAdded(database, {
      billId,
      on: after.bill_date,
      totalCents: total(after),
      category: after.category,
      billNumber: after.bill_number,
      supplier: null,
      user,
      now,
      event: "bill_changed",
    });
  }
  if (paidChanged) postPaid(database, billId, after, user, now, before.paid_on === null ? "bill_paid" : "bill_changed");
}

/** Reverses the bill's entry, and its paid entry if it's paid. */
export function billDeleted(database: Database, billId: number, user: string, now: Date): void {
  reverse(database, billSource(billId), { event: "bill_deleted", user, now });
  reverse(database, billPaymentSource(billId), { event: "bill_deleted", user, now });
}
