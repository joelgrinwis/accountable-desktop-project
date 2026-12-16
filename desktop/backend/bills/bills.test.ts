/**
 * Bills through the API: adding, editing, marking paid and unpaid, deleting, unique bill numbers,
 * whole-cent amounts, dates and categories, and the suppliers they hold. Ported from the Python tests.
 */
import { describe, expect, it } from "vitest";

import { NOW_TEXT, emptyApp, fieldsOf, list, type Body, type TestApp } from "../area-testing.js";
import { count } from "../area-testing.js";
import { MAX_CENTS } from "../validation.js";
import { CATEGORIES } from "./tables.js";
import { NAMED, makeBill } from "./testing.js";

const BILLS = "/api/bills";
const LATER = new Date("2026-10-31T17:00:00Z");
const LATER_TEXT = "2026-10-31T17:00:00Z";

const AMOUNT_MESSAGE = "Enter an amount in dollars and cents, such as 49.50";
const TAKEN = "This supplier already has a bill with this number";
const TOO_LONG = "Keep the bill number to 50 characters or fewer";

const aBill = (supplier: number, values: Body = {}): Body => ({
  organization_id: supplier,
  bill_number: "INV-0042",
  bill_date: "2026-10-01",
  amount_cents: 124000,
  tax_cents: 11005,
  category: "software",
  ...values,
});

async function add(t: TestApp, supplier: number, values: Body = {}): Promise<Body> {
  const reply = await t.post(BILLS, aBill(supplier, values));
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body;
}

const whoAndWhen = (reply: Body) => [reply.created_by, reply.created_at, reply.updated_by, reply.updated_at];
const howMany = (t: TestApp) => count(t, "bills");

/** A new app with the one supplier "Northwind Software". */
function started(): { t: TestApp; supplier: number } {
  const t = emptyApp();
  return { t, supplier: t.make.organization("Northwind Software") };
}

