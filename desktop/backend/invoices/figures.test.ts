import { describe, expect, it } from "vitest";

import { addDays } from "../common.js";
import { daysLate, GROUPS, lateGroup, owed, showsAs, type ShowsAs } from "./figures.js";

// What an invoice shows as, its days late and its group in How late, with today fixed.
const TODAY = "2026-10-31";
const DUE = "2026-11-15";
const TOTAL = 125000;
const before = (days: number) => addDays(TODAY, -days);

describe("figures", () => {
  it.each([
    ["draft", 0, null, "draft"],
    ["void", 0, DUE, "void"],
    ["issued", TOTAL, DUE, "paid"],
    ["issued", 0, before(1), "overdue"],
    ["issued", 50000, DUE, "part_paid"],
    ["issued", 0, DUE, "issued"],
  ] as const)("test_each_of_the_six (%s, paid %i, due %s shows %s)", (status, paid, due, shown) => {
    const total = status === "draft" ? null : TOTAL;
    expect(showsAs(status, total, paid, due, TODAY)).toBe(shown);
  });

  it("test_part_paid_and_past_its_due_date_shows_overdue", () => {
    expect(showsAs("issued", TOTAL, 50000, before(1), TODAY)).toBe("overdue");
  });

  it("test_paid_after_its_due_date_shows_paid", () => {
    expect(showsAs("issued", TOTAL, TOTAL, before(40), TODAY)).toBe("paid");
  });

  it("test_a_void_invoice_past_its_due_date_shows_void", () => {
    expect(showsAs("void", TOTAL, 0, before(40), TODAY)).toBe("void");
  });

  it("test_due_today_isnt_overdue", () => {
    expect(showsAs("issued", TOTAL, 0, TODAY, TODAY)).toBe("issued");
    expect(daysLate("issued", TODAY, TODAY)).toBeNull();
  });

  it("test_due_yesterday_is_one_day_late", () => {
    const due = before(1);
    const shown = showsAs("issued", TOTAL, 0, due, TODAY);
    expect([shown, daysLate(shown, due, TODAY)]).toEqual(["overdue", 1]);
  });

  it("test_days_late_only_for_an_overdue_invoice", () => {
    const past = before(12);
    expect(daysLate("paid", past, TODAY)).toBeNull();
    expect(daysLate("overdue", past, TODAY)).toBe(12);
    expect(daysLate("draft", null, TODAY)).toBeNull();
  });

  it.each([
    [-5, "not_due"],
    [0, "not_due"],
    [1, "1_30"],
    [30, "1_30"],
    [31, "31_60"],
    [60, "31_60"],
    [61, "61_90"],
    [90, "61_90"],
    [91, "over_90"],
    [400, "over_90"],
  ])("test_each_groups_edges (%i days late is %s)", (late, group) => {
    expect(lateGroup(before(late), TODAY)).toBe(group);
  });

  it("test_the_groups_in_order", () => {
    expect(GROUPS).toEqual(["not_due", "1_30", "31_60", "61_90", "over_90"]);
  });

  it("test_nothing_is_owed_on_a_draft_or_a_void_invoice", () => {
    expect(owed("draft", null, 0)).toBe(0);
    expect(owed("void", TOTAL, 0)).toBe(0);
    expect(owed("issued", TOTAL, 50000)).toBe(75000);
    expect(owed("issued", TOTAL, TOTAL)).toBe(0);
  });

  it("test_the_day_moves_an_invoice_along", () => {
    // Nothing kept changes as the days pass: only today does.
    const due = "2026-10-01";
    const shown: ShowsAs[] = [0, 1].map((late) => showsAs("issued", TOTAL, 0, due, addDays(due, late)));
    const groups = [0, 1, 31, 61, 91].map((late) => lateGroup(due, addDays(due, late)));
    expect(shown).toEqual(["issued", "overdue"]);
    expect(groups).toEqual(GROUPS);
  });
});
