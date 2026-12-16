import { describe, expect, it } from "vitest";

import { between, countBetween, lastMonths, monthKey, nextMonths } from "./chartMonths.js";

describe("the months every chart shows", () => {
  it("test_the_last_12_months_end_with_this_one_oldest_first", () => {
    const months = lastMonths("2026-11-05");
    expect(months.map((month) => month.key)).toEqual([
      "2025-12",
      ...Array.from({ length: 11 }, (_, n) => `2026-${String(n + 1).padStart(2, "0")}`),
    ]);
    expect(months.slice(-3).map((month) => month.label)).toEqual(["Sep", "Oct", "Nov"]);
  });

  it("test_the_months_cross_the_turn_of_a_year", () => {
    expect(lastMonths("2027-01-01", 3).map((month) => [month.key, month.label])).toEqual([
      ["2026-11", "Nov"],
      ["2026-12", "Dec"],
      ["2027-01", "Jan"],
    ]);
    expect(nextMonths("2026-12-31").map((month) => month.key)).toEqual(["2027-01", "2027-02", "2027-03"]);
  });

  it("test_the_3_months_after_this_one_cross_the_turn_of_a_year", () => {
    expect(nextMonths("2026-11-05").map((month) => [month.key, month.label, month.year])).toEqual([
      ["2026-12", "Dec", 2026],
      ["2027-01", "Jan", 2027],
      ["2027-02", "Feb", 2027],
    ]);
    expect(nextMonths("2026-12-31").map((month) => month.key)).toEqual(["2027-01", "2027-02", "2027-03"]);
  });

  it("test_each_day_is_in_its_own_month", () => {
    expect(["2026-01-01", "2026-01-31", "2026-12-31"].map(monthKey)).toEqual(["2026-01", "2026-01", "2026-12"]);
  });

  it("test_each_month_has_its_year_so_two_decembers_are_told_apart", () => {
    const months = lastMonths("2026-12-01", 13);
    expect([months[0]!.key, months[0]!.year, months.at(-1)!.year]).toEqual(["2025-12", 2025, 2026]);
  });

  it("test_each_month_knows_its_first_and_last_days", () => {
    const months = Object.fromEntries(lastMonths("2028-12-01").map((month) => [month.key, month]));
    expect([months["2028-02"]!.firstDay, months["2028-02"]!.lastDay]).toEqual(["2028-02-01", "2028-02-29"]);
    expect(months["2028-04"]!.lastDay).toBe("2028-04-30");
  });

  it("counts and lists the months between two keys, both included", () => {
    expect(countBetween("2025-11", "2026-02")).toBe(4);
    expect(countBetween("2026-03", "2026-01")).toBe(-1);
    expect(between("2025-11", "2026-01").map((month) => month.key)).toEqual(["2025-11", "2025-12", "2026-01"]);
  });
});