describe("adding, reading, editing, paying and deleting (E1, E4, E5, E9 to E12, E17)", () => {
  it("test_an_add_gives_the_bill_with_its_supplier_its_total_and_who_added_it", async () => {
    const { t, supplier } = started();
    const added = await add(t, supplier, { due_date: "2026-11-15", notes: "Ten seats\nYearly" });
    expect(added).toEqual({
      id: added.id,
      organization: { id: supplier, name: "Northwind Software" },
      bill_number: "INV-0042",
      bill_date: "2026-10-01",
      due_date: "2026-11-15",
      amount_cents: 124000,
      tax_cents: 11005,
      total_cents: 135005,
      category: "software",
      notes: "Ten seats\nYearly",
      paid_on: null,
      created_at: NOW_TEXT,
      created_by: NAMED,
      updated_at: NOW_TEXT,
      updated_by: NAMED,
    });
    expect((await t.get(`${BILLS}/${added.id}`)).body).toEqual(added);
  });

  it("test_with_no_due_date_its_30_days_after_the_bill_date_and_with_no_tax_its_nothing", async () => {
    const { t, supplier } = started();
    const body = aBill(supplier, { bill_date: "2026-02-10" });
    delete body.tax_cents;
    const added = (await t.post(BILLS, body)).body;
    expect([added.due_date, added.tax_cents, added.total_cents]).toEqual(["2026-03-12", 0, 124000]);
    const acrossAYear = await add(t, supplier, { bill_number: "INV-0043", bill_date: "2026-12-15", due_date: null });
    expect(acrossAYear.due_date).toBe("2027-01-14");
  });

  it("test_a_bill_dated_within_30_days_of_the_calendars_end_is_due_on_its_last_day", async () => {
    const { t, supplier } = started();
    expect((await add(t, supplier, { bill_date: "9999-12-20" })).due_date).toBe("9999-12-31");
  });

  it("test_a_bill_can_be_added_already_paid", async () => {
    const { t, supplier } = started();
    expect((await add(t, supplier, { paid_on: "2026-10-20" })).paid_on).toBe("2026-10-20");
  });

  it("test_an_edit_changes_only_the_fields_sent_and_records_who_made_it", async () => {
    const { t, supplier } = started();
    const bill = await add(t, supplier, { notes: "Ten seats" });
    t.clock.at = LATER;
    const edited = (await t.patch(`${BILLS}/${bill.id}`, { due_date: "2026-11-20", tax_cents: 0 })).body;
    expect([edited.due_date, edited.tax_cents, edited.total_cents, edited.notes]).toEqual([
      "2026-11-20",
      0,
      124000,
      "Ten seats",
    ]);
    expect(whoAndWhen(edited)).toEqual([NAMED, NOW_TEXT, NAMED, LATER_TEXT]);
    expect(whoAndWhen((await t.get(`${BILLS}/${bill.id}`)).body)).toEqual(whoAndWhen(edited));
  });

  it("test_notes_can_be_cleared", async () => {
    const { t, supplier } = started();
    const bill = await add(t, supplier, { notes: "Ten seats" });
    expect((await t.patch(`${BILLS}/${bill.id}`, { notes: "  " })).body.notes).toBeNull();
  });

  it("test_marking_paid_and_unpaid_are_changes_by_whoever_made_them", async () => {
    const { t, supplier } = started();
    const bill = await add(t, supplier);
    t.clock.at = LATER;
    const paid = (await t.patch(`${BILLS}/${bill.id}`, { paid_on: "2026-10-30" })).body;
    expect(paid.paid_on).toBe("2026-10-30");
    expect(whoAndWhen(paid)).toEqual([NAMED, NOW_TEXT, NAMED, LATER_TEXT]);

    const unpaid = (await t.patch(`${BILLS}/${bill.id}`, { paid_on: null })).body;
    expect(unpaid.paid_on).toBeNull();
    expect(whoAndWhen(unpaid)).toEqual([NAMED, NOW_TEXT, NAMED, LATER_TEXT]);
  });

  it("test_a_save_that_alters_nothing_isnt_a_change", async () => {
    const { t, supplier } = started();
    const bill = await add(t, supplier, { notes: "Ten seats" });
    t.clock.at = LATER;
    const same = aBill(supplier, { notes: "Ten seats", due_date: "2026-10-31", paid_on: null });
    const reply = (await t.patch(`${BILLS}/${bill.id}`, same)).body;
    expect(whoAndWhen(reply)).toEqual([NAMED, NOW_TEXT, NAMED, NOW_TEXT]);
  });

  it("test_a_total_sent_in_the_body_is_ignored", async () => {
    const { t, supplier } = started();
    const added = await add(t, supplier, { total_cents: 1 });
    expect(added.total_cents).toBe(135005);
    const edited = (await t.patch(`${BILLS}/${added.id}`, { amount_cents: 100, total_cents: 999999 })).body;
    expect(edited.total_cents).toBe(100 + 11005);
  });

  it("test_a_body_naming_someone_or_a_key_changes_nothing", async () => {
    const { t, supplier } = started();
    const planted = {
      created_by: "00000000-0000-4000-8000-000000000002",
      updated_by: "00000000-0000-4000-8000-000000000002",
      created_at: "2020-01-01T00:00:00Z",
      bill_number_key: "x",
    };
    const added = await add(t, supplier, planted);
    expect(whoAndWhen(added)).toEqual([NAMED, NOW_TEXT, NAMED, NOW_TEXT]);
    const edited = (await t.patch(`${BILLS}/${added.id}`, { amount_cents: 1, ...planted })).body;
    expect(edited.updated_by).toEqual(NAMED);
    // The key is still the number's own, so the number still clashes.
    expect(fieldsOf(await t.post(BILLS, aBill(supplier, { bill_number: "inv-0042" })))).toEqual({
      bill_number: TAKEN,
    });
  });

  it("test_a_delete_removes_the_bill_and_nothing_else", async () => {
    const { t, supplier } = started();
    const bill = await add(t, supplier);
    const kept = await add(t, supplier, { bill_number: "INV-0043" });
    expect((await t.delete(`${BILLS}/${bill.id}`)).status).toBe(204);
    expect((await t.get(`${BILLS}/${bill.id}`)).status).toBe(404);
    expect((await t.get(`${BILLS}/${kept.id}`)).status).toBe(200);
    expect((await t.get(`/api/organizations/${supplier}`)).status).toBe(200);
  });

  it("test_a_missing_bill_is_a_404", async () => {
    const t = emptyApp();
    expect((await t.get(`${BILLS}/999`)).status).toBe(404);
    expect((await t.patch(`${BILLS}/999`, { paid_on: null })).status).toBe(404);
    expect((await t.delete(`${BILLS}/999`)).status).toBe(404);
  });
});

