import { describe, expect, it } from "vitest";

import { addDays } from "../common.js";
import { GROUPS, lateGroup } from "../invoices/figures.js";
import { PARTS, aged, partOf, type Owed } from "./ages.js";

const owed = (
  id: number,
  organizationId: number,
  name: string,
  dueOn: string,
  cents: number,
  number = `N-${id}`,
): Owed => ({
  id,
  organizationId,
  organization: name,
  number,
  dueOn,
  cents,
});

describe("the aged balances' rules", () => {
  it("puts days past due in five parts", () => {
    expect([-5, 0, 1, 30, 31, 60, 61, 90, 91].map(partOf)).toEqual([
      "not_due",
      "not_due",
      "1_30",
      "1_30",
      "31_60",
      "31_60",
      "61_90",
      "61_90",
      "over_90",
    ]);
  });

  it("gives a row to each organization, oldest first, then largest, then by name", () => {
    const { rows, totals } = aged(
      [
        owed(1, 1, "Beta", "2026-10-01", 500),
        owed(2, 2, "alpha", "2026-10-01", 500),
        owed(3, 3, "Gamma", "2026-08-01", 100),
        owed(4, 4, "Delta", "2026-11-30", 900),
      ],
      "2026-10-31",
    );
    expect(rows.map((row) => row.name)).toEqual(["Gamma", "alpha", "Beta", "Delta"]);
    expect(totals.total).toBe(2000n);
    expect(totals.parts.not_due).toEqual({ cents: 900n, count: 1 });
    expect(rows[0]!.oldest).toBe(91);
    expect(rows[3]!.oldest).toBe(0);
  });

  it("lists a row's items by due date and then number", () => {
    const { rows } = aged(
      [
        owed(1, 1, "A", "2026-10-05", 1, "B"),
        owed(2, 1, "A", "2026-10-05", 1, "A"),
        owed(3, 1, "A", "2026-09-05", 1, "Z"),
      ],
      "2026-10-31",
    );
    expect(rows[0]!.items.map((item) => item.number)).toEqual(["Z", "A", "B"]);
  });
});

const DAY = "2026-09-30";

const owedDaysAgo = (
  id: number,
  organizationId: number,
  name: string,
  days: number,
  cents: number,
  number = "N",
): Owed => ({ id, organizationId, organization: name, number, dueOn: addDays(DAY, -days), cents });

describe("the aged balances' parts", () => {
  it.each([
    [-1, "not_due"],
    [0, "not_due"],
    [1, "1_30"],
    [30, "1_30"],
    [31, "31_60"],
    [60, "31_60"],
    [61, "61_90"],
    [90, "61_90"],
    [91, "over_90"],
  ])("test_the_part_of_a_day_count", (days, part) => {
    expect(partOf(days)).toBe(part);
  });

  it("test_the_parts_agree_with_the_dashboards_groups_on_every_day", () => {
    expect(PARTS).toEqual(GROUPS);
    const today = "2026-11-05";
    for (let days = -5; days < 401; days++) {
      expect(partOf(days), String(days)).toBe(lateGroup(addDays(today, -days), today));
    }
  });

  it("test_rows_are_ordered_by_oldest_then_amount_then_name_then_id", () => {
    const { rows } = aged(
      [
        owedDaysAgo(1, 1, "Zed", 10, 500),
        owedDaysAgo(2, 2, "Bea", 10, 500),
        owedDaysAgo(3, 3, "al", 10, 500),
        owedDaysAgo(4, 4, "Al", 10, 500),
        owedDaysAgo(5, 5, "Big", 10, 900),
        owedDaysAgo(6, 6, "Old", 95, 1),
        owedDaysAgo(7, 7, "Soon", -5, 100),
        owedDaysAgo(8, 8, "Sooner", -2, 300),
      ],
      DAY,
    );
    expect(rows.map((row) => row.name)).toEqual(["Old", "Big", "al", "Al", "Bea", "Zed", "Sooner", "Soon"]);
  });

  it("test_an_organizations_oldest_is_its_oldest_item_and_never_below_zero", () => {
    const { rows } = aged(
      [owedDaysAgo(1, 1, "A", -9, 1), owedDaysAgo(2, 1, "A", 40, 1), owedDaysAgo(3, 2, "B", -9, 1)],
      DAY,
    );
    expect(rows.map((row) => [row.name, row.oldest])).toEqual([
      ["A", 40],
      ["B", 0],
    ]);
  });

  it("test_items_are_ordered_by_due_date_then_number", () => {
    const { rows } = aged(
      [owedDaysAgo(1, 1, "A", 5, 1, "B-2"), owedDaysAgo(2, 1, "A", 5, 1, "B-1"), owedDaysAgo(3, 1, "A", 50, 1, "B-9")],
      DAY,
    );
    expect(rows[0]!.items.map((item) => item.number)).toEqual(["B-9", "B-1", "B-2"]);
  });
});
