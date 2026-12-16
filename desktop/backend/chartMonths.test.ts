import { describe, expect, it } from "vitest";

import { between, countBetween, lastMonths, monthKey, nextMonths } from "./chartMonths.js";

describe("the months every chart shows", () => {
  it("ends the last 12 with this one, oldest first", () => {
    const months = lastMonths("2026-11-05");
    expect(months.map((month) => month.key)).toEqual([
      "2025-12",
      ...Array.from({ length: 11 }, (_, n) => `2026-${String(n + 1).padStart(2, "0")}`),
    ]);
    expect(months.slice(-3).map((month) => month.label)).toEqual(["Sep", "Oct", "Nov"]);
  });

  it("crosses the turn of a year", () => {
    expect(lastMonths("2027-01-01", 3).map((month) => [month.key, month.label])).toEqual([
      ["2026-11", "Nov"],
      ["2026-12", "Dec"],
      ["2027-01", "Jan"],
    ]);
    expect(nextMonths("2026-12-31").map((month) => month.key)).toEqual(["2027-01", "2027-02", "2027-03"]);
  });

  it("puts each day in its own month", () => {
    expect(["2026-01-01", "2026-01-31", "2026-12-31"].map(monthKey)).toEqual(["2026-01", "2026-01", "2026-12"]);
  });

  it("gives each month its year, so two Decembers are told apart", () => {
    const months = lastMonths("2026-12-01", 13);
    expect([months[0]!.key, months[0]!.year, months.at(-1)!.year]).toEqual(["2025-12", 2025, 2026]);
  });

  it("knows each month's first and last days", () => {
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