describe("the list and an organization's bills (E19)", () => {
  it("test_the_list_is_every_bill_by_due_date_then_id_with_its_supplier_and_total", async () => {
    const t = emptyApp();
    const northwind = t.make.organization("Northwind Software");
    const kingsgate = t.make.organization("Kingsgate Properties");
    const rent = makeBill(t, kingsgate, "KP-2611", {
      due_date: "2026-11-30",
      amount_cents: 450000,
      category: "office",
    });
    const later = makeBill(t, northwind, "NS-2", { due_date: "2026-12-03", tax_cents: 11005 });
    const sooner = makeBill(t, northwind, "NS-1", { due_date: "2026-11-03", paid_on: "2026-10-30" });
    const tie = makeBill(t, northwind, "NS-3", { due_date: "2026-11-30" });

    const listed = list(await t.get(BILLS));
    expect(listed.map((row) => row.id)).toEqual([sooner, rent, tie, later]);
    expect(listed[1]).toEqual({
      id: rent,
      organization: { id: kingsgate, name: "Kingsgate Properties" },
      bill_number: "KP-2611",
      bill_date: "2026-10-31",
      due_date: "2026-11-30",
      amount_cents: 450000,
      tax_cents: 0,
      total_cents: 450000,
      category: "office",
      notes: null,
      paid_on: null,
    });
    expect(listed[3]!.total_cents).toBe(135005);
    expect(listed[0]!.paid_on).toBe("2026-10-30");
  });

  it("test_an_organizations_bills_are_its_own", async () => {
    const t = emptyApp();
    const northwind = t.make.organization("Northwind Software");
    const kingsgate = t.make.organization("Kingsgate Properties");
    const second = makeBill(t, northwind, "NS-2", { due_date: "2026-12-03" });
    const first = makeBill(t, northwind, "NS-1", { due_date: "2026-11-03" });
    makeBill(t, kingsgate, "KP-2611");
    expect(list(await t.get(`${BILLS}?organization_id=${northwind}`)).map((row) => row.id)).toEqual([first, second]);
    expect(list(await t.get(`${BILLS}?organization_id=${t.make.organization("Nobody's")}`))).toEqual([]);
  });

  it.each([0, -1, "abc", 2 ** 31])("test_an_organization_that_cant_be_a_record_is_refused", async (value) => {
    const t = emptyApp();
    expect((await t.get(`${BILLS}?organization_id=${value}`)).status).toBe(422);
  });
});

