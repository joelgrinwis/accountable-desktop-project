import { describe, expect, it } from "vitest";

import { USER } from "../app.js";
import { addDays, count, DAYS, monthOf, monthsBack, seededOn } from "../sample-data/testing.js";
import { SUPPLIERS } from "./sample.js";
import { billNumberKey, CATEGORIES } from "./tables.js";

// The sample bills, for each of the days the data is seeded on. Ported from the bills part of Python's test_sample_data.

describe.each(DAYS)("the sample bills, seeded on %s", (day) => {
  const seeded = seededOn(day);
  const bills = seeded.rows("bills");

  it("test_six_suppliers_with_bills_and_no_deals_and_customers_that_send_bills_too", () => {
    const sendsBills = new Set(bills.map((row) => row.organization_id));
    const hasDeals = new Set(seeded.rows("deals").map((row) => row.organization_id));
    const names = new Map(seeded.rows("organizations").map((row) => [row.id, row.name]));
    const suppliersOnly = [...sendsBills].filter((id) => !hasDeals.has(id));
    expect(suppliersOnly).toHaveLength(6);
    expect(new Set(suppliersOnly.map((id) => names.get(id)))).toEqual(new Set(SUPPLIERS.map(([name]) => name)));
    expect([...sendsBills].some((id) => hasDeals.has(id))).toBe(true);
    const hasContacts = new Set(seeded.rows("contacts").map((row) => row.organization_id));
    expect(suppliersOnly.some((id) => hasContacts.has(id))).toBe(false);
  });

  it("test_bills_in_every_category_in_each_of_the_last_12_months", () => {
    expect(new Set(bills.map((row) => row.category))).toEqual(new Set(CATEGORIES));
    const months = count(bills, (row) => monthOf(row.bill_date));
    for (const month of monthsBack(day, 12)) expect(months[month] ?? 0, month).toBeGreaterThanOrEqual(1);
    expect(months[monthOf(day)]).toBeGreaterThanOrEqual(2);
    expect(bills.every((row) => row.bill_date <= day)).toBe(true);
  });

  it("test_regular_bills_and_at_least_four_large_ones", () => {
    const among = (test: (row: (typeof bills)[number]) => boolean) => bills.filter(test).length;
    expect(among((row) => row.amount_cents > 500000)).toBeGreaterThanOrEqual(4);
    expect(among((row) => row.amount_cents === 450000 && row.category === "office")).toBe(12);
    expect(among((row) => row.tax_cents > 0)).toBeGreaterThanOrEqual(10);
    expect(among((row) => row.tax_cents === 0)).toBeGreaterThanOrEqual(10);
    expect(among((row) => row.amount_cents % 100 !== 0)).toBeGreaterThanOrEqual(3);
  });

  it("test_every_bill_is_due_30_days_after_its_bill_date", () => {
    for (const row of bills) expect(row.due_date).toBe(addDays(row.bill_date, 30));
  });

  it("test_bills_unpaid_due_soon_overdue_and_paid", () => {
    const unpaid = bills.filter((row) => row.paid_on === null);
    expect(
      unpaid.filter((row) => day <= row.due_date && row.due_date <= addDays(day, 30)).length,
    ).toBeGreaterThanOrEqual(6);
    expect(new Set(unpaid.filter((row) => row.due_date >= day).map((row) => row.due_date)).size).toBeGreaterThanOrEqual(
      4,
    );
    expect(unpaid.filter((row) => row.due_date < day).length).toBeGreaterThanOrEqual(3);
    const paid = bills.filter((row) => row.paid_on !== null);
    expect(paid.length).toBeGreaterThan(unpaid.length);
    for (const row of paid) {
      expect(row.bill_date <= row.paid_on && row.paid_on <= day).toBe(true);
      expect(row.due_date < day).toBe(true);
    }
  });

  it("test_no_supplier_has_two_bills_with_one_number", () => {
    for (const row of bills) expect(row.bill_number_key).toBe(billNumberKey(row.bill_number));
    expect(new Set(bills.map((row) => `${row.organization_id} ${row.bill_number_key}`)).size).toBe(bills.length);
  });

  it("test_a_paid_bill_was_last_changed_when_it_was_marked_paid", () => {
    // One user: every bill is added and changed by them, and a paid bill's last change is on or just before its payment day.
    for (const row of bills) {
      expect(row.created_by).toBe(USER.id);
      expect(row.updated_by).toBe(USER.id);
      if (row.paid_on !== null) expect(String(row.updated_at).slice(0, 10) >= addDays(row.paid_on, -1)).toBe(true);
    }
  });
});
