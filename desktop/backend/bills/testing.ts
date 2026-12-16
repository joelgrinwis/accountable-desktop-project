/** Puts bills straight in the database, so a test of the bills or the books can focus on one thing. */
import { insert, type Values } from "../common.js";
import { NOW, TODAY, type TestApp } from "../area-testing.js";
import { addDays, storedTime } from "../days.js";
import { USER } from "../user.js";
import { billNumberKey } from "./tables.js";

/**
 * Unpaid, dated today and due in 30 days, with nobody recorded as having added it, like a record from
 * before sign-in, from a supplier of its own unless one is given.
 */
export function makeBill(t: TestApp, organizationId?: number, billNumber = "INV-0042", values: Values = {}): number {
  const supplier = organizationId ?? t.make.organization("Northwind Software");
  const at = storedTime(NOW);
  return insert(t.database, "bills", {
    organization_id: supplier,
    bill_number: billNumber,
    bill_number_key: billNumberKey(billNumber),
    bill_date: TODAY,
    due_date: addDays(TODAY, 30),
    amount_cents: 124000,
    tax_cents: 0,
    category: "software",
    created_at: at,
    updated_at: at,
    ...values,
  });
}

/** The one user as a bill's reply names them. */
export const NAMED = { id: USER.id, name: USER.name };