describe("bill numbers (E3)", () => {
  it.each([
    ["INV-0042", "inv-0042"],
    ["émile-1", "ÉMILE-1"],
    ["Café-1", "Café-1"], // é as one character, then as e and an accent
    ["STRASSE-1", "straße-1"],
  ])("test_a_number_the_supplier_has_in_any_case_is_refused", async (held, sent) => {
    const { t, supplier } = started();
    await add(t, supplier, { bill_number: held });
    const reply = await t.post(BILLS, aBill(supplier, { bill_number: sent }));
    expect([reply.status, reply.body]).toEqual([422, { detail: "Check the form.", fields: { bill_number: TAKEN } }]);
    expect(howMany(t)).toBe(1);
  });

  it("test_another_supplier_can_use_the_same_number", async () => {
    const { t, supplier } = started();
    await add(t, supplier);
    const other = t.make.organization("Kingsgate Properties");
    expect((await add(t, other, { bill_number: "inv-0042" })).bill_number).toBe("inv-0042");
  });

  it("test_moving_a_bill_to_a_supplier_that_has_its_number_is_refused", async () => {
    const { t, supplier } = started();
    const other = t.make.organization("Kingsgate Properties");
    await add(t, other, { bill_number: "INV-0042" });
    const bill = await add(t, supplier, { bill_number: "inv-0042" });
    expect(fieldsOf(await t.patch(`${BILLS}/${bill.id}`, { organization_id: other }))).toEqual({
      bill_number: TAKEN,
    });
    expect(((await t.get(`${BILLS}/${bill.id}`)).body.organization as Body).id).toBe(supplier);
  });

  it("test_a_renumbered_bill_is_checked_and_can_change_its_own_case", async () => {
    const { t, supplier } = started();
    await add(t, supplier, { bill_number: "INV-0041" });
    const bill = await add(t, supplier);
    expect(fieldsOf(await t.patch(`${BILLS}/${bill.id}`, { bill_number: "inv-0041" }))).toEqual({
      bill_number: TAKEN,
    });
    expect((await t.patch(`${BILLS}/${bill.id}`, { bill_number: "inv-0042" })).body.bill_number).toBe("inv-0042");
    expect(fieldsOf(await t.post(BILLS, aBill(supplier, { bill_number: "INV-0042" })))).toEqual({
      bill_number: TAKEN,
    });
  });

  it("test_spaces_at_the_ends_are_dropped_before_the_check", async () => {
    const { t, supplier } = started();
    await add(t, supplier);
    expect(fieldsOf(await t.post(BILLS, aBill(supplier, { bill_number: "  INV-0042 " })))).toEqual({
      bill_number: TAKEN,
    });
    expect((await add(t, supplier, { bill_number: "  INV-0043  " })).bill_number).toBe("INV-0043");
  });

  it("test_a_number_has_50_characters_at_most_not_counting_spaces_at_the_ends", async () => {
    const { t, supplier } = started();
    expect((await add(t, supplier, { bill_number: `  ${"x".repeat(50)}  ` })).bill_number).toBe("x".repeat(50));
    expect(fieldsOf(await t.post(BILLS, aBill(supplier, { bill_number: "y".repeat(51) })))).toEqual({
      bill_number: TOO_LONG,
    });
    const bill = await add(t, supplier);
    expect(fieldsOf(await t.patch(`${BILLS}/${bill.id}`, { bill_number: "y".repeat(51) }))).toEqual({
      bill_number: TOO_LONG,
    });
    expect(howMany(t)).toBe(2);
  });

  it.each(["", "   ", null, 42])("test_a_bill_needs_a_number", async (number) => {
    const { t, supplier } = started();
    expect(fieldsOf(await t.post(BILLS, aBill(supplier, { bill_number: number })))).toEqual({
      bill_number: "Enter the bill number",
    });
  });

  it("test_two_saves_of_one_number_at_once_give_one_bill", async () => {
    // The desktop backend runs one request at a time, so the two saves are sent one after the other.
    const { t, supplier } = started();
    const replies = [await t.post(BILLS, aBill(supplier)), await t.post(BILLS, aBill(supplier))];
    expect(replies.map((reply) => reply.status).sort()).toEqual([201, 422]);
    expect(howMany(t)).toBe(1);
  });

  it("test_the_database_refuses_an_add_that_gets_past_the_check", () => {
    // The unique index on the supplier and the number's key, with no route in front of it.
    const t = emptyApp();
    const supplier = t.make.organization("Northwind Software");
    makeBill(t, supplier, "INV-0042");
    expect(() => makeBill(t, supplier, "inv-0042")).toThrow(/UNIQUE/);
    expect(howMany(t)).toBe(1);
  });

  it("test_the_database_refuses_a_move_that_gets_past_the_check", async () => {
    const t = emptyApp();
    const other = t.make.organization("Kingsgate Properties");
    makeBill(t, other, "INV-0042");
    const moving = makeBill(t, undefined, "inv-0042");
    expect(() => t.database.prepare("UPDATE bills SET organization_id = ? WHERE id = ?").run(other, moving)).toThrow(
      /UNIQUE/,
    );
    expect(((await t.get(`${BILLS}/${moving}`)).body.organization as Body).name).toBe("Northwind Software");
    expect((await t.patch(`${BILLS}/${moving}`, { bill_number: "INV-0043" })).status).toBe(200);
  });
});

describe("amounts (E4)", () => {
  it.each([0, 1, MAX_CENTS])(
    "test_an_amount_and_a_tax_from_nothing_to_a_trillion_dollars_are_kept_to_the_cent",
    async (cents) => {
      const { t, supplier } = started();
      const bill = await add(t, supplier, { amount_cents: cents, tax_cents: cents });
      const read = (await t.get(`${BILLS}/${bill.id}`)).body;
      expect([read.amount_cents, read.tax_cents, read.total_cents]).toEqual([cents, cents, cents * 2]);
    },
  );

  // 4950.0 is left out: JavaScript reads it as the whole number 4950, which is accepted.
  it.each(["amount_cents", "tax_cents"])("test_anything_but_whole_cents_in_range_is_refused", async (field) => {
    for (const cents of [-1, MAX_CENTS + 1, 49.5, "4950", true]) {
      const { t, supplier } = started();
      const expected = { [field]: AMOUNT_MESSAGE };
      expect(fieldsOf(await t.post(BILLS, aBill(supplier, { [field]: cents })))).toEqual(expected);
      const bill = await add(t, supplier);
      expect(fieldsOf(await t.patch(`${BILLS}/${bill.id}`, { [field]: cents }))).toEqual(expected);
      expect((await t.get(`${BILLS}/${bill.id}`)).body[field]).toBe(aBill(supplier)[field]);
    }
  });

  it("test_the_amount_is_required_and_cant_be_cleared", async () => {
    const { t, supplier } = started();
    const body = aBill(supplier);
    delete body.amount_cents;
    expect(fieldsOf(await t.post(BILLS, body))).toEqual({ amount_cents: AMOUNT_MESSAGE });
    const bill = await add(t, supplier);
    expect(fieldsOf(await t.patch(`${BILLS}/${bill.id}`, { amount_cents: null }))).toEqual({
      amount_cents: AMOUNT_MESSAGE,
    });
  });
});

