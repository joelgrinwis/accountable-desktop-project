import { describe, expect, it } from "vitest";

import { writing } from "../common.js";
import { emptyApp } from "../area-testing.js";
import { take } from "./documents.js";

describe("document numbers taken one after another", () => {
  it("test_numbers_taken_in_a_row_have_no_gaps_or_repeats", async () => {
    // The desktop backend runs one request at a time, so the twenty that came at once are twenty in a row.
    const { database } = emptyApp();
    const taken = await Promise.all(
      Array.from({ length: 20 }, async () => writing(database, () => take(database, "invoice").number)),
    );
    expect(taken.sort()).toEqual(Array.from({ length: 20 }, (_, index) => `INV-${String(index + 1).padStart(4, "0")}`));
  });
});
