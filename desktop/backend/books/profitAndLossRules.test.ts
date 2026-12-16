/** The pure rules of the profit and loss page (X3 to X7), with plain values and no database. */
import { describe, expect, it } from "vitest";

import * as accounts from "./accounts.js";
import {
  after,
  before,
  change,
  labelOf,
  marginChange,
  marginTenths,
  periodContaining,
  type Change,
  type Period,
  type PeriodKind,
} from "./profitAndLoss.js";

function found(period: Period | null): Period {
  expect(period).not.toBeNull();
  return period!;
}

/** The day before and the day after a day, as the rules' own dates are plain text. */
const dayBefore = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
const dayAfter = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

const percent = (value: number): Change => ({ kind: "percent", value });
const points = (value: number): Change => ({ kind: "points", value });
const NEW: Change = { kind: "new", value: null };
const NONE: Change = { kind: "none", value: null };

describe("the profit and loss rules", () => {
  it("test_category_of_names_the_bills_category", () => {
    expect(accounts.EXPENSE_ACCOUNTS.map((key) => accounts.categoryOf(key))).toEqual([
      "software",
      "contractors",
      "travel",
      "office",
      "marketing",
      "other",
    ]);
    expect(accounts.EXPENSE_ACCOUNTS.every((key) => accounts.expenseFor(accounts.categoryOf(key)) === key)).toBe(true);
  });

  it.each<[PeriodKind, string, string, string, string]>([
    ["month", "2026-03-01", "2026-03-01", "2026-03-31", "March 2026"],
    ["month", "2026-03-31", "2026-03-01", "2026-03-31", "March 2026"],
    ["month", "2028-02-10", "2028-02-01", "2028-02-29", "February 2028"],
    ["month", "2026-02-28", "2026-02-01", "2026-02-28", "February 2026"],
    ["month", "2026-12-31", "2026-12-01", "2026-12-31", "December 2026"],
    ["quarter", "2026-01-01", "2026-01-01", "2026-03-31", "Q1 2026"],
    ["quarter", "2026-03-31", "2026-01-01", "2026-03-31", "Q1 2026"],
    ["quarter", "2026-04-01", "2026-04-01", "2026-06-30", "Q2 2026"],
    ["quarter", "2026-09-30", "2026-07-01", "2026-09-30", "Q3 2026"],
    ["quarter", "2026-12-31", "2026-10-01", "2026-12-31", "Q4 2026"],
    ["year", "2026-01-01", "2026-01-01", "2026-12-31", "2026"],
    ["year", "2026-12-31", "2026-01-01", "2026-12-31", "2026"],
  ])("test_the_period_containing_a_day", (kind, day, first, last, label) => {
    const period = periodContaining(kind, day);
    expect([period.first, period.last, labelOf(period)]).toEqual([first, last, label]);
  });

  it.each<[PeriodKind, string, string, string]>([
    ["month", "2026-01-15", "2025-12-01", "2026-02-01"],
    ["month", "2026-12-15", "2026-11-01", "2027-01-01"],
    ["quarter", "2026-02-01", "2025-10-01", "2026-04-01"],
    ["quarter", "2026-11-01", "2026-07-01", "2027-01-01"],
    ["year", "2026-06-01", "2025-01-01", "2027-01-01"],
  ])("test_the_period_before_and_after_cross_the_turn_of_a_year", (kind, day, earlier, later) => {
    const period = periodContaining(kind, day);
    expect(found(before(period)).first).toBe(earlier);
    expect(found(after(period)).first).toBe(later);
    expect(found(before(period)).last).toBe(dayBefore(period.first));
    expect(found(after(period)).first).toBe(dayAfter(period.last));
    expect(after(found(before(period)))).toEqual(period);
  });

  it("test_the_labels_of_the_periods_around_the_first_quarter", () => {
    const q1 = periodContaining("quarter", "2026-02-01");
    expect(labelOf(found(before(q1)))).toBe("Q4 2025");
    expect(labelOf(found(after(q1)))).toBe("Q2 2026");
    expect(labelOf(found(before(periodContaining("month", "2026-03-01"))))).toBe("February 2026");
    expect(labelOf(found(before(periodContaining("year", "2026-03-01"))))).toBe("2025");
  });

  it("test_the_ends_of_time_have_no_period_beyond", () => {
    expect(before(periodContaining("year", "0001-05-05"))).toBeNull();
    expect(after(periodContaining("year", "9999-05-05"))).toBeNull();
  });

  it.each([
    [30010, 48250, 622],
    [1, 8, 125],
    [1, 16, 63],
    [-1, 16, -63],
    [1, 3000, 0],
    [-1, 3000, 0],
    [5, 2000, 3],
    [-5, 2000, -3],
    [-8000, 100000, -80],
    [100, 100, 1000],
    [-300, 100, -3000],
    [0, 100, 0],
  ])("test_the_margin_in_tenths_rounds_a_half_away_from_zero", (profit, revenue, tenths) => {
    expect(marginTenths(BigInt(profit), BigInt(revenue))).toBe(tenths);
  });

  it.each([0, -500])("test_no_revenue_gives_no_margin", (revenue) => {
    expect(marginTenths(100n, BigInt(revenue))).toBeNull();
    expect(marginTenths(0n, BigInt(revenue))).toBeNull();
  });

  it.each<[bigint, bigint, Change]>([
    [100n, 112n, percent(12)],
    [100n, 92n, percent(-8)],
    [100n, 100n, percent(0)],
    [200n, 201n, percent(1)],
    [200n, 199n, percent(-1)],
    [300n, 301n, percent(0)],
    [-100n, -50n, percent(50)],
    [-100n, -150n, percent(-50)],
    [-100n, 100n, percent(200)],
    [100n, -100n, percent(-200)],
    [100n, 0n, percent(-100)],
    [-100n, 0n, percent(100)],
    [0n, 100n, NEW],
    [0n, -100n, NEW],
    [0n, 0n, NONE],
    [10n ** 18n, 2n * 10n ** 18n, percent(100)],
  ])("test_a_change", (earlier, now, expected) => {
    expect(change(earlier, now)).toEqual(expected);
  });

  it.each<[number | null, number | null, Change]>([
    [600, 621, points(21)],
    [600, 596, points(-4)],
    [600, 600, points(0)],
    [null, 600, NEW],
    [600, null, NONE],
    [null, null, NONE],
    [-50, 0, points(50)],
  ])("test_the_margins_change_is_in_tenths_of_a_point", (earlier, now, expected) => {
    expect(marginChange(earlier, now)).toEqual(expected);
  });
});
