import { describe, expect, it } from "vitest";

import {
  after,
  amountOf,
  before,
  change,
  figureAccounts,
  figuresOf,
  labelOf,
  marginChange,
  marginTenths,
  periodContaining,
} from "./profitAndLoss.js";

describe("the profit and loss rules", () => {
  it("finds the month, quarter or year around a day", () => {
    expect(periodContaining("month", "2028-02-10")).toEqual({ kind: "month", first: "2028-02-01", last: "2028-02-29" });
    expect(periodContaining("quarter", "2026-08-15")).toEqual({
      kind: "quarter",
      first: "2026-07-01",
      last: "2026-09-30",
    });
    expect(periodContaining("year", "2026-08-15")).toEqual({ kind: "year", first: "2026-01-01", last: "2026-12-31" });
  });

  it("labels each kind of period", () => {
    expect(labelOf(periodContaining("month", "2026-03-04"))).toBe("March 2026");
    expect(labelOf(periodContaining("quarter", "2026-03-04"))).toBe("Q1 2026");
    expect(labelOf(periodContaining("year", "2026-03-04"))).toBe("2026");
  });

  it("steps to the period before and after, across the turn of a year", () => {
    expect(before(periodContaining("quarter", "2026-01-15"))!.first).toBe("2025-10-01");
    expect(after(periodContaining("month", "2026-12-15"))!.first).toBe("2027-01-01");
    expect(before(periodContaining("year", "0001-05-05"))).toBeNull();
    expect(after(periodContaining("year", "9999-05-05"))).toBeNull();
  });

  it("rounds a margin to tenths of a percent, a half away from zero", () => {
    expect(marginTenths(1n, 3n)).toBe(333);
    expect(marginTenths(-1n, 3n)).toBe(-333);
    expect(marginTenths(1n, 8n)).toBe(125);
    expect(marginTenths(5n, 0n)).toBeNull();
  });

  it("describes a change from the period before", () => {
    expect(change(0n, 0n)).toEqual({ kind: "none", value: null });
    expect(change(0n, 5n)).toEqual({ kind: "new", value: null });
    expect(change(200n, 250n)).toEqual({ kind: "percent", value: 25 });
    expect(change(-200n, -100n)).toEqual({ kind: "percent", value: 50 });
    expect(marginChange(100, 150)).toEqual({ kind: "points", value: 50 });
    expect(marginChange(null, 150)).toEqual({ kind: "new", value: null });
    expect(marginChange(100, null)).toEqual({ kind: "none", value: null });
  });

  it("adds revenue and expenses with each one's own sign", () => {
    const totals = new Map<string, [bigint, bigint]>([
      ["revenue", [0n, 1000n]],
      ["expense_software", [300n, 50n]],
      ["expense_travel", [100n, 0n]],
    ]);
    const found = figuresOf(totals);
    expect([found.revenue, found.expenses, found.profit, found.margin]).toEqual([1000n, 350n, 650n, 650]);
    expect(amountOf("expense_software", totals)).toBe(250n);
    expect(amountOf("profit", totals)).toBe(650n);
    expect(figureAccounts("expenses")).toHaveLength(6);
    expect(figureAccounts("profit")).toHaveLength(7);
  });
});