describe("categories (E6)", () => {
  it("test_the_categories_are_the_six_in_order", () => {
    expect([...CATEGORIES]).toEqual(["software", "contractors", "travel", "office", "marketing", "other"]);
  });

  it.each(CATEGORIES)("test_each_category_is_accepted", async (category) => {
    const { t, supplier } = started();
    expect((await add(t, supplier, { category })).category).toBe(category);
  });

  it.each(["Software", "rent", "", null])("test_anything_else_is_refused", async (category) => {
    const { t, supplier } = started();
    expect(fieldsOf(await t.post(BILLS, aBill(supplier, { category })))).toEqual({ category: "Choose a category" });
    const bill = await add(t, supplier);
    expect(fieldsOf(await t.patch(`${BILLS}/${bill.id}`, { category }))).toEqual({ category: "Choose a category" });
  });

  it("test_a_bill_needs_every_required_field", async () => {
    expect(fieldsOf(await emptyApp().post(BILLS, {}))).toEqual({
      organization_id: "Choose a supplier",
      bill_number: "Enter the bill number",
      bill_date: "Choose a bill date",
      amount_cents: AMOUNT_MESSAGE,
      category: "Choose a category",
    });
  });
});

describe("suppliers (E2)", () => {
  it("test_a_supplier_that_doesnt_exist_is_refused_not_a_crash", async () => {
    const { t, supplier } = started();
    expect(fieldsOf(await t.post(BILLS, aBill(999)))).toEqual({ organization_id: "Choose a supplier" });
    const bill = await add(t, supplier);
    expect(fieldsOf(await t.patch(`${BILLS}/${bill.id}`, { organization_id: 999 }))).toEqual({
      organization_id: "Choose a supplier",
    });
    expect(howMany(t)).toBe(1);
  });

  it("test_a_supplier_can_be_changed_but_not_cleared", async () => {
    const { t, supplier } = started();
    const bill = await add(t, supplier);
    const other = t.make.organization("Kingsgate Properties");
    const moved = (await t.patch(`${BILLS}/${bill.id}`, { organization_id: other })).body;
    expect(moved.organization).toEqual({ id: other, name: "Kingsgate Properties" });
    expect(fieldsOf(await t.patch(`${BILLS}/${bill.id}`, { organization_id: null }))).toEqual({
      organization_id: "Choose a supplier",
    });
  });
});

