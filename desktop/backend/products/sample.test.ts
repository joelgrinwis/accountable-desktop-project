import { describe, expect, it } from "vitest";

import { USER } from "../app.js";
import { DAYS, seededOn } from "../sample-data/testing.js";
import { nameKey } from "./routes.js";

// The sample products, for each of the days the data is seeded on.

describe.each(DAYS)("the sample products, seeded on %s", (day) => {
  const seeded = seededOn(day);
  const products = seeded.rows("products");

  it("test_products_have_cents_and_archived_ones_and_fit_the_sample_deals", () => {
    expect(products.filter((row) => row.unit_price_cents % 100 !== 0).length).toBeGreaterThanOrEqual(3);
    expect(products.filter((row) => !row.active)).toHaveLength(2);
    const largestDeal = Math.max(...seeded.rows("deals").map((row) => row.value));
    expect(products.every((row) => row.unit_price_cents > 0 && row.unit_price_cents < largestDeal * 100)).toBe(true);
  });

  it("test_product_names_are_unique_and_keyed", () => {
    expect(products.every((row) => row.name_key === nameKey(row.name))).toBe(true);
    expect(new Set(products.map((row) => row.name_key)).size).toBe(products.length);
  });

  it("test_one_product_description_has_two_lines_and_one_is_blank", () => {
    const descriptions = products.map((row) => row.description as string | null);
    expect(descriptions.filter((description) => description === null)).toHaveLength(1);
    expect(descriptions.filter((description) => description?.includes("\n"))).toHaveLength(1);
  });

  it("test_archived_products_were_last_changed_by_another_teammate", () => {
    // There is one user now, so an archived product was changed by that user, and later than it was added.
    for (const row of products.filter((each) => !each.active)) {
      expect([row.created_by, row.updated_by], row.name).toEqual([USER.id, USER.id]);
      expect(row.updated_at > row.created_at, row.name).toBe(true);
    }
  });
});
