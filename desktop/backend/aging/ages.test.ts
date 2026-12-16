import { describe, expect, it } from "vitest";

import { aged, partOf, type Owed } from "./ages.js";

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