describe("dates (E5, E9, E11, E16), with today fixed at Oct 31, 2026", () => {
  it("test_a_due_date_before_the_bill_date_is_refused", async () => {
    const { t, supplier } = started();
    expect(fieldsOf(await t.post(BILLS, aBill(supplier, { due_date: "2026-09-30" })))).toEqual({
      due_date: "The due date can't be before the bill date",
    });
    expect((await add(t, supplier, { due_date: "2026-10-01" })).due_date).toBe("2026-10-01");
  });

  it("test_the_dates_are_required_and_cant_be_cleared", async () => {
    const { t, supplier } = started();
    expect(fieldsOf(await t.post(BILLS, aBill(supplier, { bill_date: null })))).toEqual({
      bill_date: "Choose a bill date",
    });
    const bill = await add(t, supplier);
    for (const [field, message] of [
      ["bill_date", "Choose a bill date"],
      ["due_date", "Choose a due date"],
    ]) {
      expect(fieldsOf(await t.patch(`${BILLS}/${bill.id}`, { [field!]: null }))).toEqual({ [field!]: message });
      expect(fieldsOf(await t.patch(`${BILLS}/${bill.id}`, { [field!]: "31/10/2026" }))).toEqual({
        [field!]: message,
      });
    }
  });

  it.each(["2026-10-31", "2026-10-01", "2026-10-15"])(
    "test_a_paid_date_from_the_bill_date_to_today_is_accepted",
    async (paidOn) => {
      const { t, supplier } = started();
      expect((await add(t, supplier, { paid_on: paidOn })).paid_on).toBe(paidOn);
      const bill = await add(t, supplier, { bill_number: "INV-0043" });
      expect((await t.patch(`${BILLS}/${bill.id}`, { paid_on: paidOn })).body.paid_on).toBe(paidOn);
    },
  );

  it.each([
    ["2026-11-01", "The paid date can't be in the future"],
    ["2026-09-30", "The paid date can't be before the bill date"],
  ])("test_a_paid_date_in_the_future_or_before_the_bill_date_is_refused", async (paidOn, message) => {
    const { t, supplier } = started();
    expect(fieldsOf(await t.post(BILLS, aBill(supplier, { paid_on: paidOn })))).toEqual({ paid_on: message });
    const bill = await add(t, supplier);
    expect(fieldsOf(await t.patch(`${BILLS}/${bill.id}`, { paid_on: paidOn }))).toEqual({ paid_on: message });
    expect((await t.get(`${BILLS}/${bill.id}`)).body.paid_on).toBeNull();
  });

  it("test_a_bill_date_moved_past_the_paid_date_in_the_same_save_is_refused", async () => {
    const { t, supplier } = started();
    const bill = await add(t, supplier, { paid_on: "2026-10-10" });
    const reply = await t.patch(`${BILLS}/${bill.id}`, { bill_date: "2026-10-20", due_date: "2026-11-19" });
    expect(fieldsOf(reply)).toEqual({ paid_on: "The paid date can't be before the bill date" });
    const movedWithIt = await t.patch(`${BILLS}/${bill.id}`, {
      bill_date: "2026-10-20",
      due_date: "2026-11-19",
      paid_on: "2026-10-25",
    });
    expect(movedWithIt.body.paid_on).toBe("2026-10-25");
  });

  it("test_a_bill_date_moved_past_the_due_date_is_refused", async () => {
    const { t, supplier } = started();
    const bill = await add(t, supplier, { due_date: "2026-10-15" });
    expect(fieldsOf(await t.patch(`${BILLS}/${bill.id}`, { bill_date: "2026-10-20" }))).toEqual({
      due_date: "The due date can't be before the bill date",
    });
  });

  it("test_every_problem_is_said_at_once", async () => {
    const reply = await emptyApp().post(BILLS, aBill(999, { due_date: "2026-09-01", paid_on: "2026-12-01" }));
    expect(fieldsOf(reply)).toEqual({
      organization_id: "Choose a supplier",
      due_date: "The due date can't be before the bill date",
      paid_on: "The paid date can't be in the future",
    });
  });
});

describe("holds (E2, D4)", () => {
  it("test_an_organization_with_bills_cant_be_deleted_until_they_are", async () => {
    const { t, supplier } = started();
    const first = await add(t, supplier);
    const second = await add(t, supplier, { bill_number: "INV-0043" });

    const impact = (await t.get(`/api/organizations/${supplier}/delete-impact`)).body;
    expect(impact.held_by).toEqual([{ noun: "bill", count: 2 }]);
    const refused = await t.delete(`/api/organizations/${supplier}`);
    expect([refused.status, refused.body]).toEqual([
      409,
      { detail: "This organization has 2 bills, so it can't be deleted." },
    ]);
    expect(howMany(t)).toBe(2);

    await t.delete(`${BILLS}/${first.id}`);
    expect((await t.get(`/api/organizations/${supplier}/delete-impact`)).body.held_by).toEqual([
      { noun: "bill", count: 1 },
    ]);
    await t.delete(`${BILLS}/${second.id}`);
    expect((await t.get(`/api/organizations/${supplier}/delete-impact`)).body.held_by).toEqual([]);
    expect((await t.delete(`/api/organizations/${supplier}`)).status).toBe(204);
  });

  it("test_the_database_refuses_to_delete_an_organization_with_bills", async () => {
    // Should a delete ever get past the route's check, the bill still holds its supplier.
    const { t, supplier } = started();
    makeBill(t, supplier);
    expect(() => t.database.prepare("DELETE FROM organizations WHERE id = ?").run(supplier)).toThrow(/FOREIGN KEY/);
    expect((await t.get(`/api/organizations/${supplier}`)).status).toBe(200);
    expect(howMany(t)).toBe(1);
  });
});
